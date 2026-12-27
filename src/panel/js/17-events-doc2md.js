      // =========================================================================
      // 6. Document Parsing (sanmu-doc2md) Form & Picker Event Listeners
      // =========================================================================
      document.querySelectorAll("#doc2mdSourceBar .doc2md-src-chip").forEach((chip) => {
        chip.addEventListener("click", () => switchDoc2mdSourceMode(chip.dataset.src));
      });
      document.getElementById("doc2mdModeSelect")?.addEventListener("change", () => {
        const m = document.getElementById("doc2mdModeSelect").value;
        const langSel = document.getElementById("doc2mdLangSelect");
        if (langSel) langSel.value = m === "research" ? "en" : "ch";
        updateDoc2mdFormVisibility();
      });
      document.getElementById("doc2mdEngineSelect").addEventListener("change", updateDoc2mdFormVisibility);
      document.getElementById("chkDoc2mdBookSplitOnly").addEventListener("change", updateDoc2mdFormVisibility);
      for (const id of ["doc2mdMainFileInput", "doc2mdSiFileInput", "doc2mdPptxFileInput", "doc2mdRawDirInput", "doc2mdSaveDirInput", "doc2mdFolderNameInput"]) {
        document.getElementById(id)?.addEventListener("input", updateDoc2mdOutputPreview);
      }
      document.querySelectorAll(".doc2md-quick-dir-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const inp = document.getElementById("doc2mdSaveDirInput");
          if (inp && chip.dataset.dir) {
            inp.value = chip.dataset.dir === "__default__"
              ? (state.panelData?.settings?.doc2mdSubdir || DEFAULT_SETTINGS.doc2mdSubdir)
              : chip.dataset.dir;
            updateDoc2mdOutputPreview();
          }
        });
      });
      document.getElementById("btnClearDoc2mdMeta")?.addEventListener("click", () => {
        state.doc2mdBoundMeta = null;
        state.doc2mdBoundPaperKey = null;
        state.doc2mdBoundZoteroKey = null;
        renderDoc2mdBoundMetaBar();
        updateDoc2mdOutputPreview();
      });
      document.getElementById("doc2mdSiFileInput").addEventListener("input", ({ currentTarget }) => {
        if (!currentTarget.value.trim()) document.getElementById("chkDoc2mdAutoSi").checked = false;
      });
      document.getElementById("btnClearDoc2mdSiFile").addEventListener("click", () => {
        const siInput = document.getElementById("doc2mdSiFileInput");
        if (siInput) siInput.value = "";
        document.getElementById("chkDoc2mdAutoSi").checked = false;
        updateDoc2mdOutputPreview();
        siInput?.focus();
      });
      document.getElementById("btnJumpConfigFromDoc2md")?.addEventListener("click", () => {
        setConfigOpen(true, "cfg" + mineru.id, document.getElementById("btnJumpConfigFromDoc2md"));
      });
      document.getElementById("btnSwitchLocalFastEngine")?.addEventListener("click", () => {
        const engSel = document.getElementById("doc2mdEngineSelect");
        if (engSel) engSel.value = "local_fast";
        updateDoc2mdFormVisibility();
      });

      onAction(document.getElementById("btnPickDoc2mdMainFile"), "click", async (e) => {
        const mode = document.getElementById("doc2mdModeSelect")?.value || "research";
        const filter = mode === "slides" ? "pdf_pptx" : "pdf";
        const res = await callTool(
          "pick_system_path",
          { mode: "file", filter, title: "选择待解析的主文档 (PDF / PPTX)" },
          "正在打开系统文件选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdMainFileInput").value = res.path;
          if (res.inspected?.ext === ".pptx") {
            document.getElementById("doc2mdModeSelect").value = "slides";
            document.getElementById("doc2mdPptxFileInput").value = res.path;
            if (res.siblingPdfPath) {
              document.getElementById("doc2mdMainFileInput").value = res.siblingPdfPath;
              showBanner(`已选入课件 PPTX，并自动配对同目录 PDF：${res.siblingPdfPath}`, "success");
            } else {
              showBanner(`已选入课件 PPTX：${res.path}`, "success");
            }
          } else {
            if (mode === "research" && res.siblingSiPdfPath && document.getElementById("chkDoc2mdAutoSi").checked && !document.getElementById("doc2mdSiFileInput").value) {
              document.getElementById("doc2mdSiFileInput").value = res.siblingSiPdfPath;
              showBanner(`已选择主文 PDF，并自动检测到同目录补充材料 SI：${res.siblingSiPdfPath}`, "success");
            } else if (mode === "slides" && res.siblingPptxPath && !document.getElementById("doc2mdPptxFileInput").value) {
              document.getElementById("doc2mdPptxFileInput").value = res.siblingPptxPath;
              showBanner(`已选择课件 PDF，并自动配对同目录源 PPTX：${res.siblingPptxPath}`, "success");
            } else {
              showBanner(`已选择文件：${res.path}`, "success");
            }
          }
          if (document.getElementById("doc2mdSiFileInput").value) document.getElementById("doc2mdSiFileField").open = true;
          if (document.getElementById("doc2mdPptxFileInput").value) document.getElementById("doc2mdPptxFileField").open = true;
          updateDoc2mdFormVisibility();
        }
      });

      onAction(document.getElementById("btnPickDoc2mdSiFile"), "click", async (e) => {
        const res = await callTool(
          "pick_system_path",
          { mode: "file", filter: "pdf", title: "选择补充材料 (SI) PDF 文件" },
          "正在打开系统文件选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdSiFileInput").value = res.path;
          updateDoc2mdOutputPreview();
          showBanner(`已选择补充材料 SI PDF：${res.path}`, "success");
        }
      });

      onAction(document.getElementById("btnPickDoc2mdPptxFile"), "click", async (e) => {
        const res = await callTool(
          "pick_system_path",
          { mode: "file", filter: "pptx", title: "选择课件源 PPTX 文件" },
          "正在打开系统文件选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdPptxFileInput").value = res.path;
          updateDoc2mdOutputPreview();
          showBanner(`已选择课件源 PPTX：${res.path}`, "success");
        }
      });

      onAction(document.getElementById("btnPickDoc2mdRawDir"), "click", async (e) => {
        const res = await callTool(
          "pick_system_path",
          { mode: "folder", title: "选择已有的 MinerU OCR raw 目录" },
          "正在打开系统文件夹选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdRawDirInput").value = res.path;
          updateDoc2mdOutputPreview();
          showBanner(`已选择 OCR 目录：${res.path}`, "success");
        }
      });

      onAction(document.getElementById("btnPickDoc2mdChaptersJson"), "click", async (e) => {
        const res = await callTool(
          "pick_system_path",
          { mode: "file", filter: "json", title: "选择教材章节定义 chapters.json 文件" },
          "正在打开系统文件选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdChaptersJsonInput").value = res.path;
          showBanner(`已选择章节定义文件：${res.path}`, "success");
        }
      });

      onAction(document.getElementById("btnPickDoc2mdSaveDir"), "click", async (e) => {
        const curDir = getChosenDoc2mdSaveDir();
        const res = await callTool(
          "pick_system_path",
          { mode: "folder", title: "选择 Markdown 知识库存放父目录", initialDir: curDir },
          "正在打开系统文件夹选择窗口...",
          e.currentTarget
        );
        if (res && !res.canceled && res.path) {
          document.getElementById("doc2mdSaveDirInput").value = res.path;
          updateDoc2mdOutputPreview();
          showBanner(`已设置存放父目录：${res.path}`, "success");
        }
      });

      onAction(document.getElementById("btnOpenDoc2mdSaveDir"), "click", async () => {
        const dirVal = getChosenDoc2mdSaveDir();
        await callTool("read_run_file", {
          runId: "__custom_dir__",
          relativePath: dirVal,
          openInSystem: true
        });
      });

      const btnLoadZoteroPdfs = document.getElementById("btnLoadZoteroPdfs");
      onAction(btnLoadZoteroPdfs, "click", async () => {
        const collectionKey = document.getElementById("doc2mdZoteroColSelect")?.value || "";
        const query = document.getElementById("doc2mdZoteroQueryInput")?.value?.trim() || "";
        const res = await callTool(
          "list_zotero_pdf_items",
          { collectionKey: collectionKey || undefined, query: query || undefined, limit: 25, onlyWithPdf: true },
          "正在从本机 Zotero 读取含本地 PDF 附件的文献...",
          btnLoadZoteroPdfs
        );
        if (res?.zoteroPdfList) {
          renderDoc2mdZoteroItemsList(res.zoteroPdfList.items || []);
        }
      });
      bindEnterKey(document.getElementById("doc2mdZoteroQueryInput"), btnLoadZoteroPdfs);

      onAction(document.getElementById("btnPickDoc2mdBatchFiles"), "click", async (e) => {
        const pick = await callTool(
          "pick_system_path",
          { mode: "files", filter: "pdf", title: "多选待批量解析的论文 PDF 文件" },
          "正在打开多文件选择窗口...",
          e.currentTarget
        );
        const paths = Array.isArray(pick?.paths) && pick.paths.length ? pick.paths : pick?.path ? [pick.path] : [];
        if (!paths.length || pick?.canceled) return;
        const ocrEngine = document.getElementById("doc2mdEngineSelect")?.value || "mineru";
        const effectiveEngine = ocrEngine === "existing_raw" ? "local_fast" : ocrEngine;
        const saveDir = getChosenDoc2mdSaveDir();
        const language = document.getElementById("doc2mdLangSelect")?.value || "en";
        let queued = 0;
        for (let i = 0; i < paths.length; i++) {
          await callTool(
            "run_doc2md",
            {
              mode: "research",
              ocrEngine: effectiveEngine,
              pdfPath: paths[i],
              autoDetectSi: document.getElementById("chkDoc2mdAutoSi")?.checked !== false,
              language,
              autoRepairs: Boolean(document.getElementById("chkDoc2mdAutoRepairs")?.checked),
              keepTableImages: Boolean(document.getElementById("chkDoc2mdKeepTableImgs")?.checked),
              agentIndex: Boolean(document.getElementById("chkDoc2mdAgentIndex")?.checked),
              saveDir,
              async: true
            },
            `正在批量提交文档解析 (${i + 1}/${paths.length})...`,
            e.currentTarget
          );
          queued++;
        }
        showBanner(`已批量提交 ${queued} 份 PDF 加入解析队列。`, "success");
      });

      onAction(document.getElementById("btnDoc2mdDoctor"), "click", async (e) => {
        const res = await callTool("manage_doc2md", { action: "doctor" }, "正在检查文档解析环境...", e.currentTarget);
        if (res?.doc2mdDoctor) {
          const checks = Array.isArray(res.doc2mdDoctor.checks) ? res.doc2mdDoctor.checks : [];
          const rows = checks.map((c) => [c.name || "检查项", c.status === "ok" || c.status === "pass", c.detail || c.status || ""]);
          const needsSetup = rows.some(([, ok]) => !ok);
          openDetailView(
            "解析环境自检",
            "文档解析依赖与 KaTeX / MinerU 状态自检",
            `<div class="section-box">${renderDoctorChecklistHtml(rows, res.doc2mdDoctor, needsSetup)}</div>`,
            (container) => {
              onAction(container.querySelector("#btnSetupDocRuntime"), "click", async (ev) => {
                const setupRes = await callTool("doctor_status", { runSetup: true }, "正在自动准备本地文档解析运行环境...", ev.currentTarget);
                const sr = setupRes?.doctorReport?.setupResult;
                showBanner(sr?.detail || "环境准备完成", sr?.ok ? "success" : "warn");
              });
            }
          );
        }
      });

      onAction(document.getElementById("btnRefreshDoc2mdJobs"), "click", async (e) => {
        await callTool("manage_doc2md", { action: "status" }, "正在刷新解析任务状态...", e.currentTarget);
      });

      onAction(document.getElementById("btnClearDoc2mdJobs"), "click", async ({ currentTarget }) => {
        if (!state.panelData?.doc2mdJobs?.length) return showBanner("当前没有解析记录可清理。", "info");
        if (!await confirmAction("清空解析历史？", "将移除所有未在运行的任务记录，包括失败的任务。已生成的知识库文件会保留。", "清空历史")) return;
        await callTool("manage_doc2md", { action: "clear_all" }, "正在清空历史解析记录…", currentTarget);
        showBanner("已清空历史解析记录（已生成的知识库 Markdown 文件保持不变）", "success");
      });

      const btnExecDoc2md = document.getElementById("btnExecDoc2md");
      onAction(btnExecDoc2md, "click", async () => {
        const mode = document.getElementById("doc2mdModeSelect")?.value || "research";
        const ocrEngine = document.getElementById("doc2mdEngineSelect")?.value || "mineru";
        const pdfPath = document.getElementById("doc2mdMainFileInput")?.value?.trim() || "";
        const siPdfPath = mode === "research" ? (document.getElementById("doc2mdSiFileInput")?.value?.trim() || "") : "";
        const pptxPath = mode === "slides" ? (document.getElementById("doc2mdPptxFileInput")?.value?.trim() || "") : "";
        const existingRawDir = ocrEngine === "existing_raw" ? (document.getElementById("doc2mdRawDirInput")?.value?.trim() || "") : "";
        const chaptersJsonPath = mode === "book" ? (document.getElementById("doc2mdChaptersJsonInput")?.value?.trim() || "") : "";
        const language = document.getElementById("doc2mdLangSelect")?.value || (mode === "research" ? "en" : "ch");
        const readingOrder = document.getElementById("doc2mdReadingOrderSelect")?.value || "source";
        const autoRepairs = Boolean(document.getElementById("chkDoc2mdAutoRepairs")?.checked);
        const keepTableImages = Boolean(document.getElementById("chkDoc2mdKeepTableImgs")?.checked);
        const agentIndex = Boolean(document.getElementById("chkDoc2mdAgentIndex")?.checked);
        const bookSplitOnly = mode === "book" && ocrEngine === "mineru" && document.getElementById("chkDoc2mdBookSplitOnly").checked;
        const chunkSize = mode === "book" ? readIntegerInput("doc2mdChunkSizeInput", "单次切片页数", 96, 10, 200) : 96;
        const saveDir = getChosenDoc2mdSaveDir();
        const outputFolderName = document.getElementById("doc2mdFolderNameInput")?.value?.trim() || undefined;

        if (ocrEngine === "existing_raw" && !existingRawDir) {
          focusInvalidField(document.getElementById("doc2mdRawDirInput"));
          return showBanner("请选择已有的 MinerU 识别结果目录。", "error");
        }
        if (ocrEngine !== "existing_raw" && !pdfPath && !pptxPath) {
          focusInvalidField(document.getElementById("doc2mdMainFileInput"));
          return showBanner(mode === "slides" ? "请选择课件 PDF 或 PPTX。" : "请选择 PDF 文件，或从 Zotero 和已下载文献中选取。", "error");
        }

        const res = await callTool(
          "run_doc2md",
          {
            mode,
            ocrEngine,
            pdfPath: pdfPath || undefined,
            siPdfPath: siPdfPath || undefined,
            autoDetectSi: mode === "research" ? document.getElementById("chkDoc2mdAutoSi").checked : undefined,
            pptxPath: pptxPath || undefined,
            existingRawDir: existingRawDir || undefined,
            chaptersJsonPath: chaptersJsonPath || undefined,
            language,
            readingOrder,
            autoRepairs,
            keepTableImages,
            agentIndex,
            chunkSize,
            bookSplitOnly,
            saveDir,
            outputFolderName,
            paperKey: state.doc2mdBoundPaperKey || undefined,
            zoteroItemKey: state.doc2mdBoundZoteroKey || undefined,
            metadata: state.doc2mdBoundMeta || undefined,
            async: true
          },
          "正在启动文档解析…",
          btnExecDoc2md
        );
        const activeJob = res?.activeDoc2mdJob;
        if (activeJob?.status === "completed") {
          showBanner("已生成 Markdown", "success", activeJob.outDir, "打开目录");
        } else if (activeJob && state.activeTab === "doc2md" && !detailReturn) {
          const row = [...document.querySelectorAll(".parse-record")].find(el => el.dataset.jobId === activeJob.jobId);
          if (row) {
            row.setAttribute("tabindex", "-1");
            row.focus({ preventScroll: true });
            row.scrollIntoView?.({ block: "nearest" });
          }
        }
      });

      drawLandscape();
      installNavLens();
      // Bootstrapping on load
      callTool("open_panel", {}).catch(() => {});
