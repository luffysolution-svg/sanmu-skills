import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { getEffectiveConfig, redactSecrets } from "./config.mjs";
import { sanitizeDoc2mdTitle } from "./doc2md-files.mjs";
import { JOB_CANCEL_FILE, acquireJobLease, activeDoc2mdJobs, assertResearchBuildSucceeded, autoGenerateBookChapters, buildLocalNativeRaw, collectDoc2mdOutputStats, doc2mdAbortControllers, loadDoc2mdJob, readDoc2mdLiveProgress, resolveDoc2mdJobDir, runDoc2mdPythonWithProgress, runStandaloneDoc2mdValidators, saveDoc2mdJob } from "./doc2md-jobs.mjs";
import { computePaperKey, normalizeDoi } from "./paper-identity.mjs";
import { pythonFailure, runPython } from "./python-runner.mjs";
import { prepareDocumentRuntime, resolveDoc2mdScriptsDir } from "./runtime-context.mjs";
import { updateStateTransaction } from "./state.mjs";
import { isWithin, readJsonSafe, resolveWorkspacePath, writeJsonSafe } from "./storage.mjs";

async function executeDoc2mdJob(jobId, options = {}) {
  const scriptsDir = resolveDoc2mdScriptsDir();
  const mineruPy = join(scriptsDir, "mineru_ocr.py");
  const buildResearchPy = join(scriptsDir, "build_research_document.py");
  const buildMarkdownPy = join(scriptsDir, "build_markdown.py");
  const validateOutputPy = join(scriptsDir, "validate_output.py");
  const extractFormulasPy = join(scriptsDir, "extract_formulas.py");
  const validateMathCjs = join(scriptsDir, "validate_math.cjs");

  let job = loadDoc2mdJob(jobId);
  const jobDir = resolveDoc2mdJobDir(jobId, true);
  const ocrWorkDir = join(jobDir, "ocr-work");
  const stateMainDir = join(jobDir, "state-main");
  const stateSiDir = join(jobDir, "state-si");
  const sourceStagingDir = join(jobDir, "source-staging");
  mkdirSync(ocrWorkDir, { recursive: true });

  const repairsPath = options.repairsJsonPath ? resolveWorkspacePath(options.repairsJsonPath) : null;
  const input = job.input || {};
  const mode = input.mode || "research";
  const ocrEngine = input.ocrEngine || "mineru";
  const lang = input.language || (mode === "research" ? "en" : "ch");
  const outDir = resolve(job.outDir);
  const siOutDir = job.siOutDir ? resolve(job.siOutDir) : null;
  const signal = options.signal || null;
  const cancelPath = join(jobDir, JOB_CANCEL_FILE);
  try { rmSync(cancelPath, { force: true }); } catch {}
  const checkCanceled = () => {
    if (signal?.aborted || existsSync(cancelPath)) {
      throw Object.assign(new Error("已手动停止解析（已保留断点，可点击「继续原批次」恢复）"), { canceled: true });
    }
  };

  try {
    checkCanceled();
    await prepareDocumentRuntime();
    checkCanceled();
    // Prepare safe source PDF paths outside outDir so build_research_document containment check always passes
    let mainPdf = input.pdfPath ? resolve(input.pdfPath) : null;
    let siPdf = input.siPdfPath ? resolve(input.siPdfPath) : null;
    const pptxFile = input.pptxPath ? resolve(input.pptxPath) : null;

    if (mainPdf && isWithin(outDir, mainPdf)) {
      mkdirSync(sourceStagingDir, { recursive: true });
      const stagedMain = join(sourceStagingDir, basename(mainPdf));
      copyFileSync(mainPdf, stagedMain);
      mainPdf = stagedMain;
    }
    if (siPdf && siOutDir && (isWithin(outDir, siPdf) || isWithin(siOutDir, siPdf))) {
      mkdirSync(sourceStagingDir, { recursive: true });
      const stagedSi = join(sourceStagingDir, `si-${basename(siPdf)}`);
      copyFileSync(siPdf, stagedSi);
      siPdf = stagedSi;
    }

    let rawRootForBuild = join(ocrWorkDir, "raw");

    // Step 1: Obtain OCR / Raw content_list.json unless rebuildOnly or existing_raw
    if (options.rebuildOnly) {
      if (ocrEngine === "existing_raw" && input.existingRawDir) {
        rawRootForBuild = resolve(input.existingRawDir);
      }
    } else if (ocrEngine === "existing_raw") {
      if (!input.existingRawDir || !existsSync(input.existingRawDir)) {
        throw new Error("未找到指定的已有 OCR 结果目录 (existingRawDir)。");
      }
      rawRootForBuild = resolve(input.existingRawDir);
    } else if (ocrEngine === "local_fast" || (mode === "slides" && !mainPdf && pptxFile)) {
      job = saveDoc2mdJob(jobId, {
        ...job,
        status: "running",
        phase: "ocr_polling",
        phaseLabel: "正在提取本地原生文字层与内嵌高清图表..."
      });
      const filesSpec = [];
      if (mode === "research") {
        filesSpec.push({ path: mainPdf, data_id: "main" });
        if (siPdf) filesSpec.push({ path: siPdf, data_id: "si" });
      } else if (mode === "slides") {
        const slideId = sanitizeDoc2mdTitle(basename(pptxFile || mainPdf, extname(pptxFile || mainPdf)), 40).replace(/[^A-Za-z0-9_-]+/g, "_") || "slides01";
        filesSpec.push({ path: mainPdf || pptxFile, data_id: slideId });
      } else {
        filesSpec.push({ path: mainPdf, data_id: "part01" });
      }
      await buildLocalNativeRaw(ocrWorkDir, filesSpec, mode, signal);
      checkCanceled();
    } else {
      // Cloud MinerU OCR
      const eff = getEffectiveConfig();
      if (!eff.status.mineru_api_token?.configured) {
        throw new Error(
          "尚未配置 MINERU_API_TOKEN：请在右上角「设置」中填入 MinerU Token，或将解析引擎切换为「本地提取」。"
        );
      }
      if (!mainPdf || !existsSync(mainPdf)) {
        throw new Error("MinerU 云端 OCR 需要提供有效的 PDF 文件路径。");
      }

      if (mode === "book" && !existsSync(join(ocrWorkDir, "manifest.json"))) {
        job = saveDoc2mdJob(jobId, {
          ...job,
          status: "running",
          phase: "splitting",
          phaseLabel: `正在按每片 ${input.chunkSize || 96} 页拆分教材 PDF...`
        });
        const splitRes = await runPython(
          mineruPy,
          ["split", mainPdf, "--out-root", ocrWorkDir, "--chunk-size", String(input.chunkSize || 96)],
          180000,
          { signal }
        );
        if (splitRes.canceled) checkCanceled();
        if (splitRes.exitCode !== 0) {
          throw new Error(pythonFailure(splitRes, "教材 PDF 切片失败"));
        }
      } else if (mode !== "book" && !existsSync(join(ocrWorkDir, "ids.tsv"))) {
        const idLines = [];
        if (mode === "research") {
          idLines.push(`${mainPdf}\tmain`);
          if (siPdf && existsSync(siPdf)) idLines.push(`${siPdf}\tsi`);
        } else {
          const slideStem = basename(mainPdf, extname(mainPdf))
            .replace(/[^A-Za-z0-9_-]+/g, "_")
            .replace(/^[-_]+|[-_]+$/g, "")
            .slice(0, 48) || "slide01";
          const safeId = /^[A-Za-z0-9]/.test(slideStem) ? slideStem : `s_${slideStem}`;
          idLines.push(`${mainPdf}\t${safeId}`);
        }
        writeFileSync(join(ocrWorkDir, "ids.tsv"), idLines.join("\n") + "\n", "utf8");
      }

      const hasExistingJob = existsSync(join(ocrWorkDir, "job.json"));
      const ocrCmdArgs = hasExistingJob
        ? ["resume", "--out-root", ocrWorkDir, "--interval", "5"]
        : ["submit", "--id-file", join(ocrWorkDir, "ids.tsv"), "--language", lang, "--out-root", ocrWorkDir, "--interval", "5"];

      job = saveDoc2mdJob(jobId, {
        ...job,
        status: "running",
        phase: "ocr_polling",
        phaseLabel: hasExistingJob
          ? "正在继续 MinerU 云端 OCR 原批次..."
          : "正在上传并执行 MinerU 云端公式与图表 OCR..."
      });

      const ocrRes = await runDoc2mdPythonWithProgress(
        mineruPy,
        ocrCmdArgs,
        jobId,
        "MinerU 云端 OCR 识别中",
        1800000,
        signal
      );
      if (ocrRes.canceled) checkCanceled();
      if (ocrRes.exitCode !== 0) {
        throw new Error(pythonFailure(ocrRes, "MinerU 云端 OCR 未完成（可点击「继续原批次」恢复）"));
      }

      if (mode === "book" && input.bookSplitOnly && !options.rebuildOnly) {
        const draftChaptersPath = join(jobDir, "chapters-draft.json");
        const chapters = await autoGenerateBookChapters(mainPdf, join(ocrWorkDir, "manifest.json"), draftChaptersPath, signal);
        const doneJob = saveDoc2mdJob(jobId, {
          ...loadDoc2mdJob(jobId),
          status: "ocr_completed",
          phase: "ocr_completed",
          phaseLabel: `教材切片与云端 OCR 已完成（预生成 ${chapters.length} 章，可一键装配或发送给助手核对章节表）`,
          chaptersDraftPath: draftChaptersPath,
          chaptersPreview: chapters
        });
        return doneJob;
      }
    }

    // Step 2: Assembly & Validation
    checkCanceled();
    job = saveDoc2mdJob(jobId, {
      ...loadDoc2mdJob(jobId),
      status: "running",
      phase: "assembling",
      phaseLabel: "正在装配 Markdown、提取高清图表、归一化 LaTeX 公式并执行 KaTeX 校验..."
    });

    if (mode === "research") {
      let metadataJsonPath = null;
      if (input.metadata && typeof input.metadata === "object" && Object.keys(input.metadata).length > 0) {
        metadataJsonPath = join(jobDir, "metadata-input.json");
        const cleanMeta = {};
        if (input.metadata.title) cleanMeta.title = String(input.metadata.title).trim();
        if (Array.isArray(input.metadata.authors) && input.metadata.authors.length) {
          cleanMeta.authors = input.metadata.authors
            .map((a) => (typeof a === "string" ? a.trim() : String(a?.name || "").trim()))
            .filter((s) => s && !/\bet\s+al\.?\s*$|等\s*$/i.test(s));
        }
        if (input.metadata.date || input.metadata.year) {
          cleanMeta.date = String(input.metadata.date || input.metadata.year).trim();
        }
        if (input.metadata.publication_title || input.metadata.journal || input.metadata.venue) {
          cleanMeta.publication_title = String(
            input.metadata.publication_title || input.metadata.journal || input.metadata.venue
          ).trim();
        }
        if (input.metadata.doi) {
          const d = normalizeDoi(input.metadata.doi);
          if (/^10\.\d{4,9}\/\S+$/.test(d)) cleanMeta.doi = d;
        }
        if (input.metadata.abstract) cleanMeta.abstract = String(input.metadata.abstract);
        if (input.metadata.url) cleanMeta.url = String(input.metadata.url).trim();
        if (input.metadata.zotero_item_uri && /^zotero:\/\/select\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}$/.test(input.metadata.zotero_item_uri)) {
          cleanMeta.zotero_item_uri = input.metadata.zotero_item_uri;
        }
        writeJsonSafe(metadataJsonPath, cleanMeta);
      }

      const buildMainArgs = (withMeta) => {
        const a = [
          "--pdf",
          mainPdf,
          "--raw",
          rawRootForBuild,
          "--out",
          outDir,
          "--file",
          basename(outDir),
          "--state-dir",
          stateMainDir,
          "--reading-order",
          input.readingOrder || "source"
        ];
        if (existsSync(join(rawRootForBuild, "main"))) {
          a.push("--id", "main");
        }
        if (input.autoRepairs === false) {
          a.push("--no-auto-repairs");
        } else {
          a.push("--auto-repairs");
        }
        if (input.keepTableImages === false) {
          a.push("--no-keep-table-images");
        } else {
          a.push("--keep-table-images");
        }
        if (input.agentIndex) {
          a.push("--agent-index");
        }
        if (repairsPath && existsSync(repairsPath)) {
          a.push("--repairs", repairsPath);
        }
        if (withMeta && metadataJsonPath && existsSync(metadataJsonPath)) {
          a.push("--metadata", metadataJsonPath);
        }
        if (siPdf && siOutDir) {
          a.push("--si-doc", basename(siOutDir));
        }
        return a;
      };

      const hasSi = Boolean(siPdf && siOutDir && existsSync(siPdf));
      let siArgs = null;
      if (hasSi) {
        siArgs = [
          "--pdf",
          siPdf,
          "--raw",
          rawRootForBuild,
          "--out",
          siOutDir,
          "--file",
          basename(siOutDir),
          "--state-dir",
          stateSiDir,
          "--reading-order",
          input.readingOrder || "source",
          "--supplement-to",
          basename(outDir)
        ];
        if (existsSync(join(rawRootForBuild, "si"))) {
          siArgs.push("--id", "si");
        }
        if (input.autoRepairs === false) {
          siArgs.push("--no-auto-repairs");
        } else {
          siArgs.push("--auto-repairs");
        }
        if (input.keepTableImages === false) {
          siArgs.push("--no-keep-table-images");
        } else {
          siArgs.push("--keep-table-images");
        }
        if (input.agentIndex) {
          siArgs.push("--agent-index");
        }
        // Build SI first so all #Figure S* / #Table S* anchors exist on disk when main paper runs validate_output.py
        const siRes = await runPython(buildResearchPy, siArgs, 300000, { signal });
        if (siRes.canceled) checkCanceled();
        assertResearchBuildSucceeded(siRes, "补充材料 (SI) Markdown 装配失败", false);
      }

      let mainRes = await runPython(buildResearchPy, buildMainArgs(true), 300000, { signal });
      if (mainRes.canceled) checkCanceled();
      if (
        mainRes.exitCode !== 0 &&
        metadataJsonPath &&
        /not corroborated|differ|mismatch/i.test(String(mainRes.stderr || mainRes.stdout || ""))
      ) {
        // Fallback without uncorroborated external metadata so custom/cropped PDFs still build cleanly
        mainRes = await runPython(buildResearchPy, buildMainArgs(false), 300000, { signal });
        if (mainRes.canceled) checkCanceled();
      }
      assertResearchBuildSucceeded(mainRes, "科研论文 Markdown 装配失败", false);

      if (hasSi && siArgs) {
        // Re-run SI build & validation now that main paper markdown exists on disk, and verify its result
        const siFinalRes = await runPython(buildResearchPy, siArgs, 120000, { signal });
        if (siFinalRes.canceled) checkCanceled();
        assertResearchBuildSucceeded(siFinalRes, "补充材料 (SI) 最终复核与装配失败", false);
      }
    } else if (mode === "slides") {
      const slideArgs = [
        "--raw",
        rawRootForBuild,
        "--out",
        outDir,
        "--mode",
        "slides",
        "--state-dir",
        stateMainDir
      ];
      if (mainPdf && existsSync(mainPdf)) {
        slideArgs.push("--pdf", mainPdf);
      }
      if (pptxFile && existsSync(pptxFile)) {
        slideArgs.push("--source-dir", dirname(pptxFile), "--source-glob", basename(pptxFile));
      }
      if (input.keepTableImages !== false) {
        slideArgs.push("--keep-table-images");
      }
      if (input.agentIndex) {
        slideArgs.push("--agent-index");
      }
      const bRes = await runPython(buildMarkdownPy, slideArgs, 300000, { signal });
      if (bRes.canceled) checkCanceled();
      if (bRes.exitCode !== 0) {
        throw new Error(pythonFailure(bRes, "课件 Markdown 装配失败"));
      }
      await runStandaloneDoc2mdValidators(outDir, jobDir, validateOutputPy, extractFormulasPy, validateMathCjs);
    } else if (mode === "book") {
      const manifestPath = existsSync(join(ocrWorkDir, "manifest.json"))
        ? join(ocrWorkDir, "manifest.json")
        : join(rawRootForBuild, "..", "manifest.json");
      // Overrides and older relative job records use the requesting workspace.
      // New jobs already store the absolute chapter source selected at creation.
      let chaptersPath = [options.chaptersJsonPath, input.chaptersJsonPath, join(jobDir, "chapters-draft.json")]
        .filter(Boolean).map(resolveWorkspacePath).find(existsSync);
      if (!chaptersPath) {
        chaptersPath = join(jobDir, "chapters-auto.json");
        await autoGenerateBookChapters(mainPdf, manifestPath, chaptersPath, signal);
      }
      const bookArgs = [
        "--raw",
        rawRootForBuild,
        "--out",
        outDir,
        "--mode",
        "book",
        "--state-dir",
        stateMainDir,
        "--keep-table-images"
      ];
      if (existsSync(manifestPath) && existsSync(chaptersPath)) {
        bookArgs.push("--manifest", manifestPath, "--chapters", chaptersPath);
      }
      if (mainPdf && existsSync(mainPdf)) {
        bookArgs.push("--pdf", mainPdf);
      }
      if (repairsPath && existsSync(repairsPath)) {
        bookArgs.push("--repairs", repairsPath);
      } else if (input.autoRepairs !== false) {
        bookArgs.push("--auto-repairs");
      }
      if (input.agentIndex) {
        bookArgs.push("--agent-index");
      }
      const bRes = await runPython(buildMarkdownPy, bookArgs, 300000, { signal });
      if (bRes.canceled) checkCanceled();
      if (bRes.exitCode !== 0) {
        throw new Error(pythonFailure(bRes, "教材 Markdown 装配失败"));
      }
      await runStandaloneDoc2mdValidators(outDir, jobDir, validateOutputPy, extractFormulasPy, validateMathCjs);
    }

    const stats = collectDoc2mdOutputStats(outDir, siOutDir, stateMainDir, jobDir, stateSiDir);
    const completedJob = saveDoc2mdJob(jobId, {
      ...loadDoc2mdJob(jobId),
      status: "completed",
      phase: "completed",
      phaseLabel: `解析完成：产出 ${stats.markdownCount} 份 Markdown · 提取图片 ${stats.totalImageCount} 张 · 公式 ${stats.formulaCount} 处`,
      completedAt: new Date().toISOString(),
      error: null,
      stats
    });

    // Sync back to paper evidenceMap & basket if linked to a paper
    const linkedKey =
      input.paperKey ||
      (input.metadata?.doi ? `doi:${normalizeDoi(input.metadata.doi)}` : null);
    if (linkedKey) {
      const links = {
        doc2md_out_dir: outDir, doc2md_md_path: stats.primaryMarkdownPath || null,
        doc2md_si_out_dir: siOutDir || null, doc2md_job_id: jobId
      };
      updateStateTransaction((state) => {
        const prev = state.evidenceMap[linkedKey] || {};
        state.evidenceMap[linkedKey] = {
          ...prev, ...links,
          stage: prev.stage === "read" ? "read" : "identity_checked",
          updatedAt: new Date().toISOString()
        };
        state.basket = state.basket.map((paper) =>
          (paper.paper_key || computePaperKey(paper)) === linkedKey ? { ...paper, ...links } : paper
        );
      });
    }

    return completedJob;
  } catch (err) {
    const isCanceled = Boolean(err?.canceled || signal?.aborted || existsSync(cancelPath));
    try { rmSync(cancelPath, { force: true }); } catch {}
    const msg = isCanceled
      ? "已手动停止解析。"
      : redactSecrets(err instanceof Error ? err.message : String(err));
    const cur = readJsonSafe(join(jobDir, "job-meta.json"), job) || job;
    const liveProg = readDoc2mdLiveProgress(jobDir, cur.progress || {});
    const failedJob = saveDoc2mdJob(jobId, {
      ...cur,
      status: "failed",
      phase: isCanceled ? "canceled" : "failed",
      phaseLabel: isCanceled
        ? "已手动停止解析（已保留断点，可继续原批次）"
        : `解析中断：${msg}`,
      progress: isCanceled ? { ...liveProg, canResume: true } : liveProg,
      error: msg
    });
    throw Object.assign(new Error(msg), { jobId, job: failedJob, canceled: isCanceled });
  }
}


async function launchDoc2mdJob(jobId, { background, ...options }) {
  const lease = acquireJobLease(jobId);
  const controller = new AbortController();
  activeDoc2mdJobs.add(jobId);
  doc2mdAbortControllers.set(jobId, controller);
  const completion = executeDoc2mdJob(jobId, { ...options, signal: controller.signal }).finally(() => {
    activeDoc2mdJobs.delete(jobId);
    if (doc2mdAbortControllers.get(jobId) === controller) {
      doc2mdAbortControllers.delete(jobId);
    }
    lease.release();
  });
  if (!background) return completion;

  // Surface immediate preflight errors. Once the grace period expires, the
  // worker records its eventual result in job-meta.json for status polling.
  let timer;
  try {
    await Promise.race([completion, new Promise(resolve => { timer = setTimeout(resolve, 1200); })]);
  } finally {
    clearTimeout(timer);
    completion.catch(() => {});
  }
  return loadDoc2mdJob(jobId);
}

export { launchDoc2mdJob };
