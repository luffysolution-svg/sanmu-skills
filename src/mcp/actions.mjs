import { createHash } from "node:crypto";
import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { ensureSaveDir } from "./config.mjs";
import { formatZoteroBasenameJs, inspectLocalDocumentFile, sanitizeDoc2mdTitle } from "./doc2md-files.mjs";
import { cancelDoc2mdJob, collectDoc2mdOutputStats, isDoc2mdJobActive, listRecentDoc2mdJobs, loadDoc2mdJob, resolveDoc2mdJobDir, runStandaloneDoc2mdValidators, saveDoc2mdJob, startKatexPreviewServer, stopKatexPreviewServer, withDoc2mdJobLock } from "./doc2md-jobs.mjs";
import { launchDoc2mdJob } from "./doc2md-runner.mjs";
import { getFullPanelState } from "./panel-state.mjs";
import { inspectPdfBufferNode, linkSavedPdf } from "./pdf-store.mjs";
import { makeRunId, runPython } from "./python-runner.mjs";
import { DOC2MD_JOBS_DIR, FETCH_PDF_PY, RUNS_DIR, prepareDocumentRuntime, resolveDoc2mdScriptsDir, resolveEnvPath } from "./runtime-context.mjs";
import { assertReadablePath, makeSafeFileStem, resolveWorkspacePath, uniqueDestination, writeJsonSafe } from "./storage.mjs";
import { ERROR_CODES, SanmuError } from "../shared/errors.mjs";

async function claimBrowserPdf(input = {}) {
  const cleanDoi = input.doi ? String(input.doi).trim() : "";
  const cleanTitle = input.title ? String(input.title).trim() : "";
  const destDir = ensureSaveDir(input.saveDir);
  const customDownloadDir = resolveEnvPath(process.env.SANMU_BROWSER_DOWNLOAD_DIR);
  const scanDirs = [
    ...(customDownloadDir ? [resolve(customDownloadDir)] : [join(homedir(), "Downloads")]),
    destDir
  ];

  const nowMs = Date.now();
  const maxAgeMs = 30 * 60 * 1000;
  const seenPaths = new Set();
  const rawCandidates = [];

  for (const dir of scanDirs) {
    try {
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".pdf") continue;
        const fullPath = resolve(dir, entry.name);
        if (seenPaths.has(fullPath)) continue;
        seenPaths.add(fullPath);
        const st = statSync(fullPath);
        if (nowMs - st.mtimeMs <= maxAgeMs && st.size > 0 && st.size <= 120 * 1024 * 1024) {
          rawCandidates.push({ fullPath, name: entry.name, mtimeMs: st.mtimeMs, size: st.size });
        }
      }
    } catch {
      // Ignore inaccessible directories
    }
  }

  rawCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const candidates = rawCandidates.slice(0, 10);
  if (candidates.length === 0) {
    throw new Error(
      "未在系统下载目录 (Downloads) 或保存目录中发现最近 30 分钟内新下载的 PDF 文件。请先在浏览器中下载 PDF，完成后再点击「导入已下载 PDF」。"
    );
  }

  let selected = null;
  const validCandidates = [];

  for (const cand of candidates) {
    let buf;
    try {
      buf = readFileSync(cand.fullPath);
    } catch {
      continue;
    }
    const nodeChecks = inspectPdfBufferNode(buf);
    if (!nodeChecks) continue;

    const sha256 = createHash("sha256").update(buf).digest("hex");
    const pyArgs = ["--check-local", cand.fullPath];
    if (cleanDoi) pyArgs.push("--doi", cleanDoi);
    if (cleanTitle) pyArgs.push("--title", cleanTitle);
    const pyRes = await runPython(FETCH_PDF_PY, pyArgs, 25000);
    const pyIdentity = pyRes.exitCode === 0 ? pyRes.parsed?.identity : null;
    // PDF metadata and later-page streams are not evidence about the first page.
    const identity = { ...(pyIdentity || {}), status: pyIdentity?.status === "matched" ? "matched" : "needs_review" };

    const enrichedCand = {
      ...cand,
      sha256,
      checks: pyRes.parsed?.format_checks || nodeChecks,
      identity,
      hasConflictingDoi: Boolean(pyIdentity?.has_conflicting_doi)
    };
    validCandidates.push(enrichedCand);

    if (identity.status === "matched") {
      selected = enrichedCand;
      break;
    }
  }

  if (!selected) {
    const recent3MinValid = validCandidates.filter(
      (c) => nowMs - c.mtimeMs <= 3 * 60 * 1000 && !c.hasConflictingDoi
    );
    if (recent3MinValid.length === 1) {
      selected = {
        ...recent3MinValid[0],
        identity: {
          ...(recent3MinValid[0].identity || {}),
          status: "needs_review",
          reason: "claimed_unique_recent_download"
        }
      };
    }
  }

  if (!selected) {
    throw new Error(
      `已扫描最近 30 分钟内的 ${candidates.length} 个候选 PDF 文件，但未找到首屏匹配目标论文 DOI/标题的 PDF（且无最近 3 分钟内唯一新下载的无冲突 PDF）。请确认已在浏览器中完成目标文献下载，或点击「选择本地 PDF」手动指定文件。`
    );
  }
  return archiveVerifiedPdf(selected, input, destDir, { runPrefix: "claim-pdf", claimedFromBrowser: true });
}

async function archiveVerifiedPdf(selected, input, destDir, { runPrefix = "claim-pdf", claimedFromBrowser = true } = {}) {
  const cleanDoi = input.doi ? String(input.doi).trim() : "";
  const cleanTitle = input.title ? String(input.title).trim() : "";
  const runId = makeRunId(runPrefix);
  const outDir = join(RUNS_DIR, runId);
  mkdirSync(outDir, { recursive: true });

  const fileStem = makeSafeFileStem(input.year, input.title, input.doi || runId, input.doi || input.paperKey || "");
  const shortSuffix = String(input.doi || input.paperKey || selected.sha256 || "")
    .replace(/^(?:doi:|openalex:|s2:|pmid:|pmcid:|arxiv:)/i, "")
    .replace(/^10\.\d{4,9}\//i, "")
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(-8);
  const desiredFilename = shortSuffix && !fileStem.endsWith(`-${shortSuffix}`)
    ? `${fileStem}-${shortSuffix}.pdf`
    : `${fileStem}.pdf`;

  let savedPdfPath;
  if (resolve(dirname(selected.fullPath)) === resolve(destDir) && basename(selected.fullPath) === desiredFilename) {
    savedPdfPath = selected.fullPath;
  } else {
    savedPdfPath = uniqueDestination(destDir, desiredFilename, shortSuffix || runId);
    copyFileSync(selected.fullPath, savedPdfPath, fsConstants.COPYFILE_EXCL);
  }

  const identityStatus = selected.identity?.status === "matched" ? "matched" : "needs_review";
  const acq = {
    schema_version: "1.0",
    retrieved_at: new Date().toISOString(),
    status: "file_obtained",
    claimed_from_browser: claimedFromBrowser,
    claimed_source_path: selected.fullPath,
    saved_pdf_path: savedPdfPath,
    saved_dir: destDir,
    file: basename(savedPdfPath),
    sha256: selected.sha256,
    format_checks: selected.checks,
    identity: { ...(selected.identity || {}), status: identityStatus },
    identity_status: identityStatus,
    requested_identity: { doi: cleanDoi || null, title: cleanTitle || null },
    read: false
  };
  writeJsonSafe(join(outDir, "acquisition.json"), acq);

  const key = input.paperKey || (cleanDoi ? `doi:${cleanDoi.toLowerCase()}` : null);
  linkSavedPdf(key, acq);

  const panelState = await getFullPanelState();
  return {
    text: `已成功导入本地 PDF 并归档至：\`${savedPdfPath}\`\n- 首屏身份核验: \`${identityStatus}\`（原文件：\`${selected.name}\`）`,
    structured: {
      ...panelState,
      lastDownload: {
        runId,
        outDir,
        pdfPath: savedPdfPath,
        savedDir: destDir,
        claimedFrom: selected.fullPath,
        identity_status: identityStatus,
        acquisition: acq
      }
    }
  };
}

async function importLocalPdf(input = {}) {
  const rawPath = String(input.localPdfPath || "").trim();
  if (!rawPath) throw new Error("请先选择要导入的本地 PDF 文件。");
  const fullPath = resolveWorkspacePath(rawPath);
  assertReadablePath(fullPath);
  if (!existsSync(fullPath)) throw new Error(`未找到本地 PDF 文件: ${fullPath}`);
  const st = statSync(fullPath);
  if (!st.isFile() || st.size <= 0 || st.size > 150 * 1024 * 1024) {
    throw new Error("所选文件无效或超过 150 MiB 上限。");
  }
  const buf = readFileSync(fullPath);
  const nodeChecks = inspectPdfBufferNode(buf);
  if (!nodeChecks) {
    throw new Error("所选文件不是有效的 PDF 文档（缺少 %PDF 文件头或 %%EOF 文件尾）。");
  }
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const cleanDoi = input.doi ? String(input.doi).trim() : "";
  const cleanTitle = input.title ? String(input.title).trim() : "";
  const pyArgs = ["--check-local", fullPath];
  if (cleanDoi) pyArgs.push("--doi", cleanDoi);
  if (cleanTitle) pyArgs.push("--title", cleanTitle);
  const pyRes = await runPython(FETCH_PDF_PY, pyArgs, 25000);
  const pyIdentity = pyRes.exitCode === 0 ? pyRes.parsed?.identity : null;
  const identity = {
    ...(pyIdentity || {}),
    status: pyIdentity?.status === "matched" ? "matched" : "needs_review"
  };
  const destDir = ensureSaveDir(input.saveDir);
  return archiveVerifiedPdf(
    {
      fullPath,
      name: basename(fullPath),
      sha256,
      checks: pyRes.parsed?.format_checks || nodeChecks,
      identity
    },
    input,
    destDir,
    { runPrefix: "import-pdf", claimedFromBrowser: false }
  );
}


async function startOrRunDoc2mdJob(input = {}) {
  const mode = ["research", "slides", "book"].includes(input.mode) ? input.mode : "research";
  const ocrEngine = ["mineru", "local_fast", "existing_raw"].includes(input.ocrEngine)
    ? input.ocrEngine
    : "mineru";

  let pdfPath = input.pdfPath ? String(input.pdfPath).trim() : "";
  let siPdfPath = input.siPdfPath ? String(input.siPdfPath).trim() : "";
  let pptxPath = input.pptxPath ? String(input.pptxPath).trim() : "";
  const rawDirectory = input.existingRawDir?.trim();
  const existingRawDir = rawDirectory ? resolveWorkspacePath(rawDirectory) : null;

  if (pdfPath) {
    const info = inspectLocalDocumentFile(pdfPath);
    if (!info || info.isDirectory) throw new Error(`未找到有效的主文档文件: ${pdfPath}`);
    if (info.ext === ".pptx" && !pptxPath) {
      pptxPath = info.path;
      pdfPath = info.siblingPdfPath || "";
    } else {
      pdfPath = info.path;
      if (mode === "slides" && !pptxPath && info.siblingPptxPath) {
        pptxPath = info.siblingPptxPath;
      }
      if (mode === "research" && !siPdfPath && info.siblingSiPdfPath && input.autoDetectSi !== false) {
        siPdfPath = info.siblingSiPdfPath;
      }
    }
  }
  if (pptxPath) {
    const pInfo = inspectLocalDocumentFile(pptxPath);
    if (!pInfo || pInfo.isDirectory) throw new Error(`未找到有效的 PPTX 课件文件: ${pptxPath}`);
    pptxPath = pInfo.path;
    if (!pdfPath && pInfo.siblingPdfPath) {
      pdfPath = pInfo.siblingPdfPath;
    }
  }
  if (siPdfPath) {
    const sInfo = inspectLocalDocumentFile(siPdfPath);
    if (!sInfo || sInfo.isDirectory) throw new Error(`未找到有效的补充材料 (SI) PDF 文件: ${siPdfPath}`);
    siPdfPath = sInfo.path;
  }

  if (ocrEngine === "existing_raw") {
    if (!existingRawDir) throw new Error("选择「复用已有 OCR 目录」时，请提供 existingRawDir 路径。");
    assertReadablePath(existingRawDir);
    if (!existsSync(existingRawDir)) throw new Error(`指定的 OCR 目录不存在: ${existingRawDir}`);
  } else if (!pdfPath && !(mode === "slides" && pptxPath)) {
    throw new Error("请先选择或提供要解析的本地 PDF（或课件 PPTX）文件路径。");
  }

  const baseSaveDir = ensureSaveDir(input.saveDir, "resolvedDoc2mdDir");
  const primarySource = pdfPath || pptxPath || existingRawDir;
  const fallbackStem = basename(primarySource, extname(primarySource)) || "document";
  const metadata = input.metadata && typeof input.metadata === "object" ? input.metadata : {};

  const maxSafeStemLen = Math.max(24, Math.min(84, Math.floor((236 - baseSaveDir.length - 16) / 2)));
  let folderStem = input.outputFolderName ? sanitizeDoc2mdTitle(input.outputFolderName, maxSafeStemLen) : "";
  if (!folderStem) {
    if (mode === "research") {
      folderStem = sanitizeDoc2mdTitle(formatZoteroBasenameJs(metadata, fallbackStem), maxSafeStemLen);
    } else if (mode === "slides") {
      folderStem = `${sanitizeDoc2mdTitle(metadata.title || fallbackStem, Math.max(20, maxSafeStemLen - 6))}-课件笔记`;
    } else {
      folderStem = `${sanitizeDoc2mdTitle(metadata.title || fallbackStem, Math.max(20, maxSafeStemLen - 5))}-知识库`;
    }
  }

  const jobId = makeRunId(`doc2md-${mode}`);
  let outDir = join(baseSaveDir, folderStem);
  let priorJobToSeedStateFrom = null;
  if (existsSync(outDir)) {
    const recentJobs = listRecentDoc2mdJobs(50);
    const matchingPriorJob = recentJobs.find((pj) => pj?.outDir && resolve(pj.outDir) === resolve(outDir)) || null;
    const isSameSource = Boolean(
      matchingPriorJob &&
        ((pdfPath && matchingPriorJob.input?.pdfPath && resolve(matchingPriorJob.input.pdfPath) === resolve(pdfPath)) ||
          (pptxPath && matchingPriorJob.input?.pptxPath && resolve(matchingPriorJob.input.pptxPath) === resolve(pptxPath)) ||
          (existingRawDir &&
            matchingPriorJob.input?.existingRawDir &&
            resolve(matchingPriorJob.input.existingRawDir) === existingRawDir))
    );
    if (matchingPriorJob && (isSameSource || Boolean(input.outputFolderName))) {
      priorJobToSeedStateFrom = matchingPriorJob;
    } else if (!input.outputFolderName) {
      outDir = uniqueDestination(baseSaveDir, folderStem, input.paperKey || metadata.doi || jobId);
      folderStem = basename(outDir);
    }
  }
  const siOutDir = mode === "research" && siPdfPath ? `${outDir} - SI` : null;

  if (priorJobToSeedStateFrom) {
    try {
      const prevJobDir = resolveDoc2mdJobDir(priorJobToSeedStateFrom.jobId, false);
      const nextJobDir = resolveDoc2mdJobDir(jobId, false);
      for (const stateSub of ["state-main", "state-si"]) {
        for (const stateFile of [".build-ownership.json", "build-report.json"]) {
          const prevFile = join(prevJobDir, stateSub, stateFile);
          if (existsSync(prevFile)) {
            const nextStateSubDir = join(nextJobDir, stateSub);
            mkdirSync(nextStateSubDir, { recursive: true });
            copyFileSync(prevFile, join(nextStateSubDir, stateFile));
          }
        }
      }
    } catch {}
  }

  const displayTitle = metadata.title || fallbackStem;
  saveDoc2mdJob(jobId, {
    jobId,
    mode,
    ocrEngine,
    title: displayTitle,
    status: "running",
    phase: "preflight",
    phaseLabel: "正在预检源文件与初始化解析任务...",
    createdAt: new Date().toISOString(),
    outDir,
    siOutDir,
    saveDir: baseSaveDir,
    input: {
      mode,
      ocrEngine,
      pdfPath: pdfPath || null,
      siPdfPath: siPdfPath || null,
      pptxPath: pptxPath || null,
      existingRawDir,
      chaptersJsonPath: input.chaptersJsonPath ? resolveWorkspacePath(input.chaptersJsonPath) : null,
      language: input.language || (mode === "research" ? "en" : "ch"),
      autoRepairs: input.autoRepairs !== false,
      keepTableImages: input.keepTableImages !== false,
      agentIndex: Boolean(input.agentIndex),
      readingOrder: input.readingOrder || "source",
      chunkSize: Number(input.chunkSize) || 96,
      bookSplitOnly: Boolean(input.bookSplitOnly),
      saveDir: baseSaveDir,
      outputFolderName: folderStem,
      paperKey: input.paperKey || null,
      zoteroItemKey: input.zoteroItemKey || null,
      metadata
    },
    progress: {
      totalFiles: siPdfPath ? 2 : 1,
      doneFiles: 0,
      extractedPages: 0,
      totalPages: 0,
      canResume: false
    },
    stats: null,
    error: null
  });

  const job = await launchDoc2mdJob(jobId, { background: input.async });
  const panelState = await getFullPanelState();
  if (input.async) {
    return {
      text:
        job.status === "completed"
          ? `文档《${job.title}》已完成解析并存入：\`${job.outDir}\`\n- 主 Markdown: \`${job.stats?.primaryMarkdownPath || job.outDir}\`\n- 提取高清图: ${job.stats?.totalImageCount || 0} 张 · 公式: ${job.stats?.formulaCount || 0} 处 (KaTeX校验: ${job.stats?.mathPassed ? "通过" : "含告警"})`
          : `已启动文档解析任务 \`${jobId}\`（${job.phaseLabel}），目标目录：\`${job.outDir}\`。`,
      structured: {
        ...panelState,
        activeDoc2mdJob: job
      }
    };
  }

  return {
    text:
      job.status === "ocr_completed"
        ? `教材《${job.title}》已完成切片与云端 OCR（预生成章节表：\`${job.chaptersDraftPath}\`）。可核对章节表后执行装配。`
        : `文档《${job.title}》已完成 Markdown 解析与 KaTeX 校验。\n- 输出目录: \`${job.outDir}\`${job.siOutDir ? `\n- 补充材料 (SI) 目录: \`${job.siOutDir}\`` : ""}\n- 主文档: \`${job.stats?.primaryMarkdownPath || job.outDir}\`\n- 提取高清图片: ${job.stats?.totalImageCount || 0} 张 · 公式: ${job.stats?.formulaCount || 0} 处 (KaTeX校验: ${job.stats?.mathPassed ? "通过" : "存在告警"})`,
    structured: {
      ...panelState,
      activeDoc2mdJob: job
    }
  };
}

async function manageDoc2mdAction(input = {}) {
  const act = input.action || "status";
  if (act === "doctor") {
    const scriptsDir = resolveDoc2mdScriptsDir();
    const res = await runPython(join(scriptsDir, "doctor.py"), ["--json"], 20000);
    const panelState = await getFullPanelState();
    return {
      text: `文档解析环境自检 (${res.parsed?.status || "unknown"})：\n${(res.parsed?.checks || []).map((c) => `- [${c.status}] ${c.name}: ${c.detail}`).join("\n")}`,
      structured: {
        ...panelState,
        doc2mdDoctor: res.parsed
      }
    };
  }
  if (act === "status") {
    const job = input.jobId ? loadDoc2mdJob(input.jobId) : listRecentDoc2mdJobs(1)[0] || null;
    const panelState = await getFullPanelState();
    return {
      text: job ? `解析任务 \`${job.jobId}\` 状态：${job.phaseLabel || job.status}` : "当前暂无文档解析任务。",
      structured: {
        ...panelState,
        activeDoc2mdJob: job
      }
    };
  }
  if (act === "cancel") {
    if (!input.jobId) throw new Error("停止解析任务需要提供 jobId。");
    const res = cancelDoc2mdJob(input.jobId);
    const panelState = await getFullPanelState();
    return {
      text: res.canceled
        ? `已请求停止解析任务 \`${input.jobId}\`（已保留断点，可随时点击「继续原批次」恢复）。`
        : `任务 \`${input.jobId}\` 当前未在运行中（状态：${res.job?.status || "unknown"}）。`,
      structured: { ...panelState, activeDoc2mdJob: res.job, canceledDoc2mdJobId: res.canceled ? input.jobId : null }
    };
  }
  if (act === "resume" || act === "rebuild") {
    if (!input.jobId) throw new Error(`操作 ${act} 需要提供 jobId。`);
    const cur = loadDoc2mdJob(input.jobId);
    if (isDoc2mdJobActive(cur.jobId)) {
      const panelState = await getFullPanelState();
      return {
        text: `任务 \`${cur.jobId}\` 正在后台运行中：${cur.phaseLabel}`,
        structured: { ...panelState, activeDoc2mdJob: cur }
      };
    }
    const job = await launchDoc2mdJob(cur.jobId, {
      background: input.async,
      rebuildOnly: act === "rebuild",
      chaptersJsonPath: input.chaptersJsonPath || null,
      repairsJsonPath: input.repairsJsonPath || null
    });
    const panelState = await getFullPanelState();
    if (input.async) {
      return {
        text: `已启动${act === "rebuild" ? "重新装配与校验" : "断点续传"}任务 \`${cur.jobId}\`（${job.phaseLabel}）。`,
        structured: { ...panelState, activeDoc2mdJob: job }
      };
    }
    return {
      text: `任务 \`${job.jobId}\` 已完成：${job.phaseLabel}\n- 输出目录：\`${job.outDir}\``,
      structured: { ...panelState, activeDoc2mdJob: job }
    };
  }
  if (act === "validate") {
    await prepareDocumentRuntime();
    const job = input.jobId ? loadDoc2mdJob(input.jobId) : null;
    const targetOut = input.outDir ? resolveWorkspacePath(input.outDir) : job?.outDir;
    if (!targetOut || !existsSync(targetOut)) {
      throw new Error("未找到要校验的知识库输出目录。");
    }
    assertReadablePath(targetOut);
    const scriptsDir = resolveDoc2mdScriptsDir();
    const isTempValDir = !job;
    const jobDir = job ? resolveDoc2mdJobDir(job.jobId, true) : mkdtempSync(join(DOC2MD_JOBS_DIR, ".val-"));
    try {
      const siOutDir = job?.siOutDir && existsSync(job.siOutDir) ? resolve(job.siOutDir) : null;
      const resourceRoot = siOutDir ? dirname(targetOut) : null;
      const mainReports = await runStandaloneDoc2mdValidators(
        targetOut,
        jobDir,
        join(scriptsDir, "validate_output.py"),
        join(scriptsDir, "extract_formulas.py"),
        join(scriptsDir, "validate_math.cjs"),
        resourceRoot,
        ""
      );
      let siReports = null;
      if (siOutDir) {
        siReports = await runStandaloneDoc2mdValidators(
          siOutDir,
          jobDir,
          join(scriptsDir, "validate_output.py"),
          join(scriptsDir, "extract_formulas.py"),
          join(scriptsDir, "validate_math.cjs"),
          dirname(targetOut),
          "si-"
        );
      }
      const stats = collectDoc2mdOutputStats(
        targetOut,
        siOutDir,
        null,
        jobDir,
        null,
        {
          ...mainReports,
          ...(siReports
            ? {
                siValidateOutputPath: siReports.validateOutputPath,
                siFormulasPath: siReports.formulasPath,
                siMathReportPath: siReports.mathReportPath
              }
            : {})
        }
      );
      let updatedJob = job;
      if (job) {
        updatedJob = saveDoc2mdJob(job.jobId, { ...job, stats });
      }
      const panelState = await getFullPanelState();
      return {
        text: `校验完成（\`${targetOut}\`）：Markdown ${stats.markdownCount} 份 · 图片 ${stats.totalImageCount} 张 · 公式 ${stats.formulaCount} 处（结构校验: ${stats.outputValidationPassed ? "通过" : "未通过"} · KaTeX: ${stats.mathPassed ? "100% 通过" : `${stats.mathErrors} 处报错`}）`,
        structured: { ...panelState, activeDoc2mdJob: updatedJob, validationStats: stats }
      };
    } finally {
      if (isTempValDir && existsSync(jobDir)) {
        rmSync(jobDir, { recursive: true, force: true });
      }
    }
  }
  if (act === "preview") {
    const job = input.jobId ? loadDoc2mdJob(input.jobId) : null;
    const targetOut = input.outDir || job?.outDir;
    if (!targetOut) throw new Error("请提供要预览的知识库目录 (outDir) 或任务 ID (jobId)。");
    const prev = await startKatexPreviewServer(targetOut, input.port || 8766, input.openInBrowser !== false);
    const panelState = await getFullPanelState();
    return {
      text: `KaTeX 本地渲染预览服务已就绪：[${prev.url}](${prev.url})（目录：\`${prev.outDir}\`）`,
      structured: { ...panelState, previewServer: prev, activeDoc2mdJob: job ? loadDoc2mdJob(job.jobId) : null }
    };
  }
  if (act === "stop_preview") {
    const job = input.jobId ? loadDoc2mdJob(input.jobId) : null;
    const targetOut = input.outDir || job?.outDir || null;
    if (job && !targetOut) throw new Error("此任务没有可停止预览的输出目录。");
    const count = stopKatexPreviewServer(targetOut);
    const panelState = await getFullPanelState();
    return {
      text: `已停止 ${count} 个本地 KaTeX 预览服务。`,
      structured: { ...panelState, stoppedPreviews: count }
    };
  }
  if (act === "delete") {
    if (!input.jobId) throw new Error("删除解析任务需要提供 jobId。");
    const jobDir = resolveDoc2mdJobDir(input.jobId, true);
    withDoc2mdJobLock(input.jobId, () => {
      if (isDoc2mdJobActive(input.jobId)) {
        throw new SanmuError("解析任务正在运行，完成后才能删除记录。", {
          kind: ERROR_CODES.JOB_ACTIVE,
          retryable: true
        });
      }
      rmSync(jobDir, { recursive: true, force: true });
    });
    const panelState = await getFullPanelState();
    return {
      text: `已移除解析任务记录 \`${input.jobId}\`（已产出的知识库 Markdown 文件保持不变）。`,
      structured: { ...panelState, deletedDoc2mdJobId: input.jobId }
    };
  }
  if (act === "clear_all") {
    let count = 0;
    if (existsSync(DOC2MD_JOBS_DIR)) {
      for (const d of readdirSync(DOC2MD_JOBS_DIR, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith(".")) continue;
        try {
          withDoc2mdJobLock(d.name, () => {
            if (!isDoc2mdJobActive(d.name)) {
              rmSync(join(DOC2MD_JOBS_DIR, d.name), { recursive: true, force: true });
              count++;
            }
          });
        } catch {}
      }
    }
    const panelState = await getFullPanelState();
    return {
      text: `已清空 ${count} 条历史解析任务记录（已产出的知识库 Markdown 文件保持不变）。`,
      structured: { ...panelState, clearedDoc2mdCount: count }
    };
  }
  throw new Error(`未知的 manage_doc2md 操作: ${act}`);
}

export { claimBrowserPdf, importLocalPdf, manageDoc2mdAction, startOrRunDoc2mdJob };
