      const shortcutDialog = document.getElementById("shortcutDialog");
      const languagePicker = document.getElementById("uiLanguage");
      const historyQuery = document.getElementById("historyQuery");
      const historyMatches = document.getElementById("historyMatches");
      const historyClear = document.getElementById("historyClear");
      const historySubmit = document.getElementById("historySubmit");
      let savingAppearance = 0;
      let currentLanguage;
      let historyGeneration = 0;

      function applyLanguage(value) {
        const language = value === "en" ? "en" : "zh";
        if (language === currentLanguage) return;
        currentLanguage = language;
        languagePicker.value = language;
        const labels = Workbench.languages[language];
        document.querySelectorAll(".tabs button").forEach((btn, i) => {
          const text = [...(btn.childNodes || [])].find(n => n.nodeType === 3 && n.textContent.trim());
          if (!text || !labels.nav[i]) return;
          btn.dataset.zhLabel ||= btn.getAttribute("aria-label");
          text.textContent = labels.nav[i];
          btn.title = language === "zh" ? btn.dataset.zhLabel : labels.nav[i];
          btn.setAttribute("aria-label", btn.title);
        });
        document.getElementById("qSearch").placeholder = labels.search;
        historyQuery.placeholder = labels.history;
        historyClear.textContent = labels.clear;
        historySubmit.textContent = labels.submit;
        document.getElementById("shortcutTitle").textContent = labels.help;
        document.getElementById("closeShortcuts").textContent = labels.close;
        document.getElementById("shortcutList").innerHTML = ["/", "j / k", "s", "Enter", "Esc", "?"]
          .map((key, i) => `<dt><kbd>${key}</kbd></dt><dd>${labels.keys[i]}</dd>`).join("");
      }
      applyLanguage("zh");

      async function saveAppearance(patch) {
        savingAppearance++;
        try {
          await callTool("save_config", patch, "正在保存工作区外观…");
          if (state.panelData?.settings) Object.assign(state.panelData.settings, patch);
        } catch {
          showBanner("未能同步工作区外观，本次选择仍在当前面板生效。", "error");
        } finally {
          savingAppearance--;
        }
      }
      languagePicker.addEventListener("change", () => {
        applyLanguage(languagePicker.value);
        saveAppearance({ uiLanguage: languagePicker.value });
      });
      document.getElementById("showShortcuts").addEventListener("click", () => shortcutDialog.showModal());
      document.getElementById("closeShortcuts").addEventListener("click", () => shortcutDialog.close());

      window.addEventListener("keydown", event => {
        if (confirmDialog.open || shortcutDialog.open) return;
        const key = Workbench.command(event);
        if (!key) return;
        if (key === "?") {
          event.preventDefault();
          shortcutDialog.showModal();
          return;
        }
        if (!configPanel.classList.contains("hidden")) return;
        if (key === "/") {
          event.preventDefault();
          switchTab("search");
          switchSearchMode("search");
          document.getElementById("qSearch").focus();
          return;
        }
        if (!["s", "j", "k"].includes(key) || state.busy) return;
        if (detailReturn && !detailReturn.paper) return;
        if (detailReturn?.paper) {
          if (key === "s") document.getElementById("drwToggleBasket")?.click();
          else {
            const queue = [...document.querySelectorAll("#readerQueue [data-read-index]")];
            const index = queue.findIndex(btn => btn.getAttribute("aria-current") === "page");
            if (index >= 0) queue[index + (key === "j" ? 1 : -1)]?.click();
          }
          return;
        }
        const rows = [...document.querySelectorAll(`#tab-${state.activeTab} .paper-card`)]
          .filter(row => row.getClientRects().length && row.querySelector(".paper-title button"));
        const index = rows.indexOf(document.activeElement?.closest?.(".paper-card"));
        if (key === "s") {
          rows[index]?.querySelector(".basket-toggle-btn")?.click();
          return;
        }
        if (!rows.length) return;
        event.preventDefault();
        const next = index < 0 ? (key === "j" ? 0 : rows.length - 1)
          : Math.min(rows.length - 1, Math.max(0, index + (key === "j" ? 1 : -1)));
        rows[next].querySelector(".paper-title button").focus();
      });

      function clearHistorySearch() {
        historyGeneration++;
        historyMatches.innerHTML = "";
        historyMatches.classList.add("hidden");
        historyClear.classList.add("hidden");
        document.getElementById("runsListContainer").classList.remove("hidden");
      }
      historyQuery.addEventListener("input", clearHistorySearch);
      historyQuery.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat) historySubmit.click();
          return;
        }
        if (event.key !== "Escape") return;
        clearHistorySearch();
        historyQuery.value = "";
      });
      historyClear.addEventListener("click", () => {
        historyQuery.value = "";
        clearHistorySearch();
        historyQuery.focus();
      });
      async function searchLocalHistory(offset) {
        const query = historyQuery.value.trim();
        if (!query) {
          historyQuery.focus();
          return;
        }
        if (state.busy) return;
        const generation = ++historyGeneration;
        const { history } = await callTool("manage_runs", { operation: "search", query, offset }, "正在查找本地文献…", historySubmit);
        if (generation !== historyGeneration || state.activeTab !== "runs") return;
        historyMatches.classList.remove("hidden");
        historyClear.classList.remove("hidden");
        document.getElementById("runsListContainer").classList.add("hidden");
        historyMatches.innerHTML = `<p class="parse-meta">${history.total ? `匹配 ${history.total} 篇文献` : "没有匹配的文献，试试更短的词或清除检索。"}</p>` +
          history.items.map((item, i) => `<button class="history-row no-time" data-hit="${i}"><span><strong>${esc(item.title)}</strong>
          <small>${esc([item.year, ...item.tags, item.note].filter(Boolean).join(" · "))}</small></span>${icon("chevron-down")}</button>`).join("") +
          `<div class="task-items">${offset ? '<button class="btn" id="earlierHits">上一页</button>' : ""}
          ${offset + history.items.length < history.total ? '<button class="btn" id="laterHits">下一页</button>' : ""}</div>`;
        onAction(historyMatches.querySelector("#earlierHits"), "click", () => searchLocalHistory(offset - 30));
        onAction(historyMatches.querySelector("#laterHits"), "click", () => searchLocalHistory(offset + 30));
        historyMatches.querySelectorAll("[data-hit]").forEach(btn => onAction(btn, "click", async () => {
          const hit = history.items[Number(btn.dataset.hit)];
          const result = await callTool("manage_runs", { operation: "load", runId: hit.runId }, "正在打开论文…", btn);
          if (generation !== historyGeneration || state.activeTab !== "runs" || !btn.isConnected) return;
          const paper = result.activeRun?.papers?.find(p => p.paper_key === hit.key);
          if (paper) inspectPaper(paper);
          else showBanner("该批次已变化，请重新查找。", "info");
        }));
      }
      onAction(historySubmit, "click", () => searchLocalHistory(0));

      function inlinePreview(jobId) {
        return `<button class="btn excerpt-btn" data-job="${esc(jobId)}" aria-expanded="false">快速预览</button>`;
      }
      function bindPreviews(container) {
        container.querySelectorAll(".excerpt-btn").forEach(btn => onAction(btn, "click", async () => {
          const parent = btn.closest(".parse-record, .reader-page");
          const existing = parent.querySelector(".document-excerpt:not(.note)");
          if (existing) {
            existing.remove();
            btn.textContent = "快速预览";
            btn.setAttribute("aria-expanded", "false");
            return;
          }
          const result = await callTool("manage_doc2md", { action: "excerpt", jobId: btn.dataset.job }, "正在读取本地解析稿…", btn);
          if (!btn.isConnected || !result?.excerpt) return;
          const { markdown, figures, truncated } = result.excerpt;
          const excerpt = document.createElement("div");
          excerpt.className = "document-excerpt";
          excerpt.innerHTML = markdown.split(/\r?\n/).map(line => /^#{1,6}\s/.test(line)
            ? `<strong>${esc(line.replace(/^#+\s+/, ""))}</strong>` : esc(line)).join("\n");
          if (truncated) excerpt.append("\n… 仅显示开头片段");
          figures.forEach((src, i) => {
            if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(src)) return;
            const image = document.createElement("img");
            image.src = src;
            image.alt = `解析稿插图 ${i + 1}`;
            excerpt.append(image);
          });
          btn.closest(".task-items").after(excerpt);
          btn.textContent = "收起预览";
          btn.setAttribute("aria-expanded", "true");
        }));
      }

      onAction(document.getElementById("copyDiagnostics"), "click", async () => {
        const status = state.panelData?.configStatus;
        const report = {
          version: SANMU_VERSION,
          environment: {
            embedded: window.parent !== window,
            python: !!status?.python_runtime?.configured,
            katex: !!status?.katex_validator?.configured,
            zotero: !!status?.zotero_local?.online
          },
          requests: recentRequests.slice()
        };
        await copyTextToClipboard(JSON.stringify(report, null, 2));
        showBanner("已复制脱敏诊断，仅含版本、环境状态和最近 20 次请求的名称、结果与耗时。", "success");
      });
