      function applyHostContext(ctx) {
        if (!ctx) return;
        const root = document.documentElement;
        if (ctx.theme && root.dataset.theme !== ctx.theme) {
          // A theme-only notification must not mix old host colours with the new palette.
          for (const key of themeOverrides) root.style.setProperty(key, "");
          themeOverrides.clear();
          root.dataset.theme = ctx.theme;
        }
        if (ctx.locale) root.lang = ctx.locale;
        const vars = ctx.styles?.variables || {};
        for (const [k, v] of Object.entries(vars)) {
          if (typeof v !== "string") continue;
          // Some hosts map every light surface to white. Preserve the contrast of borderless controls.
          if (k.startsWith("--color-")) themeOverrides.add(k);
          const surface = k === "--color-background-secondary" || k === "--color-background-tertiary";
          root.style.setProperty(k, surface && v === vars["--color-background-primary"] ? "" : v);
        }
        drawLandscape();
      }

      window.addEventListener("message", (event) => {
        if (disposed || event.source !== window.parent || (hostOrigin && event.origin !== hostOrigin)) return;
        const data = event.data;
        if (!data || data.jsonrpc !== "2.0") return;
        if (data.id !== undefined && pendingRpc.has(data.id) &&
            (Object.hasOwn(data, "result") || Object.hasOwn(data, "error"))) {
          const { resolve, reject, timer } = pendingRpc.get(data.id);
          pendingRpc.delete(data.id);
          clearTimeout(timer);
          // Opaque iframe origins require '*'; ordinary hosts can be pinned after the handshake.
          if (event.origin && event.origin !== "null") hostOrigin = event.origin;
          if (data.error) reject(new Error(data.error.message || "RPC Error"));
          else resolve(data.result);
          return;
        }
        if (data.method === "ui/notifications/host-context-changed") {
          applyHostContext(data.params?.hostContext || data.params);
        } else if (data.method === "ui/notifications/tool-result") {
          const sc = data.params?.structuredContent;
          if (data.params?.isError || sc?.error) {
            reportActionError(new Error(sc?.error?.message || data.params?.content?.[0]?.text || "操作未成功"));
          } else if (isPanelState(sc)) {
            updatePanelData(sc, true);
          }
        }
      });

      async function ensureInitialized() {
        if (hostInitialized) return;
        if (initPromise) return initPromise;
        initPromise = (async () => {
          try {
            const res = await sendRpcRequest("ui/initialize", {
              appCapabilities: {},
              appInfo: { name: "sanmu-paper-search", version: "__SANMU_VERSION_LITERAL__" },
              protocolVersion: "2026-01-26"
            }, 10000);
            if (res?.hostContext) applyHostContext(res.hostContext);
            sendRpcNotification("ui/notifications/initialized", {});
            hostInitialized = true;
          } catch (err) {
            initPromise = null;
            throw err;
          }
        })();
        return initPromise;
      }

      function setBusyState(isBusy, labelText = "") {
        state.busy = isBusy;
        document.querySelectorAll(".exec-btn, .running-target").forEach((btn) => {
          btn.disabled = isBusy;
          if (!isBusy) btn.classList.remove("running-target");
        });
        document.getElementById("appRoot").classList.toggle("loading-panel", isBusy && !state.panelData);
        if (isBusy && labelText) {
          showBanner(labelText, "info");
          document.getElementById("bannerBox").classList.add("in-progress");
        }
      }

      // One inline destination follows the current reading context. Stopping releases
      // our wait only. The host may still finish and add the run to history.
      const lookupStatus = document.getElementById("lookupStatus");
      const lookupText = lookupStatus.querySelector("span");
      const lookupTime = lookupStatus.querySelector(".elapsed");
      const lookupStop = lookupStatus.querySelector("button");
      let activeLookup = null;

      function stopLookup() {
        const lookup = activeLookup;
        if (!lookup) return;
        activeLookup = null;
        clearTimeout(lookup.timer);
        lookupStatus.classList.add("hidden");
        document.getElementById("appRoot").prepend?.(lookupStatus);
        lookup.release?.(null);
        const pending = pendingRpc.get(lookup.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingRpc.delete(lookup.requestId);
          pending.reject(new Error("已停止等待"));
        }
      }

      lookupStop.addEventListener("click", (event) => {
        event.stopPropagation();
        const trigger = activeLookup?.trigger;
        stopLookup();
        trigger?.focus({ preventScroll: true });
      });

      function beginLookup(lookup, trigger) {
        stopLookup();
        activeLookup = lookup;
        lookup.trigger = trigger;
        const anchor = trigger.closest(".paper-card")?.querySelector(".paper-tail") || trigger.closest(".author-works") || trigger.closest("[data-lookup-anchor]") || trigger.parentElement;
        anchor.after?.(lookupStatus);
        lookupStop.textContent = "停止等待";
        lookupStop.title = "停止等待不会取消已发出的请求，可稍后查看历史";
        lookupTime.textContent = "";
        lookupStatus.classList.remove("failed");
        const start = Date.now();
        const tick = () => {
          if (trigger.isConnected === false) return stopLookup();
          const elapsed = Math.floor((Date.now() - start) / 1000);
          const text = lookup.requestId ? `正在查询 ${lookup.label}` : "等待上一项操作";
          if (text !== lookupText.textContent) lookupText.textContent = text;
          if (elapsed) lookupTime.textContent = `${elapsed} 秒`;
          lookupStatus.classList.remove("hidden");
          lookup.timer = setTimeout(tick, 1000);
        };
        lookup.timer = setTimeout(tick, 300);
      }

      function revealLookup(target) {
        if (!target) return;
        const group = target.closest("details");
        if (group) group.open = true;
        target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: "start" });
      }

      // Never retain inputs, payloads, free-form exception messages or file paths.
      const recentRequests = [];
      const knownErrors = new Set(["validation_error", "not_found", "conflict", "lock_busy", "job_active",
        "corrupt_data", "dependency_missing", "timeout", "permission_denied", "execution_failed"]);
      /** @param {string} name @param {Record<string, unknown>} [args] */
      function callTool(name, args = {}, userFacingMsg = "", triggerBtn = null, lookup = null) {
        const origin = captureRunOrigin(name, args, triggerBtn, lookup);
        // Reserve the queue before initialization: rapid clicks cannot overlap or disappear.
        if (lookup) {
          beginLookup(lookup, triggerBtn);
        } else {
          if (name === "manage_runs" && args.operation === "load") stopLookup();
          pendingToolCount += 1;
          if (triggerBtn) triggerBtn.classList.add("running-target");
          setBusyState(true, userFacingMsg || (name === "open_panel" ? "正在加载面板..." : "正在请求数据，请稍候..."));
        }
        const result = toolQueue.then(async () => {
          const start = Date.now();
          let outcome = "cancelled";
          try {
            await ensureInitialized();
            if (lookup && activeLookup !== lookup) return null;
            if (lookup && triggerBtn.isConnected === false) return stopLookup();
            const toolArgs = { ...args };
            if (origin?.parentId && (name === "explore_related" || name === "search_author" || (name === "search_ai4scholar" && toolArgs.mode === "gs-author"))) {
              toolArgs.parentRunId = origin.parentId;
              const originMeta = {};
              if (origin.label) originMeta.label = String(origin.label);
              if (origin.title) originMeta.title = String(origin.title);
              if (origin.provider) originMeta.provider = String(origin.provider);
              if (Object.keys(originMeta).length) toolArgs.originMeta = originMeta;
            }
            if (name === "resolve_oa_and_pdf" && toolArgs.action === "download_pdf") {
              if (toolArgs.pdfUrl !== undefined && String(toolArgs.pdfUrl).trim() !== "") {
                toolArgs.pdfUrl = safeWebUrl(toolArgs.pdfUrl, true);
                if (!toolArgs.pdfUrl) throw new Error("下载需要有效的 HTTPS PDF 链接。");
              } else if (!toolArgs.doi) {
                throw new Error("下载需要有效的 HTTPS PDF 链接或论文 DOI。");
              }
              toolArgs.fallbackUrls = (Array.isArray(toolArgs.fallbackUrls) ? toolArgs.fallbackUrls : [])
                .map((url) => safeWebUrl(url, true)).filter(Boolean);
            }
            outcome = "execution_failed";
            const res = await sendRpcRequest("tools/call", { name, arguments: toolArgs }, RPC_TIMEOUT_MS, lookup);
            if (lookup && activeLookup !== lookup) return null;
            if (lookup && triggerBtn.isConnected === false) return stopLookup();
            const sc = res?.structuredContent;
            if (res?.isError || sc?.error) {
              if (knownErrors.has(sc?.error?.kind)) outcome = sc.error.kind;
              throw new Error(sc?.error?.message || (typeof sc?.error === "string" ? sc.error : null) || res?.content?.[0]?.text || "操作未成功");
            }
            if (lookup) {
              if (!sc?.subRun) throw new Error("未返回查询结果，请在历史中核对。");
              const { key, label, seedId } = lookup;
              if (document.activeElement === triggerBtn || document.activeElement === lookupStop) {
                const box = document.activeElement.getBoundingClientRect();
                lookup.follow = box.bottom > 0 && box.top < window.innerHeight;
              }
              if (key) {
                state.inlineSubRuns.set(key, { bundle: sc.subRun, label, seedId });
                state.inlineSubRunVersion += 1;
              }
            }
            if (isPanelState(sc)) {
              if (origin) {
                const child = args.preserveActiveRun ? sc.subRun : sc.activeRun;
                if (child?.runId && child.runId !== origin.parentId && !state.runOrigins.has(child.runId)) {
                  state.runOrigins.set(child.runId, origin);
                }
              }
              updatePanelData(sc);
            }
            if (!lookup && pendingToolCount === 1) hideBanner();
            outcome = "ok";
            return sc;
          } catch (err) {
            if (!lookup) {
              reportActionError(err);
              throw err;
            }
            if (activeLookup === lookup) {
              clearTimeout(lookup.timer);
              lookupTime.textContent = "";
              lookupStatus.classList.add("failed");
              lookupStatus.classList.remove("hidden");
              lookupText.textContent = /超时|timed? ?out/i.test(err.message)
                ? "等待超时，请稍后在历史中查看结果。" : err.message || "查询失败，请稍后重试。";
              lookupStop.textContent = "关闭";
              lookupStop.title = "关闭提示";
            }
            return null;
          } finally {
            recentRequests.push({ name, outcome, elapsedMs: Date.now() - start });
            if (recentRequests.length > 20) recentRequests.shift();
            if (!lookup) {
              pendingToolCount -= 1;
              if (!disposed) setBusyState(pendingToolCount > 0);
            }
          }
        });
        if (!lookup) toolQueue = result.catch(() => {});
        // A stopped, still-queued lookup should release its trigger immediately.
        return lookup ? Promise.race([result, new Promise(resolve => { lookup.release = resolve; })]) : result;
      }

      const { safeWebUrl } = PaperView;

      async function openExternalUrl(raw) {
        const url = safeWebUrl(raw);
        if (!url) return showBanner("此链接无效，仅支持 HTTP / HTTPS 网页链接。", "error");
        await ensureInitialized();
        try {
          const res = await sendRpcRequest("ui/open-link", { url }, 10000);
          if (res?.isError) throw new Error("无法打开链接");
        } catch {
          if (!disposed) window.open(url, "_blank", "noopener,noreferrer");
        }
      }

      async function openLocalPathInSystem(targetPath, runId = "local") {
        if (!targetPath) return;
        await callTool("read_run_file", {
          runId,
          relativePath: targetPath,
          openInSystem: true
        });
      }

      function legacyExecCopy(text) {
        try {
          const ta = document.createElement("textarea");
          ta.value = String(text ?? "");
          ta.style.position = "fixed";
          ta.style.top = "0";
          ta.style.left = "0";
          ta.style.width = "1px";
          ta.style.height = "1px";
          ta.style.padding = "0";
          ta.style.border = "none";
          ta.style.outline = "none";
          ta.style.boxShadow = "none";
          ta.style.background = "transparent";
          ta.style.opacity = "0.01";
          ta.style.zIndex = "-1";
          document.body.appendChild(ta);
          ta.focus({ preventScroll: true });
          ta.select();
          ta.setSelectionRange(0, ta.value.length);
          const ok = document.execCommand("copy");
          document.body.removeChild(ta);
          return Boolean(ok);
        } catch {
          return false;
        }
      }

      function selectElementContents(el) {
        if (!el) return false;
        try {
          const sel = window.getSelection();
          if (!sel) return false;
          const range = document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          return true;
        } catch {
          return false;
        }
      }

      async function copyTextToClipboard(text, sourceEl = null) {
        const cleanText = String(text ?? "");
        if (!cleanText.trim()) {
          throw new Error("没有可复制的文本内容。");
        }
        // 1. Synchronous execCommand("copy") during user gesture (works in sandboxed iframes without clipboard-write policy)
        let copied = legacyExecCopy(cleanText);
        if (!copied && sourceEl) {
          if (selectElementContents(sourceEl)) {
            try {
              copied = Boolean(document.execCommand("copy"));
            } catch {}
          }
        }
        // 2. Async Clipboard API if available
        if (!copied && navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(cleanText);
            copied = true;
          } catch {}
        }
        // 3. Native host OS clipboard fallback via MCP server (clip.exe / pbcopy / xclip) when host is initialized
        if (!copied && hostInitialized) {
          try {
            const rpcRes = await sendRpcRequest(
              "tools/call",
              { name: "copy_clipboard", arguments: { text: cleanText } },
              4000
            );
            if (!rpcRes?.isError && rpcRes?.structuredContent?.copied) {
              copied = true;
            }
          } catch {}
        }

        if (sourceEl) {
          selectElementContents(sourceEl);
        }
        if (!copied) {
          throw new Error("复制失败：已为您自动全选文本，请直接按 Ctrl+C (或 Cmd+C) 复制。");
        }
      }

      async function sendToChat(promptText, contextData = null) {
        try {
          await ensureInitialized();
          if (contextData) {
            await sendRpcRequest("ui/update-model-context", {
              content: [{ type: "text", text: JSON.stringify(contextData, null, 2) }]
            }, 10000).catch(() => {});
          }
          const res = await sendRpcRequest("ui/message", {
            role: "user",
            content: [{ type: "text", text: promptText }]
          }, 10000);
          if (res?.isError) throw new Error("宿主未接收消息");
          showBanner("已发送到当前客户端对话框！", "success");
        } catch {
          await copyTextToClipboard(promptText);
          showBanner("已自动复制精读与分析指令！请直接在当前会话（Claude/Codex/Pi/DSH）中粘贴发送给助手。", "info");
        }
      }

      const sendPromptToChat = sendToChat;

      function buildDeepReadHandoffPrompt(paper) {
        if (!paper) return "";
        const doi = paper.identifiers?.doi?.[0] || "未标注";
        const journalStr = safeJournalStr(paper) || "未标注";
        const authorsStr = (paper.authors || []).map((a) => a.name).filter(Boolean).slice(0, 8).join(", ") || "Unknown";
        const rankBadges = (paper.venue_rank?.badges || []).join(" · ") || paper.venue_rank?.summary || "未标注";
        const pdfPath = paper.local_pdf_path || "未下载主文 PDF";
        const siDir = paper.epmc_saved_dir || "";
        const siFiles = Array.isArray(paper.epmc_suppl_files) ? paper.epmc_suppl_files : [];
        const svDir = paper.sciverse_saved_dir || "";
        const svFigs = Array.isArray(paper.sciverse_figure_files) ? paper.sciverse_figure_files : [];
        const svExcerpt = paper.sciverse_excerpt_path || "";
        const svMaterials = paper.sciverse_materials_path || "";
        const doc2mdDir = paper.doc2md_out_dir || "";
        const doc2mdMd = paper.doc2md_md_path || "";
        const doc2mdSiDir = paper.doc2md_si_out_dir || "";
        const saveDir = getChosenSaveDir();

        const lines = [
          `请调用 \`/sanmu-paper-reader\` 技能对以下已落盘文献执行深度图文精读与实验复现充分性评估：`,
          ``,
          `### 1. 论文核心元数据`,
          `- **标题**：${paper.title || "Untitled"}`,
          `- **作者**：${authorsStr}`,
          `- **发表年份**：${paper.year || "未知"}`,
          `- **DOI**：${doi}`,
          `- **期刊/会议**：${journalStr}`,
          `- **期刊等级/中科院分区/IF**：${rankBadges}`,
          ``,
          `### 2. 本地已落盘全文与补充材料 (SI) 路径`,
          `- **主文 PDF 绝对路径**：\`${pdfPath}\``,
          ...(doc2mdDir ? [`- **已解析 Markdown 知识库目录 (sanmu-doc2md)**：\`${doc2mdDir}\``] : []),
          ...(doc2mdMd ? [`- **主文 Markdown 解析稿**：\`${doc2mdMd}\`（可直接读取此解析稿与同目录 \`images/\` 高清图，无需重复 OCR）`] : []),
          ...(doc2mdSiDir ? [`- **SI 补充材料 Markdown 解析目录**：\`${doc2mdSiDir}\``] : []),
          ...(siDir ? [`- **SI 补充材料目录**：\`${siDir}\``] : []),
          ...(siFiles.length ? [`- **SI 补充材料文件列表**：\n${siFiles.map((f) => `  - \`${f}\``).join("\n")}`] : []),
          ...(svDir ? [`- **SciVerse 原文切片与原图目录**：\`${svDir}\``] : []),
          ...(svExcerpt ? [`- **SciVerse 原文 Markdown 切片**：\`${svExcerpt}\``] : []),
          ...(svMaterials ? [`- **SciVerse Paper Schema 复现材料包**：\`${svMaterials}\``] : []),
          ...(svFigs.length ? [`- **SciVerse 提取论文原图列表**：\n${svFigs.map((f) => `  - \`${f}\``).join("\n")}`] : []),
          ``,
          `### 3. 精读与复现评估执行要求`,
          `1. 调用 \`/sanmu-paper-reader\` 对主文 PDF 执行双模图文对照精读与子图精准切片；`,
          `2. 若包含 SI PDF 或补充材料，运行 \`si_probe.py\` 评估实验复现充分性，并运行 \`extract_si_figures.py\` 全量抽离 SI 附图、复现 SOP 配方卡与性能基准表；`,
          `3. 将生成的结构化双模图文精读笔记输出到当前知识库目录（建议目录：\`${saveDir}\`）。`,
          ...(paper.paper_key ? [`4. 笔记生成成功后，用 manage_basket 的 update_evidence 将不超过 4000 字的 Markdown 摘要写入 readingNote，paperKey 为 ${JSON.stringify(paper.paper_key)}，保留原有用户批注。`] : [])
        ];
        return lines.join("\n");
      }

      async function triggerDeepReadHandoff(paper) {
        if (!paper) return;
        const prompt = buildDeepReadHandoffPrompt(paper);
        await sendPromptToChat(prompt, {
          handoffSkill: "sanmu-paper-reader",
          paper_key: paper.paper_key,
          title: paper.title,
          year: paper.year,
          doi: paper.identifiers?.doi?.[0] || null,
          journal: safeJournalStr(paper),
          venue_rank: paper.venue_rank || null,
          local_pdf_path: paper.local_pdf_path || null,
          epmc_saved_dir: paper.epmc_saved_dir || null,
          epmc_suppl_files: paper.epmc_suppl_files || []
        });
      }

      const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
        if (hostInitialized) {
          sendRpcNotification("ui/notifications/size-changed", {
            height: Math.ceil(document.documentElement.scrollHeight)
          });
        }
      }) : null;
      ro?.observe(document.body);
