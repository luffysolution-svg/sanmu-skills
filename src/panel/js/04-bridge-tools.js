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
            reportActionError(new Error(cleanToolErrorText(sc?.error?.message || data.params?.content?.[0]?.text || "操作未成功")));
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
            hostCapabilities = res?.hostCapabilities && typeof res.hostCapabilities === "object" ? res.hostCapabilities : {};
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

      function cleanToolErrorText(raw) {
        return String(raw || "操作未成功").replace(/^\[sanmu-paper-search error\]\s*/i, "").trim() || "操作未成功";
      }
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
              throw new Error(cleanToolErrorText(sc?.error?.message || (typeof sc?.error === "string" ? sc.error : null) || res?.content?.[0]?.text || "操作未成功"));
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

      async function revealLocalPathInSystem(targetPath, runId = "local") {
        if (!targetPath) return;
        await callTool("read_run_file", {
          runId,
          relativePath: targetPath,
          revealInFolder: true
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

      function stripLeadingIcon(text) {
        return String(text || "").replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, "").trim();
      }

      function formatCleanVenueRank(paper) {
        const vr = paper?.venue_rank;
        if (!vr) return "";
        const badges = Array.isArray(vr.badges) ? vr.badges.map(stripLeadingIcon).filter(Boolean) : [];
        if (badges.length) return badges.join(" · ");
        return stripLeadingIcon(vr.summary || "");
      }

      function formatCompactAuthors(paper, limit = 3) {
        const names = (paper?.authors || []).map((a) => a?.name).filter(Boolean);
        if (!names.length) return "";
        return names.length > limit ? `${names.slice(0, limit).join(", ")} 等` : names.join(", ");
      }

      function buildPaperAnalysisDraft(paper) {
        if (!paper) return "";
        const title = paper.title || "Untitled";
        const authors = formatCompactAuthors(paper, 3);
        const journal = safeJournalStr(paper);
        const rank = formatCleanVenueRank(paper);
        const doi = paper.identifiers?.doi?.[0] || "";
        const url = doi ? `https://doi.org/${doi}` : safeWebUrl(paper.url || paper.clickable_links?.[0]?.url) || "";
        const venueLine = [journal, paper.year, rank].filter(Boolean).join(" · ");
        const localFiles = [
          paper.local_pdf_path ? `PDF: \`${paper.local_pdf_path}\`` : "",
          paper.doc2md_md_path ? `解析稿: \`${paper.doc2md_md_path}\`` : "",
          paper.sciverse_excerpt_path ? `SciVerse 切片: \`${paper.sciverse_excerpt_path}\`` : "",
          paper.epmc_saved_dir ? `SI 目录: \`${paper.epmc_saved_dir}\`` : ""
        ].filter(Boolean);
        const tags = Array.isArray(paper.user_tags) ? paper.user_tags.filter(Boolean) : [];
        const note = String(paper.user_note || "").trim();

        const lines = [
          `请帮我分析这篇论文：`,
          `- **标题**：${title}`,
          ...(authors ? [`- **作者**：${authors}`] : []),
          ...(venueLine ? [`- **出处**：${venueLine}`] : []),
          ...(doi ? [`- **DOI**：${doi}`] : url ? [`- **链接**：${url}`] : []),
          ...(localFiles.length ? [`- **本地文件**：${localFiles.join("；")}`] : []),
          ...(tags.length ? [`- **标签**：${tags.join("、")}`] : []),
          ...(note ? [`- **批注**：${note}`] : []),
          ``,
          `请总结核心创新点、关键方法与局限性；如需核对完整摘要或原文细节，可按需读取本地文件或调用文献工具。`
        ];
        return lines.join("\n");
      }

      function buildRawItemDraft(item) {
        if (!item) return "";
        const title = item.title || item.id || `检索结果 #${item.index || ""}`;
        const sourceInfo = item.publicationInfo || item.publicationNumber || "";
        const url = item.link || item.url || "";
        const rawSnippet = String(item.snippet || item.text || "").replace(/\s+/g, " ").trim();
        const snippet = rawSnippet.length > 260 ? `${rawSnippet.slice(0, 260)}…` : rawSnippet;
        return [
          `请帮我分析这条检索结果：`,
          `- **标题**：${title}`,
          ...(sourceInfo ? [`- **来源**：${sourceInfo}`] : []),
          ...(url ? [`- **链接**：${url}`] : []),
          ...(snippet ? [`- **摘录**：${snippet}`] : [])
        ].join("\n");
      }

      function buildRunScreeningDraft(bundle, humanTitle, totalCount) {
        const lines = [
          `我完成了一轮文献检索，请读取该批次结果并按课题相关性做初筛与精读排序：`,
          `- **检索任务**：${humanTitle || bundle?.runId || "当前批次"}（共 ${totalCount} 条）`,
          ...(bundle?.runId ? [`- **批次 ID**：\`${bundle.runId}\``] : []),
          ...(bundle?.runDir ? [`- **本地目录**：\`${bundle.runDir}\``] : [])
        ];
        return lines.join("\n");
      }

      function buildBasketComparisonDraft(basket) {
        const items = Array.isArray(basket) ? basket : [];
        const rows = items.map((p, i) => {
          const doi = p.identifiers?.doi?.[0];
          const journal = safeJournalStr(p);
          const meta = [p.year, journal, doi ? `DOI:${doi}` : "", p.local_pdf_path ? "已有本地PDF" : ""].filter(Boolean).join(" · ");
          return `${i + 1}. **${p.title || "Untitled"}**${meta ? `（${meta}）` : ""}`;
        });
        return [
          `我收藏了以下 ${items.length} 篇候选文献，请帮我做横向对比并规划精读优先级：`,
          ...rows
        ].join("\n");
      }

      async function sendToChat(promptText, _unusedContext = null) {
        const text = String(promptText || "").trim();
        if (!text) return;
        try {
          await ensureInitialized();
          if (hostCapabilities?.draft) {
            const res = await sendRpcRequest("ui/insert-draft", { text }, 10000);
            if (res?.status === "applied" || res?.status === "preserved") {
              showBanner("已填入对话框草稿（已保留原有内容），可直接编辑后发送。", "success");
              return;
            }
            if (res?.status === "blocked") {
              await copyTextToClipboard(text);
              showBanner("对话框当前正在提交，已将草稿复制到剪贴板，请稍后粘贴。", "info");
              return;
            }
          }
          await copyTextToClipboard(text);
          showBanner("已将分析草稿复制到剪贴板，请粘贴到对话框编辑后发送。", "info");
        } catch {
          await copyTextToClipboard(text);
          showBanner("已将分析草稿复制到剪贴板，请粘贴到对话框编辑后发送。", "info");
        }
      }

      const sendPromptToChat = sendToChat;

      function buildDeepReadHandoffPrompt(paper) {
        if (!paper) return "";
        const doi = paper.identifiers?.doi?.[0] || "";
        const journalStr = safeJournalStr(paper);
        const authorsStr = formatCompactAuthors(paper, 5);
        const rankBadges = formatCleanVenueRank(paper);
        const pdfPath = paper.local_pdf_path || "";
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
          `请调用 \`/sanmu-paper-reader\` 技能对以下文献执行图文精读与实验复现评估：`,
          ``,
          `- **标题**：${paper.title || "Untitled"}`,
          ...(authorsStr ? [`- **作者**：${authorsStr}`] : []),
          ...([journalStr, paper.year, rankBadges].some(Boolean) ? [`- **出处**：${[journalStr, paper.year, rankBadges].filter(Boolean).join(" · ")}`] : []),
          ...(doi ? [`- **DOI**：${doi}`] : []),
          ...(pdfPath ? [`- **主文 PDF**：\`${pdfPath}\``] : []),
          ...(doc2mdMd ? [`- **已解析 Markdown**：\`${doc2mdMd}\`（可直接读取与同目录 \`images/\`，无需重复 OCR）`] : doc2mdDir ? [`- **解析稿目录**：\`${doc2mdDir}\``] : []),
          ...(doc2mdSiDir ? [`- **SI 解析目录**：\`${doc2mdSiDir}\``] : []),
          ...(siDir ? [`- **SI 补充材料目录**：\`${siDir}\``] : []),
          ...(siFiles.length ? [`- **SI 文件**：${siFiles.map((f) => `\`${f}\``).join("、")}`] : []),
          ...(svExcerpt ? [`- **SciVerse 原文 Markdown 切片**：\`${svExcerpt}\``] : svDir ? [`- **SciVerse 目录**：\`${svDir}\``] : []),
          ...(svMaterials ? [`- **SciVerse 复现材料包**：\`${svMaterials}\``] : []),
          ...(svFigs.length ? [`- **SciVerse 配图**：${svFigs.map((f) => `\`${f}\``).join("、")}`] : []),
          ``,
          `执行要求：`,
          `1. 对主文执行图文对照精读与关键子图核查；`,
          `2. 若含 SI 补充材料，运行 \`si_probe.py\` 评估复现充分性并用 \`extract_si_figures.py\` 提取 SI 附图与参数表；`,
          `3. 将精读笔记输出至 \`${saveDir}\`${paper.paper_key ? `，并用 manage_basket 的 update_evidence 将摘要写入 readingNote（paperKey: ${JSON.stringify(paper.paper_key)}）` : ""}。`
        ];
        return lines.join("\n");
      }

      async function triggerDeepReadHandoff(paper) {
        if (!paper) return;
        await sendPromptToChat(buildDeepReadHandoffPrompt(paper));
      }

      const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
        if (hostInitialized) {
          sendRpcNotification("ui/notifications/size-changed", {
            height: Math.ceil(document.documentElement.scrollHeight)
          });
        }
      }) : null;
      ro?.observe(document.body);
