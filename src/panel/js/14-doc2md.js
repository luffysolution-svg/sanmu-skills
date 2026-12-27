      // =========================================================================
      // 4b. Document Parsing (sanmu-doc2md) Workbench & Helpers
      // =========================================================================
      function getChosenDoc2mdSaveDir() {
        const val = document.getElementById("doc2mdSaveDirInput")?.value?.trim();
        return val || state.panelData?.settings?.doc2mdSubdir || DEFAULT_SETTINGS.doc2mdSubdir;
      }

      function computeClientFolderPreview(meta, fallbackPath = "") {
        const rawStem = String(fallbackPath || "")
          .replace(/^.*[/\\]/, "")
          .replace(/\.[^.]+$/, "")
          .trim() || "文档名称";
        const mode = document.getElementById("doc2mdModeSelect")?.value || "research";
        const customName = document.getElementById("doc2mdFolderNameInput")?.value?.trim();
        if (customName) return customName;
        if (mode === "slides") return `${ (meta?.title || rawStem).slice(0, 80) }-课件笔记`;
        if (mode === "book") return `${ (meta?.title || rawStem).slice(0, 80) }-知识库`;
        if (meta && (meta.title || (Array.isArray(meta.authors) && meta.authors.length))) {
          let creator = "";
          if (Array.isArray(meta.authors) && meta.authors.length > 0) {
            const first = String(meta.authors[0]?.name || meta.authors[0] || "").trim();
            if (first) {
              const last = /[\u4e00-\u9fff]/.test(first)
                ? first
                : first.includes(",")
                  ? first.split(",")[0].trim()
                  : first.split(/\s+/).pop() || first;
              creator = meta.authors.length > 1 ? `${last} 等` : last;
            }
          }
          const yr = meta.year || (String(meta.date || "").match(/\b(19|20)\d{2}\b/)?.[0] || "");
          const titleClean = String(meta.title || rawStem).replace(/:/g, " - ").replace(/[\\/*?"<>|]+/g, "_").slice(0, 68).replace(/[ .\-_]+$/, "");
          return [creator, yr, titleClean].filter(Boolean).join(" - ").slice(0, 84).replace(/[ .\-_]+$/, "");
        }
        return rawStem;
      }

      function updateDoc2mdOutputPreview() {
        const prevEl = document.getElementById("doc2mdOutputPreviewText");
        const folderInput = document.getElementById("doc2mdFolderNameInput");
        if (!prevEl) return;
        const baseDir = getChosenDoc2mdSaveDir();
        const mode = document.getElementById("doc2mdModeSelect").value;
        const engine = document.getElementById("doc2mdEngineSelect").value;
        const mainPath = document.getElementById("doc2mdMainFileInput").value.trim() ||
          (mode === "slides" && document.getElementById("doc2mdPptxFileInput").value.trim()) ||
          (engine === "existing_raw" && document.getElementById("doc2mdRawDirInput").value.trim()) || "";
        const siPath = document.getElementById("doc2mdSiFileInput").value.trim();
        document.getElementById("btnClearDoc2mdSiFile").classList.toggle("hidden", !siPath);
        const autoFolder = computeClientFolderPreview(state.doc2mdBoundMeta, mainPath);
        if (folderInput) {
          folderInput.placeholder = `自动生成：${autoFolder}`;
        }
        const sep = baseDir.includes("\\") ? "\\" : "/";
        const cleanBase = baseDir.replace(/[/\\]+$/, "");
        const mainTarget = `${cleanBase}${sep}${autoFolder}`;
        const siTarget = mode === "research" && siPath ? `<code>${esc(mainTarget)} - SI</code>` : "";
        prevEl.innerHTML = `预计保存到<code>${esc(mainTarget)}</code>${siTarget}`;
        document.getElementById("doc2mdTargetName").textContent = baseDir;
      }

      function renderDoc2mdBoundMetaBar() {
        const bar = document.getElementById("doc2mdBoundMetaBar");
        const txt = document.getElementById("doc2mdBoundMetaText");
        if (!bar || !txt) return;
        const meta = state.doc2mdBoundMeta;
        if (!meta || (!meta.title && !meta.doi)) {
          bar.classList.add("hidden");
          txt.textContent = "";
          return;
        }
        const authStr = Array.isArray(meta.authors) && meta.authors.length
          ? meta.authors.slice(0, 3).map((a) => a?.name || a).join(", ") + (meta.authors.length > 3 ? " 等" : "")
          : "";
        const details = [authStr, meta.year, meta.doi, state.doc2mdBoundZoteroKey && `Zotero ${state.doc2mdBoundZoteroKey}`];
        txt.innerHTML = `<strong>${esc(meta.title || "文献题录")}</strong><span class="parse-meta">${esc(details.filter(Boolean).join("　"))}</span>`;
        bar.classList.remove("hidden");
      }

      function updateDoc2mdFormVisibility() {
        const mode = document.getElementById("doc2mdModeSelect")?.value || "research";
        const engine = document.getElementById("doc2mdEngineSelect")?.value || "mineru";
        const mineruConfigured = Boolean(state.panelData?.configStatus?.mineru_api_token?.configured);

        document.getElementById("doc2mdSiFileField")?.classList.toggle("hidden", mode !== "research");
        document.getElementById("doc2mdPptxFileField")?.classList.toggle("hidden", mode !== "slides");
        document.getElementById("doc2mdRawDirField")?.classList.toggle("hidden", engine !== "existing_raw");
        document.getElementById("doc2mdBookExtraRow")?.classList.toggle("hidden", mode !== "book");
        document.getElementById("lblDoc2mdBookSplitOnly")?.classList.toggle("hidden", mode !== "book" || engine !== "mineru");
        document.getElementById("doc2mdMineruHint")?.classList.toggle("hidden", engine !== "mineru" || mineruConfigured);

        const label = { research: "论文正文 PDF", slides: "课件 PDF 或 PPTX", book: "教材或专著 PDF" };
        document.getElementById("doc2mdMainFileLabel").textContent = label[mode] +
          (engine === "existing_raw" ? "（可选）" : "");
        const split = mode === "book" && engine === "mineru" && document.getElementById("chkDoc2mdBookSplitOnly").checked;
        document.getElementById("doc2mdOutputKind").textContent = split ? "仅切片与 OCR" :
          engine === "mineru" ? "上传至 MinerU 云端" : engine === "existing_raw" ? "复用已有识别结果" : "仅在本机处理";
        document.getElementById("btnExecDoc2md").textContent = split ? "开始切片" : "转为 Markdown";
        updateDoc2mdOutputPreview();
      }

      function switchDoc2mdSourceMode(srcMode) {
        state.doc2mdSourceMode = srcMode;
        document.getElementById("doc2mdForm").classList.toggle("hidden", srcMode !== "local");
        document.querySelectorAll("#doc2mdSourceBar .doc2md-src-chip").forEach((c) => {
          c.classList.toggle("active", c.dataset.src === srcMode);
          c.setAttribute("aria-pressed", String(c.dataset.src === srcMode));
        });
        document.getElementById("doc2mdZoteroBrowserWrap")?.classList.toggle("hidden", srcMode !== "zotero");
        document.getElementById("doc2mdLocalPapersWrap")?.classList.toggle("hidden", srcMode !== "papers");
        if (srcMode === "papers") {
          renderDoc2mdLocalPapersPicker();
        }
      }

      function showPickedDocument() {
        switchDoc2mdSourceMode("local");
        document.getElementById("doc2mdSiFileField").open = !!document.getElementById("doc2mdSiFileInput").value;
        renderDoc2mdBoundMetaBar();
        updateDoc2mdFormVisibility();
        document.getElementById("doc2mdMainFileInput").focus();
      }

      function prefillDoc2mdFromPaper(paper) {
        if (!paper) return;
        closeDetailView();
        switchTab("doc2md");
        const modeSel = document.getElementById("doc2mdModeSelect");
        if (modeSel) modeSel.value = "research";

        const mainInput = document.getElementById("doc2mdMainFileInput");
        const siInput = document.getElementById("doc2mdSiFileInput");
        const pptxInput = document.getElementById("doc2mdPptxFileInput");
        if (mainInput) {
          mainInput.value = paper.local_pdf_path || "";
        }
        if (pptxInput) {
          pptxInput.value = "";
        }
        const supplPdfs = (Array.isArray(paper.epmc_suppl_files) ? paper.epmc_suppl_files : []).filter((f) =>
          String(f || "").toLowerCase().endsWith(".pdf")
        );
        if (siInput) {
          siInput.value = supplPdfs[0] || "";
        }

        const doi = paper.identifiers?.doi?.[0] || "";
        const zKey = paper.zotero_match?.itemKey || "";
        state.doc2mdBoundPaperKey = paper.paper_key || null;
        state.doc2mdBoundZoteroKey = zKey || null;
        state.doc2mdBoundMeta = {
          title: paper.title || "",
          authors: (paper.authors || []).map((a) => a?.name || a).filter(Boolean),
          year: paper.year || null,
          date: paper.publication_date || (paper.year ? String(paper.year) : ""),
          publication_title: safeJournalStr(paper),
          doi,
          abstract: paper.abstract || "",
          url: paper.url || (doi ? `https://doi.org/${doi}` : ""),
          ...(zKey ? { zotero_item_uri: `zotero://select/library/items/${zKey}` } : {})
        };
        showPickedDocument();
        if (!paper.local_pdf_path) showBanner("已关联题录，请选择论文正文 PDF。", "info");
      }

      function prefillDoc2mdFromZoteroItem(zItem) {
        if (!zItem) return;
        const modeSel = document.getElementById("doc2mdModeSelect");
        if (modeSel) modeSel.value = "research";
        const mainInput = document.getElementById("doc2mdMainFileInput");
        const siInput = document.getElementById("doc2mdSiFileInput");
        const onlySi = !zItem.mainPdfPath && zItem.siPdfPath;
        if (mainInput) mainInput.value = zItem.mainPdfPath || zItem.siPdfPath || "";
        if (siInput) siInput.value = onlySi ? "" : zItem.siPdfPath || "";
        state.doc2mdBoundZoteroKey = zItem.itemKey || null;
        state.doc2mdBoundPaperKey = zItem.doi ? `doi:${String(zItem.doi).toLowerCase()}` : null;
        state.doc2mdBoundMeta = zItem.metadata || {
          title: zItem.title || "",
          authors: zItem.authors || [],
          year: zItem.year || null,
          date: zItem.date || "",
          publication_title: zItem.journal || "",
          doi: zItem.doi || "",
          zotero_item_uri: zItem.selectUri || ""
        };
        document.getElementById("doc2mdPptxFileInput").value = "";
        showPickedDocument();
        if (onlySi) showBanner("该条目只有补充材料，已将其作为正文。", "info");
      }

      function renderDoc2mdChoices(mount, items, source) {
        const zotero = source === "zotero";
        if (!items.length) {
          mount.innerHTML = `<p class="parse-meta">${zotero
            ? "没有找到本地 PDF。请确认 Zotero 正在运行，并已下载附件。"
            : "结果和收藏中还没有下载的 PDF。可从本地文件选择。"}</p>`;
          return;
        }
        mount.innerHTML = items.map((item, idx) => {
          const main = zotero ? item.mainPdfPath : item.local_pdf_path;
          const si = zotero ? item.siPdfPath : hasSupplementPdf(item);
          const meta = [
            item.firstAuthor || item.authors?.[0]?.name, item.year, safeJournalStr(item), main ? "正文 PDF" : "",
            si ? "补充材料 SI" : "", item.doc2md_out_dir ? "已解析" : ""
          ].filter(Boolean);
          return `<button type="button" class="parse-choice ${zotero ? "doc2md-pick-zotero-btn" : "doc2md-pick-local-paper-btn"}"
              data-idx="${idx}" data-paper-key="${esc(item.paper_key || "")}">
            <strong>${esc(item.title || "未命名文献")}</strong>
            <span class="parse-meta">${esc(meta.join("　"))}</span>
            <span>选择</span>
          </button>`;
        }).join("");
        mount.querySelectorAll(".parse-choice").forEach(btn => {
          const pick = zotero ? prefillDoc2mdFromZoteroItem : prefillDoc2mdFromPaper;
          btn.addEventListener("click", () => pick(items[Number(btn.dataset.idx)]));
        });
      }

      function hasSupplementPdf(paper) {
        return Array.isArray(paper.epmc_suppl_files) && paper.epmc_suppl_files.some(f => /\.pdf$/i.test(f));
      }

      function renderDoc2mdLocalPapersPicker() {
        const data = state.panelData;
        const available = new Map();
        for (const paper of [...(data?.activeRun?.papers || []), ...(data?.basket || [])]) {
          if (!paper?.paper_key || available.has(paper.paper_key)) continue;
          if (paper.local_pdf_path || hasSupplementPdf(paper)) available.set(paper.paper_key, paper);
        }
        renderDoc2mdChoices(document.getElementById("doc2mdLocalPapersMount"), [...available.values()], "papers");
      }

      function renderDoc2mdZoteroItemsList(items) {
        renderDoc2mdChoices(document.getElementById("doc2mdZoteroItemsMount"), Array.isArray(items) ? items : [], "zotero");
      }

      function scheduleDoc2mdPolling(jobs, retry = false) {
        clearTimeout(state.doc2mdPollTimer);
        state.doc2mdPollTimer = null;
        if (disposed) return;
        document.getElementById("doc2mdPollStatus").textContent = retry
          ? "暂时无法刷新进度，稍后将自动重试。也可点击“刷新进度”。" : "";
        if (!jobs.some(j => j.status === "running")) return;

        const timer = setTimeout(async () => {
          if (disposed || state.doc2mdPollTimer !== timer) return;
          if (state.busy) return scheduleDoc2mdPolling(jobs, retry);
          const res = await sendRpcRequest("tools/call", {
            name: "manage_doc2md",
            arguments: { action: "status" }
          }, 15000).catch(() => null);
          // A newer snapshot may have superseded this request while the host was responding.
          if (disposed || state.doc2mdPollTimer !== timer) return;
          if (state.busy) return scheduleDoc2mdPolling(jobs, retry);
          const sc = res?.structuredContent;
          if (res?.isError || sc?.error || !isPanelState(sc) || !Array.isArray(sc.doc2mdJobs)) {
            return scheduleDoc2mdPolling(jobs, true);
          }
          const nextJobs = sc.doc2mdJobs.map(PaperModel.jobSummary);
          if (!nextJobs.some(j => j.status === "running")) return updatePanelData(sc, true);
          if (state.panelData) {
            state.panelData.doc2mdJobs = nextJobs;
            if (sc.evidenceMap) state.panelData.evidenceMap = sc.evidenceMap;
          }
          renderDoc2mdJobsList(nextJobs);
          scheduleDoc2mdPolling(nextJobs);
        }, retry ? 5000 : 2500);
        state.doc2mdPollTimer = timer;
      }

      function renderDoc2mdJobsList(jobs) {
        const container = document.getElementById("doc2mdJobsListContainer");
        setTabCount("tabCountDoc2md", jobs?.length || 0);
        if (!container) return;

        document.getElementById("jobHistory").classList.toggle("no-jobs", !jobs?.some(job => job.status !== "running"));
        if (!Array.isArray(jobs) || jobs.length === 0) {
          state.renderSignatures.doc2mdJobsList = "[]";
          container.innerHTML = '<p class="parse-meta">还没有解析记录</p>';
          return;
        }
        let nextJobsSig = null;
        try { nextJobsSig = JSON.stringify(jobs); } catch {}
        if (nextJobsSig && state.renderSignatures.doc2mdJobsList === nextJobsSig && container.children.length > 0) {
          return;
        }
        state.renderSignatures.doc2mdJobsList = nextJobsSig;

        const expanded = new Set([...container.querySelectorAll("details")].filter(el => el.open).map(el => el.dataset.jobId));
        const focused = document.activeElement;
        const focusRow = focused?.closest?.(".parse-record");
        const focusIndex = [...(focusRow?.querySelectorAll("summary, button") || [])].indexOf(focused);
        const modeMap = { research: "科研论文", slides: "课程课件", book: "教材或专著", textbook: "教材或专著" };
        const engineMap = { mineru: "MinerU 云端 OCR", local_fast: "本地提取", existing_raw: "已有 OCR" };
        const labels = { running: "解析中", completed: "已完成", ocr_completed: "待装配", failed: "失败" };
        container.innerHTML = jobs.map(j => {
          const st = j.stats || {};
          const done = j.status === "completed";
          const running = j.status === "running";
          const draft = j.status === "ocr_completed";
          const failed = j.status === "failed";
          const resume = failed && (j.ocrEngine === "mineru" || j.progress?.canResume);
          const total = Number(j.progress?.totalPages);
          const rawExtracted = j.progress?.extractedPages;
          const extracted = Number(rawExtracted);
          const measured = running && total > 0 && Number.isFinite(total) && Number.isFinite(extracted);
          const count = measured ? Math.max(0, Math.min(total, extracted)) : 0;
          const phase = String(j.error || j.phaseLabel || j.progress?.label || "").replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "");
          const pages = `${count}/${total} 页`;
          const stage = !measured ? phase : /\d+\s*\/\s*\d+\s*页/.test(phase)
            ? phase.replace(/\d+\s*\/\s*\d+\s*页/, pages) : [phase, pages].filter(Boolean).join(" · ");
          const time = String(j.completedAt || j.updatedAt || j.createdAt || "").slice(0, 16).replace("T", " ");
          const info = [modeMap[j.mode] || j.mode, engineMap[j.ocrEngine] || j.ocrEngine, time].filter(Boolean);
          const displayTitle = j.title;
          const warnings = Array.isArray(st.warnings) ? st.warnings : [];
          const review = [
            st.mathPassed === false && `公式校验异常 ${st.mathErrors || 1} 处`,
            st.outputValidationPassed === false && "结构或双链校验未通过",
            warnings.length && `${warnings.length} 项待复核`
          ].filter(Boolean);
          const id = esc(j.jobId);
          const rebuild = `<button type="button" class="btn doc2md-rebuild-btn exec-btn" data-job-id="${id}">重新装配并校验</button>`;
          return `
            <article class="parse-record" data-job-id="${id}">
              <header>
                <h4>${esc(displayTitle)}</h4>
                <span class="${running ? "running" : failed ? "failed" : ""}">${esc(labels[j.status] || "已中断")}</span>
              </header>
              <div class="parse-meta">${esc(info.join(" · "))}</div>
              ${!done && stage ? `<div class="parse-meta">${esc(stage)}</div>` : ""}
              ${measured ? `<progress aria-label="已提取 ${count} / ${total} 页" max="${total}" value="${count}"></progress>` : ""}
              ${review.length ? `<div class="parse-meta review">${esc(review.join("，"))}</div>` : ""}
              <div class="parse-job-actions task-items">
                ${running ? `<button type="button" class="btn danger doc2md-cancel-btn" data-job-id="${id}">停止解析</button>` : ""}
                ${done && st.primaryMarkdownPath ? inlinePreview(j.jobId) : ""}
                ${done && st.primaryMarkdownPath ? `<button type="button" class="btn doc2md-view-md-btn" data-path="${esc(st.primaryMarkdownPath)}">预览</button>` : ""}
                ${done && (st.primaryMarkdownPath || j.outDir) ? `<button type="button" class="btn doc2md-reveal-dir-btn" data-path="${esc(st.primaryMarkdownPath || j.outDir)}">打开文件位置</button>` : ""}
                ${resume ? `<button type="button" class="btn doc2md-resume-btn exec-btn" data-job-id="${id}">继续原批次</button>` : ""}
                ${draft || (failed && !resume) ? rebuild : ""}
                ${j.previewUrl ? `<button type="button" class="btn doc2md-stop-preview-btn exec-btn" data-job-id="${id}">停止预览</button>` : ""}
              </div>
              <details ${running && !j.outDir && !j.siOutDir && !j.previewUrl ? "hidden" : ""} data-job-id="${id}" ${expanded.has(j.jobId) ? "open" : ""}>
                <summary><svg class="ui-icon" aria-hidden="true"><use href="#ui-chevron-down"/></svg>${running ? "输出位置" : "详情与操作"}</summary>
                ${done ? `<div class="parse-meta">Markdown ${esc(st.markdownCount ?? 1)} 份　图片 ${esc(st.totalImageCount ?? 0)} 张　公式 ${esc(st.formulaCount ?? 0)} 处${st.mathPassed === true ? "，KaTeX 校验通过" : ""}</div>` : ""}
                ${warnings.length ? `<ul>${warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
                ${j.previewUrl ? `<div class="parse-meta">预览地址 ${esc(j.previewUrl)}</div>` : ""}
                ${j.outDir ? `<div class="parse-meta">输出目录 <code>${esc(j.outDir)}</code></div>` : ""}
                ${j.siOutDir ? `<div class="parse-meta">补充材料 <code>${esc(j.siOutDir)}</code></div>` : ""}
                <div class="task-items">
                  ${j.outDir ? `<button type="button" class="btn doc2md-open-dir-btn" data-path="${esc(j.outDir)}">打开目录</button>` : ""}
                  ${j.siOutDir ? `<button type="button" class="btn doc2md-open-dir-btn" data-path="${esc(j.siOutDir)}">打开 SI 目录</button>` : ""}
                  ${done ? `<button type="button" class="btn doc2md-katex-preview-btn exec-btn" data-job-id="${id}" title="KaTeX浏览器渲染预览">浏览器预览</button>` : ""}
                </div>
                <div class="task-items">
                  ${done ? `<button type="button" class="btn doc2md-ai-read-btn" data-job-id="${id}">发送到会话精读</button>` : ""}
                  ${(done && warnings.length) || draft ? `<button type="button" class="btn doc2md-ai-repair-btn" data-job-id="${id}">发送到会话复核</button>` : ""}
                  ${done || resume ? rebuild : ""}
                </div>
                ${!running ? `<div class="task-items"><button type="button" class="btn danger doc2md-del-job-btn exec-btn" data-job-id="${id}">移除记录</button></div>` : ""}
              </details>
            </article>
          `;
        }).join("");
        bindPreviews(container);
        if (focusRow) {
          const row = [...container.querySelectorAll(".parse-record")].find(el => el.dataset.jobId === focusRow.dataset.jobId);
          const action = row?.querySelectorAll("summary, button")[focusIndex];
          const target = action?.textContent === focused.textContent ? action : row?.querySelector("summary");
          target?.focus({ preventScroll: true });
        }

        const jobById = new Map(jobs.map((j) => [j.jobId, j]));
        container.querySelectorAll(".doc2md-open-dir-btn").forEach((btn) => {
          onAction(btn, "click", async () => revealLocalPathInSystem(btn.dataset.path, "local"));
        });
        container.querySelectorAll(".doc2md-reveal-dir-btn").forEach((btn) => {
          onAction(btn, "click", async () => revealLocalPathInSystem(btn.dataset.path, "local"));
        });
        container.querySelectorAll(".doc2md-view-md-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await inspectRunFile("local", btn.dataset.path);
          });
        });
        container.querySelectorAll(".doc2md-katex-preview-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const res = await callTool(
              "manage_doc2md",
              { action: "preview", jobId: btn.dataset.jobId, openInBrowser: true },
              "正在启动本地 KaTeX 渲染预览服务...",
              btn
            );
            if (res?.previewServer?.url) {
              showBanner(`KaTeX 渲染预览已启动：${res.previewServer.url}`, "success");
            }
          });
        });
        container.querySelectorAll(".doc2md-stop-preview-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await callTool("manage_doc2md", { action: "stop_preview", jobId: btn.dataset.jobId }, "正在停止预览服务...", btn);
            showBanner("已停止本地 KaTeX 预览服务", "info");
          });
        });
        container.querySelectorAll(".doc2md-resume-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await callTool(
              "manage_doc2md",
              { action: "resume", jobId: btn.dataset.jobId, async: true },
              "正在断点续传 MinerU OCR 批次（不新建批次）...",
              btn
            );
            showBanner("已启动断点续传任务！", "info");
          });
        });
        container.querySelectorAll(".doc2md-rebuild-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await callTool(
              "manage_doc2md",
              { action: "rebuild", jobId: btn.dataset.jobId, async: true },
              "正在重新装配 Markdown 并运行 KaTeX 校验...",
              btn
            );
            showBanner("已启动重新装配与校验！", "success");
          });
        });
        container.querySelectorAll(".doc2md-cancel-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const job = jobById.get(btn.dataset.jobId);
            if (!job || !await confirmAction("停止当前解析任务？", `将中止“${job.title || job.jobId}”的后台解析进程并保留已有断点，稍后可点击「继续原批次」恢复。`, "停止解析")) return;
            await callTool("manage_doc2md", { action: "cancel", jobId: btn.dataset.jobId }, "正在停止解析任务...", btn);
            showBanner("已请求停止解析任务（已保留断点）", "info");
          });
        });
        container.querySelectorAll(".doc2md-del-job-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const job = jobById.get(btn.dataset.jobId);
            if (!job || !await confirmAction("移除解析记录？", `将移除“${job.title || job.jobId}”的任务记录，保留已生成的知识库文件。`, "移除")) return;
            await callTool("manage_doc2md", { action: "delete", jobId: btn.dataset.jobId }, "正在移除任务记录...", btn);
            showBanner("已移除该条解析任务记录（已生成的知识库文件保持不变）", "info");
          });
        });
        container.querySelectorAll(".doc2md-ai-read-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const j = jobById.get(btn.dataset.jobId);
            if (!j) return;
            const prompt = [
              `请调用 \`/sanmu-paper-reader\` 技能，对以下刚刚由 \`sanmu-doc2md\` 解析完成的 Markdown 知识库执行深度图文精读：`,
              `- **文档标题**：${j.title}`,
              `- **主文 Markdown 知识库目录**：\`${j.outDir}\``,
              ...(j.stats?.primaryMarkdownPath ? [`- **主文 Markdown 文件**：\`${j.stats.primaryMarkdownPath}\``] : []),
              ...(j.siOutDir ? [`- **补充材料 (SI) 知识库目录**：\`${j.siOutDir}\``] : []),
              ...(j.input?.pdfPath ? [`- **源 PDF 路径**：\`${j.input.pdfPath}\``] : []),
              `请直接基于已解析的 Markdown 与 \`images/\` 高清原图生成结构化图文对照精读笔记。`
            ].join("\n");
            await sendToChat(prompt);
          });
        });
        container.querySelectorAll(".doc2md-ai-repair-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const j = jobById.get(btn.dataset.jobId);
            if (!j) return;
            const prompt = [
              `请调用 \`/sanmu-doc2md\` 技能，协助核对并精修以下文档解析产物：`,
              `- **任务 ID**：\`${j.jobId}\` (${j.mode} 模式)`,
              `- **输出目录**：\`${j.outDir}\``,
              ...(j.input?.pdfPath ? [`- **源 PDF 路径**：\`${j.input.pdfPath}\``] : []),
              ...(j.chaptersDraftPath ? [`- **待核对章节草稿 chapters.json**：\`${j.chaptersDraftPath}\``] : []),
              ...(j.stats?.warnings?.length ? [`- **待复核告警列表**：\n${j.stats.warnings.map((w) => `  - ${w}`).join("\n")}`] : []),
              `请对照源 PDF 原页核实这些告警或章节边界，按需编写 repairs.json / chapters.json 并完成终验。`
            ].join("\n");
            await sendToChat(prompt);
          });
        });
      }

      function renderDoc2mdTab(data) {
        const jobs = data?.doc2mdJobs || [];
        renderDoc2mdJobsList(jobs);
        scheduleDoc2mdPolling(jobs);

        // Sync Zotero collection dropdown inside doc2md Zotero browser
        const zColSel = document.getElementById("doc2mdZoteroColSelect");
        const cols = data?.settings?.zoteroCollections || [];
        if (zColSel) {
          const prev = zColSel.value;
          zColSel.innerHTML =
            `<option value="">全部分类</option>` +
            cols.map((c) => `<option value="${esc(c.key)}">${esc(c.fullName || c.name)}</option>`).join("");
          if (prev && cols.some((c) => c.key === prev)) zColSel.value = prev;
        }
        if (state.doc2mdSourceMode === "papers") {
          renderDoc2mdLocalPapersPicker();
        }
        updateDoc2mdFormVisibility();
      }
