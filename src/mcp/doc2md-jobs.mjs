import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { getEffectiveConfig } from "./config.mjs";
import { pythonFailure, runPython } from "./python-runner.mjs";
import { DOC2MD_JOBS_DIR, prepareDocumentRuntime, resolveDoc2mdScriptsDir, resolveKatexNodeModules, resolvePythonRuntime } from "./runtime-context.mjs";
import { assertReadablePath, isProcessAlive, isWithin, openFileInSystem, readJsonSafe, resolveWorkspacePath, withFileLockSync, writeJsonSafe } from "./storage.mjs";
import { progressSummary } from "../shared/panel-model.mjs";
import { ERROR_CODES, SanmuError } from "../shared/errors.mjs";

const activeDoc2mdJobs = new Set();
const doc2mdAbortControllers = new Map();
const activePreviewServers = new Map();
const JOB_LEASE_FILE = ".job-lease.json";
const JOB_CANCEL_FILE = ".cancel-requested";
const JOB_LEASE_TTL_MS = 30000;
const JOB_HEARTBEAT_MS = 5000;
const PREVIEW_REGISTRY_PATH = join(DOC2MD_JOBS_DIR, ".preview-servers.json");

function doc2mdJobLockTarget(jobId) {
  return join(DOC2MD_JOBS_DIR, `.${basename(String(jobId))}.job`);
}

function withDoc2mdJobLock(jobId, fn) {
  return withFileLockSync(doc2mdJobLockTarget(jobId), fn, 5000);
}

function readJobLease(jobDir) {
  return readJsonSafe(join(jobDir, JOB_LEASE_FILE), null);
}

function isJobLeaseLive(lease, now = Date.now()) {
  if (!lease || typeof lease !== "object") return false;
  const localHost = hostname();
  const sameHost = !lease.host || lease.host === localHost;
  if (sameHost) {
    if (!isProcessAlive(Number(lease.pid))) return false;
    // A leftover lease from this same process without an active worker is dead.
    if (Number(lease.pid) === process.pid) {
      return activeDoc2mdJobs.has(lease.jobId);
    }
    return true;
  }
  const ttl = Number(lease.leaseMs) || JOB_LEASE_TTL_MS;
  return Number.isFinite(Number(lease.heartbeatAt)) && now - Number(lease.heartbeatAt) < ttl;
}

function isDoc2mdJobActive(jobId) {
  if (!jobId) return false;
  if (activeDoc2mdJobs.has(jobId)) return true;
  let jobDir;
  try {
    jobDir = resolveDoc2mdJobDir(jobId, true);
  } catch {
    return false;
  }
  return isJobLeaseLive(readJobLease(jobDir));
}

function acquireJobLease(jobId) {
  const jobDir = resolveDoc2mdJobDir(jobId, false);
  mkdirSync(jobDir, { recursive: true });
  const leasePath = join(jobDir, JOB_LEASE_FILE);
  const ownerToken = randomUUID();
  const lease = {
    jobId,
    pid: process.pid,
    host: hostname(),
    ownerToken,
    startedAt: Date.now(),
    heartbeatAt: Date.now(),
    leaseMs: JOB_LEASE_TTL_MS
  };
  withDoc2mdJobLock(jobId, () => {
    const existing = readJobLease(jobDir);
    if (isJobLeaseLive(existing)) {
      throw new SanmuError(
        `解析任务 \`${jobId}\` 正在进程 ${existing.pid} 中运行，请等待完成。`,
        { kind: ERROR_CODES.JOB_ACTIVE, retryable: true }
      );
    }
    writeJsonSafe(leasePath, lease);
  });
  let released = false;
  const heartbeat = setInterval(() => {
    if (released) return;
    try {
      withDoc2mdJobLock(jobId, () => {
        const cur = readJobLease(jobDir);
        if (cur?.ownerToken === ownerToken) {
          writeJsonSafe(leasePath, { ...cur, heartbeatAt: Date.now() });
        }
      });
    } catch {}
  }, JOB_HEARTBEAT_MS);
  if (typeof heartbeat.unref === "function") heartbeat.unref();
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    try {
      withDoc2mdJobLock(jobId, () => {
        const cur = readJobLease(jobDir);
        if (cur?.ownerToken === ownerToken) {
          rmSync(leasePath, { force: true });
        }
      });
    } catch {}
  };
  return { ownerToken, release };
}

function reconcileStaleDoc2mdJob(jobId, jobDir, meta) {
  if (!meta || meta.status !== "running" || isDoc2mdJobActive(jobId)) return meta;
  return withDoc2mdJobLock(jobId, () => {
    const fresh = readJsonSafe(join(jobDir, "job-meta.json"), meta) || meta;
    if (fresh.status !== "running" || isDoc2mdJobActive(jobId)) return fresh;
    const leasePath = join(jobDir, JOB_LEASE_FILE);
    if (existsSync(leasePath)) rmSync(leasePath, { force: true });
    const liveProg = readDoc2mdLiveProgress(jobDir, fresh.progress || {});
    return saveDoc2mdJob(jobId, {
      ...fresh,
      status: "failed",
      phase: "interrupted",
      phaseLabel: "解析进程意外中断，已保留断点，可点击「继续原批次」恢复",
      progress: { ...liveProg, canResume: true },
      error: "解析任务进程异常退出或连接中断，已保留断点数据，可点击「继续原批次」或「重新装配并校验」恢复。"
    });
  });
}

function readPreviewRegistry() {
  const raw = readJsonSafe(PREVIEW_REGISTRY_PATH, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function updatePreviewRegistry(mutator) {
  return withFileLockSync(PREVIEW_REGISTRY_PATH, () => {
    const reg = readPreviewRegistry();
    const localHost = hostname();
    // Prune dead local entries automatically.
    for (const [key, entry] of Object.entries(reg)) {
      if (!entry || (entry.host === localHost && !isProcessAlive(Number(entry.pid)))) {
        delete reg[key];
      }
    }
    mutator(reg);
    writeJsonSafe(PREVIEW_REGISTRY_PATH, reg);
    return reg;
  });
}

function findLivePreview(resolvedOut) {
  const local = activePreviewServers.get(resolvedOut);
  if (local && local.child && local.child.exitCode === null) {
    return { url: local.url, port: local.port, pid: local.child.pid, inProcess: true };
  }
  const entry = readPreviewRegistry()[resolvedOut];
  if (entry && (!entry.host || entry.host === hostname()) && isProcessAlive(Number(entry.pid))) {
    return { url: entry.url, port: entry.port, pid: Number(entry.pid), inProcess: false };
  }
  return null;
}

function resolveDoc2mdJobDir(jobId, mustExist = true) {
  if (typeof jobId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(jobId)) {
    throw new Error("无效的解析任务 ID。");
  }
  const target = join(DOC2MD_JOBS_DIR, jobId);
  if (mustExist && (!existsSync(target) || !statSync(target).isDirectory())) {
    throw new Error(`未找到指定的文档解析任务: ${jobId}`);
  }
  if (existsSync(target) && !isWithin(realpathSync(DOC2MD_JOBS_DIR), realpathSync(target))) {
    throw new Error("解析任务路径越出插件数据目录。");
  }
  return target;
}

function readDoc2mdLiveProgress(jobDir, baseProgress = {}) {
  const ocrWorkDir = join(jobDir, "ocr-work");
  const jobJson = readJsonSafe(join(ocrWorkDir, "job.json"), null);
  const statusList = readJsonSafe(join(ocrWorkDir, "status.json"), null);
  if (!jobJson && !statusList) return baseProgress;
  const totalFiles = Array.isArray(jobJson?.files) ? jobJson.files.length : baseProgress.totalFiles || 1;
  let doneFiles = baseProgress.doneFiles || 0;
  let extractedPages = progressSummary(baseProgress).extractedPages ?? 0;
  let totalPages =
    (Array.isArray(jobJson?.files) ? jobJson.files.reduce((acc, f) => acc + (Number(f?.pages) || 0), 0) : 0) ||
    baseProgress.totalPages ||
    0;
  if (Array.isArray(statusList) && statusList.length > 0) {
    doneFiles = statusList.filter((s) => s?.state === "done").length;
    const ep = statusList.reduce((acc, s) => acc + (Number(s?.extract_progress?.extracted_pages) || 0), 0);
    const tp = statusList.reduce((acc, s) => acc + (Number(s?.extract_progress?.total_pages) || 0), 0);
    if (ep > 0) extractedPages = ep;
    if (tp > 0) totalPages = tp;
  } else if (jobJson?.state === "complete") {
    doneFiles = totalFiles;
    extractedPages = totalPages;
  }
  return {
    ...baseProgress,
    batchId: jobJson?.batch_id || baseProgress.batchId || null,
    ocrState: jobJson?.state || baseProgress.ocrState || null,
    totalFiles,
    doneFiles,
    extractedPages,
    totalPages,
    canResume: Boolean(jobJson?.batch_id && jobJson?.state !== "complete")
  };
}

function loadDoc2mdJob(jobId) {
  const jobDir = resolveDoc2mdJobDir(jobId, true);
  const rawMeta = readJsonSafe(join(jobDir, "job-meta.json"), null);
  if (!rawMeta) throw new SanmuError(`解析任务元数据损坏或不存在: ${jobId}`, { kind: ERROR_CODES.CORRUPT_DATA });
  const meta = reconcileStaleDoc2mdJob(jobId, jobDir, rawMeta);
  const progress = readDoc2mdLiveProgress(jobDir, meta.progress || {});
  const preview = meta.outDir ? findLivePreview(resolveWorkspacePath(meta.outDir)) : null;
  return {
    ...meta,
    progress,
    previewUrl: preview ? preview.url : null
  };
}

function saveDoc2mdJob(jobId, meta) {
  const jobDir = resolveDoc2mdJobDir(jobId, false);
  mkdirSync(jobDir, { recursive: true });
  const next = {
    ...meta,
    jobId,
    updatedAt: new Date().toISOString()
  };
  writeJsonSafe(join(jobDir, "job-meta.json"), next);
  return next;
}

function listRecentDoc2mdJobs(limit = 25) {
  if (!existsSync(DOC2MD_JOBS_DIR)) return [];
  const entries = [];
  for (const d of readdirSync(DOC2MD_JOBS_DIR, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith(".")) continue;
    const metaPath = join(DOC2MD_JOBS_DIR, d.name, "job-meta.json");
    if (!existsSync(metaPath)) continue;
    try {
      entries.push(loadDoc2mdJob(d.name));
    } catch {}
  }
  entries.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return entries.slice(0, limit);
}

async function buildLocalNativeRaw(ocrWorkDir, filesSpec, mode = "research", signal = null) {
  const pyCode = [
    "import hashlib, json, os, re, sys",
    "from pathlib import Path",
    "cfg = json.loads(sys.argv[1])",
    "out_root = Path(cfg['ocrWorkDir']).resolve()",
    "raw_root = out_root / 'raw'",
    "raw_root.mkdir(parents=True, exist_ok=True)",
    "CAP_RE = re.compile(r'^\\s*(?:图|表|(?:Extended\\s+Data\\s+)?(?:Fig(?:ure)?\\.?|Table|Scheme)|(?:Supplemental|Supplementary)\\s+(?:Figure|Table|Note)|附图)\\s*[S]?[\\d一二三四五六七八九十]+', re.I)",
    "HEAD_RE = re.compile(r'^(?:Abstract|Introduction|Results?(?:\\s+and\\s+Discussion)?|Discussion|Conclusions?|Methods?|Experimental(?:\\s+Section)?|Supporting\\s+Information|Supplementary\\s+Information|References|Acknowledgments?|摘要|引言|实验部分|结果与讨论|结论|参考文献|\\d+(?:\\.\\d+)*\\s+\\S.{1,70})$', re.I)",
    "def norm_box(x0, y0, x1, y1, w, h):",
    "    if w <= 0 or h <= 0: return [0, 0, 1000, 1000]",
    "    clamp = lambda v: max(0, min(1000, int(round(v))))",
    "    return [clamp(x0 * 1000.0 / w), clamp(y0 * 1000.0 / h), clamp(x1 * 1000.0 / w), clamp(y1 * 1000.0 / h)]",
    "manifest_parts = []",
    "total_pages_all = 0",
    "for item in cfg['files']:",
    "    fpath = Path(item['path']).resolve()",
    "    did = item['data_id']",
    "    ext = fpath.suffix.lower()",
    "    item_dir = raw_root / did",
    "    img_dir = item_dir / 'images'",
    "    img_dir.mkdir(parents=True, exist_ok=True)",
    "    content_list = []",
    "    if ext == '.pdf':",
    "        import fitz",
    "        with fitz.open(fpath) as doc:",
    "            total_pages_all = max(total_pages_all, len(doc))",
    "            for pno, page in enumerate(doc):",
    "                pw, ph = float(page.rect.width or 612), float(page.rect.height or 792)",
    "                page_imgs = []",
    "                for idx_img, img_info in enumerate(page.get_images(full=True)):",
    "                    xref = img_info[0]",
    "                    try:",
    "                        base_img = doc.extract_image(xref)",
    "                        raw_bytes = base_img.get('image')",
    "                        img_ext = base_img.get('ext', 'png')",
    "                        if not raw_bytes or base_img.get('width', 0) < 36 or base_img.get('height', 0) < 36: continue",
    "                        rects = page.get_image_rects(xref)",
    "                        r = rects[0] if rects else fitz.Rect(pw*0.1, ph*0.1, pw*0.9, ph*0.5)",
    "                        fname = f'p{pno+1}_img{idx_img+1}.{img_ext}'",
    "                        (img_dir / fname).write_bytes(raw_bytes)",
    "                        blk = {'type': 'image', 'img_path': f'images/{fname}', 'image_caption': [], 'image_footnote': [], 'page_idx': pno, 'bbox': norm_box(r.x0, r.y0, r.x1, r.y1, pw, ph)}",
    "                        page_imgs.append(blk)",
    "                        content_list.append(blk)",
    "                    except Exception:",
    "                        pass",
    "                for b in page.get_text('blocks'):",
    "                    if len(b) >= 7 and b[6] != 0: continue",
    "                    raw_blk = re.sub(r'[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]+', ' ', str(b[4] or ''))",
    "                    txt = re.sub(r'[ \\t]+', ' ', raw_blk).strip()",
    "                    if not txt: continue",
    "                    txt_flat = re.sub(r'\\s*\\n\\s*', ' ', txt).strip()",
    "                    bx = norm_box(b[0], b[1], b[2], b[3], pw, ph)",
    "                    if CAP_RE.match(txt_flat) and page_imgs:",
    "                        nearest = min(page_imgs, key=lambda im: abs(im['bbox'][3] - bx[1]))",
    "                        if not nearest['image_caption']:",
    "                            nearest['image_caption'].append(txt_flat)",
    "                            continue",
    "                    entry = {'type': 'text', 'text': txt_flat, 'page_idx': pno, 'bbox': bx}",
    "                    if (pno == 0 and len(content_list) == 0 and len(txt_flat) < 220) or HEAD_RE.match(txt_flat):",
    "                        entry['text_level'] = 1",
    "                    content_list.append(entry)",
    "            if cfg.get('mode') == 'book':",
    "                manifest_parts.append({'id': did, 'start_page': 1, 'end_page': len(doc), 'pages': len(doc), 'bytes': fpath.stat().st_size, 'path': str(fpath)})",
    "    elif ext == '.pptx':",
    "        from pptx import Presentation",
    "        from pptx.enum.shapes import MSO_SHAPE_TYPE",
    "        prs = Presentation(fpath)",
    "        sw, sh = float(prs.slide_width or 9144000), float(prs.slide_height or 5143500)",
    "        for sno, slide in enumerate(prs.slides):",
    "            for idx_sh, shape in enumerate(slide.shapes):",
    "                bx = norm_box(float(shape.left or 0), float(shape.top or 0), float((shape.left or 0) + (shape.width or 0)), float((shape.top or 0) + (shape.height or 0)), sw, sh)",
    "                if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:",
    "                    try:",
    "                        ext_img = shape.image.ext or 'png'",
    "                        fname = f's{sno+1}_img{idx_sh+1}.{ext_img}'",
    "                        (img_dir / fname).write_bytes(shape.image.blob)",
    "                        content_list.append({'type': 'image', 'img_path': f'images/{fname}', 'image_caption': [], 'image_footnote': [], 'page_idx': sno, 'bbox': bx})",
    "                    except Exception:",
    "                        pass",
    "                elif getattr(shape, 'has_text_frame', False) and shape.text_frame.text.strip():",
    "                    clean_tf = re.sub(r'[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]+', ' ', shape.text_frame.text)",
    "                    lines = [re.sub(r'[ \\t]+', ' ', ln).strip() for ln in clean_tf.splitlines() if ln.strip()]",
    "                    if not lines: continue",
    "                    is_title = (shape == getattr(slide.shapes, 'title', None)) or (bx[1] < 160 and len(lines) == 1 and len(lines[0]) <= 60)",
    "                    entry = {'type': 'text', 'text': '\\n'.join(lines), 'page_idx': sno, 'bbox': bx}",
    "                    if is_title: entry['text_level'] = 1",
    "                    content_list.append(entry)",
    "    cl_path = item_dir / 'content_list.json'",
    "    cl_bytes = (json.dumps(content_list, ensure_ascii=False, indent=2) + '\\n').encode('utf-8')",
    "    cl_path.write_bytes(cl_bytes)",
    "    hashes = {'content_list.json': hashlib.sha256(cl_bytes).hexdigest()}",
    "    for im_f in sorted(img_dir.glob('*')):",
    "        if im_f.is_file(): hashes[f'images/{im_f.name}'] = hashlib.sha256(im_f.read_bytes()).hexdigest()",
    "    (item_dir / '_ok').write_text(json.dumps({'sha256': hashes}, ensure_ascii=False, indent=2) + '\\n', encoding='utf-8')",
    "if cfg.get('mode') == 'book' and manifest_parts:",
    "    (out_root / 'manifest.json').write_text(json.dumps({'source': cfg['files'][0]['path'], 'pages': total_pages_all, 'chunk_size': total_pages_all, 'parts': manifest_parts}, ensure_ascii=False, indent=2) + '\\n', encoding='utf-8')",
    "print(json.dumps({'status': 'ok', 'items': len(cfg['files'])}))"
  ].join("\n");

  const payload = JSON.stringify({ ocrWorkDir, files: filesSpec, mode });
  const res = await runPython("-c", [pyCode, payload], 120000, { signal });
  if (res.canceled) {
    throw Object.assign(new Error("已手动停止解析（已保留断点，可点击「继续原批次」恢复）"), { canceled: true });
  }
  if (res.exitCode !== 0) {
    throw new Error(pythonFailure(res, "本地原生文字/图片提取失败"));
  }
  return res.parsed;
}

async function autoGenerateBookChapters(pdfPath, manifestPath, outChaptersPath, signal = null) {
  const pyCode = [
    "import json, re, sys",
    "from pathlib import Path",
    "import fitz",
    "pdf_path, manifest_path, out_path = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])",
    "manifest = json.loads(manifest_path.read_text(encoding='utf-8')) if manifest_path.is_file() else {}",
    "with fitz.open(pdf_path) as doc:",
    "    total = len(doc)",
    "    toc = doc.get_toc() or []",
    "top_entries = [t for t in toc if len(t) >= 3 and t[0] == 1 and 1 <= int(t[2]) <= total]",
    "chapters = []",
    "if len(top_entries) >= 2:",
    "    for idx, entry in enumerate(top_entries):",
    "        start = int(entry[2])",
    "        end = int(top_entries[idx + 1][2]) - 1 if idx + 1 < len(top_entries) else total",
    "        if end < start: end = start",
    "        cid = f'ch{idx+1:02d}'",
    "        raw_title = re.sub(r'[\\\\/*?\"<>|:\\r\\n\\t]+', ' ', str(entry[1] or cid)).strip()[:60] or cid",
    "        chapters.append({'id': cid, 'title': raw_title, 'file': f'{cid}-{raw_title}.md', 'start': start, 'end': end})",
    "elif manifest.get('parts'):",
    "    for idx, part in enumerate(manifest['parts']):",
    "        cid = part.get('id') or f'part{idx+1:02d}'",
    "        s, e = int(part.get('start_page', 1)), int(part.get('end_page', total))",
    "        title = f'第 {idx+1} 部分 (P.{s}-{e})'",
    "        chapters.append({'id': cid, 'title': title, 'file': f'{cid}.md', 'start': s, 'end': e})",
    "else:",
    "    chapters.append({'id': 'ch01', 'title': pdf_path.stem, 'file': f'01-{pdf_path.stem[:60]}.md', 'start': 1, 'end': total})",
    "out_path.write_text(json.dumps(chapters, ensure_ascii=False, indent=2) + '\\n', encoding='utf-8')",
    "print(json.dumps({'status': 'ok', 'chapters': chapters}, ensure_ascii=False))"
  ].join("\n");
  const res = await runPython("-c", [pyCode, pdfPath, manifestPath, outChaptersPath], 30000, { signal });
  if (res.canceled) {
    throw Object.assign(new Error("已手动停止解析（已保留断点，可点击「继续原批次」恢复）"), { canceled: true });
  }
  if (res.exitCode !== 0) {
    throw new Error(pythonFailure(res, "自动生成教材章节表失败"));
  }
  return res.parsed?.chapters || [];
}

function collectDoc2mdOutputStats(outDir, siOutDir, stateMainDir, jobDir, stateSiDir = null, explicitReports = null) {
  const mdFiles = [];
  let primaryMarkdownPath = null;
  let siMarkdownPath = null;
  let imageCount = 0;
  let siImageCount = 0;

  const countFilesRec = (dir, extFilter = null) => {
    if (!dir || !existsSync(dir)) return [];
    const found = [];
    const walk = (cur) => {
      for (const entry of readdirSync(cur, { withFileTypes: true })) {
        if (entry.name.startsWith(".")) continue;
        const full = join(cur, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (!extFilter || extFilter(entry.name)) found.push(full);
      }
    };
    try { walk(dir); } catch {}
    return found;
  };

  if (outDir && existsSync(outDir)) {
    const allMds = countFilesRec(outDir, (n) => n.toLowerCase().endsWith(".md") && !isWithin(join(outDir, "agent"), join(outDir, n)));
    for (const f of allMds) {
      const rel = relative(outDir, f).replace(/\\/g, "/");
      if (rel.startsWith("agent/")) continue;
      mdFiles.push(f);
      if (basename(f) !== "00-目录.md" && !primaryMarkdownPath) {
        primaryMarkdownPath = f;
      }
    }
    if (!primaryMarkdownPath && mdFiles.length > 0) primaryMarkdownPath = mdFiles[0];
    imageCount = countFilesRec(join(outDir, "images")).length;
  }

  if (siOutDir && existsSync(siOutDir)) {
    const siMds = countFilesRec(siOutDir, (n) => n.toLowerCase().endsWith(".md"));
    for (const f of siMds) {
      const rel = relative(siOutDir, f).replace(/\\/g, "/");
      if (rel.startsWith("agent/")) continue;
      mdFiles.push(f);
      if (basename(f) !== "00-目录.md" && !siMarkdownPath) {
        siMarkdownPath = f;
      }
    }
    siImageCount = countFilesRec(join(siOutDir, "images")).length;
  }

  const useExplicit = Boolean(explicitReports && typeof explicitReports === "object");
  const effectiveStateSiDir = useExplicit ? null : (stateSiDir || (jobDir ? join(jobDir, "state-si") : null));
  const researchReport = !useExplicit && stateMainDir ? readJsonSafe(join(stateMainDir, "research", "research-report.json"), null) : null;
  const siResearchReport = !useExplicit && effectiveStateSiDir ? readJsonSafe(join(effectiveStateSiDir, "research", "research-report.json"), null) : null;
  const buildReport = readJsonSafe(join(outDir, "build-report.json"), null);
  const formulasPath = useExplicit && explicitReports.formulasPath
    ? explicitReports.formulasPath
    : stateMainDir && existsSync(join(stateMainDir, "research", "formulas.json"))
      ? join(stateMainDir, "research", "formulas.json")
      : join(jobDir, "formulas.json");
  const siFormulasPath = useExplicit && explicitReports.siFormulasPath
    ? explicitReports.siFormulasPath
    : effectiveStateSiDir && existsSync(join(effectiveStateSiDir, "research", "formulas.json"))
      ? join(effectiveStateSiDir, "research", "formulas.json")
      : null;
  const mathReportPath = useExplicit && explicitReports.mathReportPath
    ? explicitReports.mathReportPath
    : stateMainDir && existsSync(join(stateMainDir, "research", "math-report.json"))
      ? join(stateMainDir, "research", "math-report.json")
      : join(jobDir, "math-report.json");
  const siMathReportPath = useExplicit && explicitReports.siMathReportPath
    ? explicitReports.siMathReportPath
    : effectiveStateSiDir && existsSync(join(effectiveStateSiDir, "research", "math-report.json"))
      ? join(effectiveStateSiDir, "research", "math-report.json")
      : null;
  const valOutPath = useExplicit && explicitReports.validateOutputPath
    ? explicitReports.validateOutputPath
    : join(jobDir, "validate-output.json");
  const siValOutPath = useExplicit && explicitReports.siValidateOutputPath
    ? explicitReports.siValidateOutputPath
    : null;

  const formulas = readJsonSafe(formulasPath, []);
  const siFormulas = siFormulasPath ? readJsonSafe(siFormulasPath, []) : [];
  const mathReport = readJsonSafe(mathReportPath, null);
  const siMathReport = siMathReportPath ? readJsonSafe(siMathReportPath, null) : null;
  const valOut = readJsonSafe(valOutPath, null);
  const siValOut = siValOutPath ? readJsonSafe(siValOutPath, null) : null;

  const mainFormulaCount = Array.isArray(formulas) ? formulas.length : researchReport?.formula_count ?? 0;
  const siFormulaCount = Array.isArray(siFormulas) && siFormulasPath ? siFormulas.length : siResearchReport?.formula_count ?? 0;
  const formulaCount = mainFormulaCount + siFormulaCount;

  const countMathFailures = (mr) =>
    typeof mr?.failed === "number"
      ? mr.failed
      : Array.isArray(mr?.failures)
        ? mr.failures.length
        : 0;
  const mathErrors = countMathFailures(mathReport) + countMathFailures(siMathReport);
  const mathPassed = mathErrors === 0;

  const isValReportOk = (vo) => Boolean(vo.ok ?? (vo.status === "pass" && (!Array.isArray(vo.errors) || vo.errors.length === 0)));
  const mainValPassed = useExplicit
    ? (valOut ? isValReportOk(valOut) : true)
    : researchReport
      ? researchReport.automatic_checks === "pass"
      : valOut
        ? isValReportOk(valOut)
        : true;
  const siValPassed = useExplicit
    ? (siValOut ? isValReportOk(siValOut) : true)
    : siResearchReport
      ? siResearchReport.automatic_checks === "pass"
      : true;
  const outputValidationPassed = mainValPassed && siValPassed && mathPassed;

  const warnings = [];
  if (buildReport?.review && typeof buildReport.review === "object") {
    for (const [chId, revList] of Object.entries(buildReport.review)) {
      if (Array.isArray(revList)) {
        for (const item of revList.slice(0, 10)) {
          warnings.push(typeof item === "string" ? `[${chId}] ${item}` : `[${chId}] ${JSON.stringify(item)}`);
        }
      }
    }
  }
  const collectValidateIssuesFromReport = (rep, tag = "") => {
    if (!rep || !Array.isArray(rep.commands)) return;
    for (const cmd of rep.commands) {
      if (!Array.isArray(cmd?.command) || !cmd.command.some((c) => String(c).includes("validate_output.py"))) continue;
      if (typeof cmd.stdout === "string" && cmd.stdout.trim().startsWith("{")) {
        try {
          const parsedVal = JSON.parse(cmd.stdout.trim());
          for (const err of (parsedVal.errors || []).slice(0, 8)) {
            warnings.push(`${tag ? `[${tag}] ` : ""}结构校验错误: ${err}`);
          }
          for (const w of (parsedVal.warnings || []).slice(0, 6)) {
            warnings.push(`${tag ? `[${tag}] ` : ""}结构校验提示: ${w}`);
          }
        } catch {}
      }
    }
  };
  if (!useExplicit) {
    collectValidateIssuesFromReport(researchReport, siResearchReport ? "主文" : "");
    collectValidateIssuesFromReport(siResearchReport, "SI");
  }
  for (const [vo, tag] of [[valOut, siValOut ? "主文" : ""], [siValOut, "SI"]]) {
    if (!vo) continue;
    for (const err of (vo.errors || []).slice(0, 8)) {
      warnings.push(`${tag ? `[${tag}] ` : ""}结构校验错误: ${err}`);
    }
    for (const w of (vo.warnings || []).slice(0, 6)) {
      warnings.push(`${tag ? `[${tag}] ` : ""}结构校验提示: ${w}`);
    }
  }
  for (const mr of [mathReport, siMathReport]) {
    if (Array.isArray(mr?.failures)) {
      for (const f of mr.failures.slice(0, 8)) {
        warnings.push(`公式校验告警 (${f.file || "md"}:${f.line || "?"}): ${f.error || (f.issues || []).join("; ")}`);
      }
    }
  }

  let previewExcerpt = "";
  if (primaryMarkdownPath && existsSync(primaryMarkdownPath)) {
    try {
      const rawMd = readFileSync(primaryMarkdownPath, "utf8");
      previewExcerpt = rawMd.slice(0, 1200);
    } catch {}
  }

  return {
    markdownFiles: mdFiles,
    markdownCount: mdFiles.length,
    primaryMarkdownPath,
    indexMarkdownPath: outDir && existsSync(join(outDir, "00-目录.md")) ? join(outDir, "00-目录.md") : null,
    siMarkdownPath,
    imageCount,
    siImageCount,
    totalImageCount: imageCount + siImageCount,
    formulaCount,
    mathPassed,
    mathErrors,
    outputValidationPassed,
    warnings: warnings.slice(0, 20),
    chapters: Array.isArray(buildReport?.chapters) ? buildReport.chapters : [],
    previewExcerpt
  };
}

function extractResearchBuildFailureDetail(pyRes, fallback) {
  const rep = pyRes?.parsed;
  if (rep && Array.isArray(rep.commands)) {
    for (const cmd of rep.commands) {
      if (cmd && cmd.returncode && cmd.returncode !== 0) {
        const detail = String(cmd.stderr || cmd.stdout || "").trim();
        if (detail) return `${fallback}: ${detail}`;
      }
    }
  }
  return pythonFailure(pyRes, fallback);
}

function assertResearchBuildSucceeded(pyRes, fallbackMsg, requirePass = false) {
  const checks = pyRes?.parsed?.automatic_checks;
  if (pyRes.exitCode !== 0) {
    if (!checks || checks === "build_failed" || checks === "not_run" || requirePass) {
      throw new Error(extractResearchBuildFailureDetail(pyRes, fallbackMsg));
    }
  }
  if (checks === "build_failed" || checks === "not_run") {
    throw new Error(extractResearchBuildFailureDetail(pyRes, fallbackMsg));
  }
}

function runDoc2mdPythonWithProgress(scriptPath, args, jobId, phaseLabelPrefix, timeoutMs = 1800000, signal = null) {
  const jobDir = resolveDoc2mdJobDir(jobId, true);
  const pollTimer = setInterval(() => {
    try {
      if (existsSync(join(jobDir, JOB_CANCEL_FILE))) {
        const ctrl = doc2mdAbortControllers.get(jobId);
        if (ctrl && !ctrl.signal.aborted) ctrl.abort();
        return;
      }
      const cur = readJsonSafe(join(jobDir, "job-meta.json"), null);
      if (!cur || cur.status !== "running") return;
      const liveProg = readDoc2mdLiveProgress(jobDir, cur.progress || {});
      const pageStr =
        liveProg.totalPages > 0
          ? ` (${liveProg.extractedPages || 0}/${liveProg.totalPages} 页 · 分片 ${liveProg.doneFiles || 0}/${liveProg.totalFiles || 1})`
          : liveProg.totalFiles > 0
            ? ` (已完成 ${liveProg.doneFiles || 0}/${liveProg.totalFiles} 份文档)`
            : "";
      saveDoc2mdJob(jobId, {
        ...cur,
        progress: liveProg,
        phaseLabel: `${phaseLabelPrefix}${pageStr}`
      });
    } catch {}
  }, 1500);

  return runPython(scriptPath, args, timeoutMs, { signal }).finally(() => {
    clearInterval(pollTimer);
  });
}

function cancelDoc2mdJob(jobId) {
  const jobDir = resolveDoc2mdJobDir(jobId, true);
  const cur = loadDoc2mdJob(jobId);
  const wasActive = isDoc2mdJobActive(jobId) || cur.status === "running";
  try {
    writeFileSync(join(jobDir, JOB_CANCEL_FILE), new Date().toISOString() + "\n", "utf8");
  } catch {}
  const controller = doc2mdAbortControllers.get(jobId);
  if (controller && !controller.signal.aborted) {
    controller.abort();
  }
  if (!wasActive) {
    try { rmSync(join(jobDir, JOB_CANCEL_FILE), { force: true }); } catch {}
    return { canceled: false, job: cur };
  }
  const liveProg = readDoc2mdLiveProgress(jobDir, cur.progress || {});
  const updated = saveDoc2mdJob(jobId, {
    ...cur,
    status: "failed",
    phase: "canceled",
    phaseLabel: "已手动停止解析（已保留断点，可继续原批次）",
    progress: { ...liveProg, canResume: true },
    error: "已手动停止解析。"
  });
  return { canceled: true, job: updated };
}


async function runStandaloneDoc2mdValidators(
  outDir,
  jobDir,
  validateOutputPy,
  extractFormulasPy,
  validateMathCjs,
  resourceRoot = null,
  prefix = ""
) {
  const valArgs = [outDir, "--images-dir", "images", "--json"];
  if (resourceRoot) {
    valArgs.push("--resource-root", resourceRoot);
  }
  const valOutPath = join(jobDir, `${prefix}validate-output.json`);
  const formulasJson = join(jobDir, `${prefix}formulas.json`);
  const mathReportJson = join(jobDir, `${prefix}math-report.json`);
  // Clear previous reports first: a crashed validator must not leave an older
  // report that a later run would read as its own result.
  for (const stalePath of [valOutPath, formulasJson, mathReportJson]) {
    rmSync(stalePath, { force: true });
  }
  const valRes = await runPython(validateOutputPy, valArgs, 60000);
  if (!valRes.parsed || typeof valRes.parsed.rawText === "string") {
    throw new Error(
      `结构校验未产出报告（exit ${valRes.exitCode}）：${String(valRes.stderr || "").trim().slice(0, 400) || "无输出"}`
    );
  }
  writeJsonSafe(valOutPath, valRes.parsed);
  const extRes = await runPython(extractFormulasPy, [outDir, "--out", formulasJson], 60000);
  // Exit 1 = 发现定界/解析错误，但清单已写出，属可报告结果；无清单或其它退出码才算执行失败。
  if (!existsSync(formulasJson) || ![0, 1].includes(extRes.exitCode)) {
    throw new Error(
      `公式提取失败（exit ${extRes.exitCode}）：${String(extRes.stderr || "").trim().slice(0, 400) || "无输出"}`
    );
  }
  {
    const formulas = readJsonSafe(formulasJson, []);
    const { childEnv } = getEffectiveConfig();
    const mathArgs = [validateMathCjs, formulasJson, "--report", mathReportJson];
    if (!Array.isArray(formulas) || formulas.length === 0) {
      mathArgs.push("--allow-empty");
    }
    const mathRes = spawnSync("node", mathArgs, {
      cwd: dirname(validateMathCjs),
      env: childEnv,
      encoding: "utf8",
      timeout: 30000,
      windowsHide: true
    });
    // Exit 1 =公式编译错误（报告仍有效）；崩溃/超时/无报告才算执行失败。
    if (!existsSync(mathReportJson) || ![0, 1].includes(mathRes.status)) {
      throw new Error(
        `KaTeX 校验未产出报告（exit ${mathRes.status}）：${String(mathRes.stderr || mathRes.error?.message || "").trim().slice(0, 400) || "无输出"}`
      );
    }
  }
  return {
    validateOutputPath: valOutPath,
    formulasPath: formulasJson,
    mathReportPath: mathReportJson
  };
}

async function startKatexPreviewServer(outDir, requestedPort = 8766, openInBrowser = true) {
  await prepareDocumentRuntime();
  const resolvedOut = resolveWorkspacePath(outDir);
  assertReadablePath(resolvedOut);
  if (!existsSync(resolvedOut) || !statSync(resolvedOut).isDirectory()) {
    throw new Error(`预览目录不存在: ${resolvedOut}`);
  }
  const existing = findLivePreview(resolvedOut);
  if (existing) {
    if (openInBrowser && !process.env.SANMU_TEST_NO_BROWSER) {
      openFileInSystem(existing.url);
    }
    return { url: existing.url, port: existing.port, outDir: resolvedOut, reused: true };
  }

  const scriptsDir = resolveDoc2mdScriptsDir();
  const previewPy = join(scriptsDir, "preview_server.py");
  const katexInfo = resolveKatexNodeModules(scriptsDir);
  const { childEnv } = getEffectiveConfig();
  const pyRt = resolvePythonRuntime();
  if (!pyRt.supported) {
    throw new SanmuError("未检测到 Python 3.10+ 运行环境，无法启动本地 KaTeX 预览服务。", {
      kind: ERROR_CODES.DEPENDENCY_MISSING
    });
  }

  const registry = readPreviewRegistry();
  const usedPorts = new Set([
    ...[...activePreviewServers.values()].map((v) => v.port),
    ...Object.values(registry).filter((v) => v && isProcessAlive(Number(v.pid))).map((v) => Number(v.port))
  ]);
  let port = Number(requestedPort) || 8766;
  while (usedPorts.has(port)) port++;

  const args = [...pyRt.prefixArgs, previewPy, resolvedOut, "--port", String(port)];
  if (katexInfo.katexDistDir) {
    args.push("--katex-dir", katexInfo.katexDistDir);
  }

  const child = spawn(pyRt.cmd, args, {
    cwd: scriptsDir,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
  });

  await new Promise((r) => setTimeout(r, 350));
  if (child.exitCode !== null) {
    throw new Error(`启动 KaTeX 预览服务失败: ${stderr.trim() || `退出码 ${child.exitCode}`}`);
  }

  const url = `http://127.0.0.1:${port}/`;
  const startedAt = new Date().toISOString();
  activePreviewServers.set(resolvedOut, {
    child,
    port,
    url,
    outDir: resolvedOut,
    startedAt
  });
  try {
    updatePreviewRegistry((reg) => {
      reg[resolvedOut] = { outDir: resolvedOut, port, url, pid: child.pid, host: hostname(), startedAt };
    });
  } catch {}
  child.on("close", () => {
    if (activePreviewServers.get(resolvedOut)?.child === child) {
      activePreviewServers.delete(resolvedOut);
    }
    try {
      updatePreviewRegistry((reg) => {
        if (reg[resolvedOut]?.pid === child.pid) delete reg[resolvedOut];
      });
    } catch {}
  });

  if (openInBrowser && !process.env.SANMU_TEST_NO_BROWSER) {
    openFileInSystem(url);
  }
  return { url, port, outDir: resolvedOut, reused: false };
}

function stopKatexPreviewServer(outDir = null) {
  const target = outDir ? resolveWorkspacePath(outDir) : null;
  let stopped = 0;
  const stoppedKeys = new Set();
  for (const [key, entry] of [...activePreviewServers.entries()]) {
    if (!target || key === target) {
      try {
        entry.child.kill();
      } catch {}
      activePreviewServers.delete(key);
      stoppedKeys.add(key);
      stopped++;
    }
  }
  try {
    const localHost = hostname();
    updatePreviewRegistry((reg) => {
      for (const [key, entry] of Object.entries(reg)) {
        if (target && key !== target) continue;
        if (!stoppedKeys.has(key) && (!entry.host || entry.host === localHost) && isProcessAlive(Number(entry.pid))) {
          try {
            process.kill(Number(entry.pid));
            stopped++;
          } catch {}
        }
        delete reg[key];
      }
    });
  } catch {}
  return stopped;
}

export { JOB_CANCEL_FILE, acquireJobLease, activeDoc2mdJobs, assertResearchBuildSucceeded, autoGenerateBookChapters, buildLocalNativeRaw, cancelDoc2mdJob, collectDoc2mdOutputStats, doc2mdAbortControllers, isDoc2mdJobActive, listRecentDoc2mdJobs, loadDoc2mdJob, readDoc2mdLiveProgress, resolveDoc2mdJobDir, runDoc2mdPythonWithProgress, runStandaloneDoc2mdValidators, saveDoc2mdJob, startKatexPreviewServer, stopKatexPreviewServer, withDoc2mdJobLock };
