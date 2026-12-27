      const basketToolbar = document.querySelector("#tab-basket .shelf-toolbar");
      const basketActions = basketToolbar.querySelectorAll("[aria-controls]");
      function showBasketTools(active) {
        for (const button of basketActions) {
          button.setAttribute("aria-expanded", String(button === active));
          document.getElementById(button.getAttribute("aria-controls")).classList.toggle("hidden", button !== active);
        }
      }
      basketActions.forEach(button => button.addEventListener("click", () => {
        showBasketTools(button.getAttribute("aria-expanded") === "true" ? null : button);
      }));
      basketToolbar.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        const button = basketToolbar.querySelector('[aria-expanded="true"]');
        if (button) {
          showBasketTools(null);
          button.focus();
        }
      });

      function renderBasket(data) {
        const basket = data?.basket || [];
        setTabCount("tabCountBasket", basket.length);
        const container = document.getElementById("basketListContainer");
        document.getElementById("tab-basket").classList.toggle("no-papers", !basket.length);
        if (!basket.length) {
          state.basketTagFilter = "";
          showBasketTools(null);
          document.getElementById("basketTagFilterBar").innerHTML = "";
          document.getElementById("citationPreviewBox").textContent = "";
          container.innerHTML = emptyLibrary("bookmark", "还没有收藏文献", "在结果中点选收藏，即可整理题录、复制引用或存入 Zotero。");
          bindNewSearch(container);
          return;
        }

        // Filtering only changes the list. Export, citations and cleanup always use the entire basket.
        document.getElementById("basketTotal").textContent = `${basket.length} 篇`;
        document.getElementById("basketScope").textContent = `全部 ${basket.length} 篇`;
        const tags = new Map([["", basket]]);
        for (const paper of basket) {
          const labels = (paper.user_tags || []).map(raw => String(raw || "").trim()).filter(Boolean);
          for (const tag of new Set(labels)) {
            if (!tags.has(tag)) tags.set(tag, []);
            tags.get(tag).push(paper);
          }
        }
        if (!tags.has(state.basketTagFilter)) state.basketTagFilter = "";
        const tagBar = document.getElementById("basketTagFilterBar");
        tagBar.classList.toggle("hidden", tags.size === 1);
        const chips = [...tags].map(([tag, group]) => {
          const active = state.basketTagFilter === tag;
          return `<button type="button" class="filter-chip basket-tag-chip ${active ? "active" : ""}"
            data-tag="${esc(tag)}" aria-pressed="${active}">${tag ? esc(tag) + " " + group.length : "全部课题"}</button>`;
        }).join("");
        tagBar.innerHTML = tags.size > 5
          ? `<details><summary>${esc(state.basketTagFilter || "全部课题")} · ${tags.get(state.basketTagFilter).length} 篇</summary>
              <div class="shelf-actions">${chips}</div></details>` : chips;
        tagBar.querySelectorAll(".basket-tag-chip").forEach(chip => {
          chip.addEventListener("click", () => {
            state.basketTagFilter = chip.dataset.tag;
            renderBasket(state.panelData);
            (tagBar.querySelector("summary") || tagBar.querySelector(".active"))?.focus({ preventScroll: true });
          });
        });

        const visible = tags.get(state.basketTagFilter);
        const tagScopeWrap = document.getElementById("basketTagScopeWrap");
        const tagScopeLabel = document.getElementById("basketTagScopeLabel");
        if (tagScopeWrap && tagScopeLabel) {
          const hasTag = Boolean(state.basketTagFilter);
          tagScopeWrap.classList.toggle("hidden", !hasTag);
          if (hasTag) {
            tagScopeLabel.textContent = `仅针对当前课题「${state.basketTagFilter}」（${visible.length} 篇）`;
          } else {
            const chk = document.getElementById("chkBasketActiveTagOnly");
            if (chk) chk.checked = false;
          }
        }
        captureDraftAndFocusState();
        isRebuildingPaperList = true;
        try {
          container.innerHTML = `<div class="paper-list" id="basketPapersList">${visible.map(p => renderPaperCardHtml(p)).join("")}</div>`;
          bindPaperListEvents(container.querySelector("#basketPapersList"), visible);
        } finally {
          isRebuildingPaperList = false;
        }
        restoreDraftFocusState();
        updateCitationPreview();
      }

      function getEffectiveBasketScope() {
        const basket = state.panelData?.basket || [];
        const activeTag = state.basketTagFilter || "";
        const tagOnly = Boolean(activeTag && document.getElementById("chkBasketActiveTagOnly")?.checked);
        if (!tagOnly) return { papers: basket, tag: "" };
        const filtered = basket.filter((p) =>
          (p.user_tags || []).some((t) => String(t || "").trim() === activeTag)
        );
        return { papers: filtered, tag: activeTag };
      }

      function updateCitationPreview() {
        const text = state.panelData?.citationsPreview?.[state.citeFormat];
        document.getElementById("citationPreviewBox").textContent = text || "暂未生成该格式的引用。";
        document.getElementById("btnCopyCitation").disabled = !text?.trim();
      }

      const manageRuns = document.getElementById("runsManageToggle");
      function updateRunActions() {
        const count = state.selectedRuns.size;
        document.getElementById("selectedRunsLabel").textContent = count ? `已选 ${count} 条` : "选择批次以合并或对比";
        document.getElementById("btnMergeSelectedRuns").classList.toggle("hidden", !count);
        document.getElementById("btnDiffSelectedRuns").classList.toggle("hidden", count !== 2);
        document.getElementById("btnDeleteSelectedRuns").classList.toggle("hidden", !count);
        document.getElementById("btnClearAllRuns").classList.toggle("hidden", count > 0);
      }
      function setRunsManaging(open) {
        document.getElementById("historySearch").classList.toggle("hidden", open);
        if (open) { clearHistorySearch(); historyQuery.value = ""; }
        manageRuns.setAttribute("aria-expanded", String(open));
        manageRuns.textContent = open ? "完成" : "管理";
        document.getElementById("historyTools").classList.toggle("hidden", !open);
        if (!open) state.selectedRuns.clear();
      }
      manageRuns.addEventListener("click", () => {
        setRunsManaging(manageRuns.getAttribute("aria-expanded") !== "true");
        renderRunsManager(state.panelData);
      });
      document.getElementById("tab-runs").addEventListener("keydown", event => {
        if (event.key === "Escape" && manageRuns.getAttribute("aria-expanded") === "true") {
          manageRuns.click();
          manageRuns.focus();
        }
      });

      function runTime(run) {
        return Date.parse(run.createdAt || "") || 0;
      }

      function renderRunsManager(data) {
        const runs = data?.recentRuns || [];
        setTabCount("tabCountRuns", runs.length);
        const container = document.getElementById("runsListContainer");
        document.getElementById("tab-runs").classList.toggle("no-runs", !runs.length);
        if (!runs.length) {
          setRunsManaging(false);
          container.innerHTML = emptyLibrary("history", "还没有检索历史", "完成检索后，可在这里重开、合并或对比批次。");
          bindNewSearch(container);
          return;
        }
        const managing = manageRuns.getAttribute("aria-expanded") === "true";
        const focusedRun = document.activeElement?.closest(".run-item-card")?.dataset.runId;
        updateRunActions();
        const dateFormatter = new Intl.DateTimeFormat("zh-CN", {year:"numeric", month:"long", day:"numeric"});
        const timeFormatter = new Intl.DateTimeFormat("zh-CN", {hour:"2-digit", minute:"2-digit", hour12:false});
        let lastDate;
        container.innerHTML = [...runs].sort((a, b) => runTime(b) - runTime(a)).map(run => {
          const id = esc(run.runId);
          const title = esc(String(run.humanTitle || run.modeLabel || run.runId).replace(/^检索：「(.+)」$/, "$1"));
          const time = runTime(run);
          const date = time ? dateFormatter.format(time) : "未记录日期";
          const heading = date !== lastDate ? `<h3 class="run-date">${date}</h3>` : "";
          lastDate = date;
          const current = data.activeRun?.runId === run.runId ? '<span class="run-current">当前</span>' : "";
          const count = run.count;
          const note = run.humanSubtitle || `${count} 条结果`;
          const timeHtml = time ? `<time>${timeFormatter.format(time)}</time>` : "";
          const rowCls = time ? "history-row" : "history-row no-time";
          const info = `${timeHtml}<span><strong>${title}</strong><small>${current}${esc(note)}</small></span>`;
          const action = run.action === "fetch_pdf" ? "查看 PDF" : "查看结果";
          const row = managing
            ? `<label class="${rowCls}">${info}<input type="checkbox" class="run-select-chk" value="${id}" ${state.selectedRuns.has(run.runId) ? "checked" : ""}></label>`
            : `<button class="${rowCls} load-run-btn" data-run-id="${id}" title="${esc(run.modeLabel || action)}" aria-label="${action} ${title}">${info}${icon("chevron-down")}</button>`;
          return `${heading}<div class="run-item-card" data-run-id="${id}">${row}</div>`;
        }).join("");
        container.querySelectorAll(".run-select-chk").forEach(chk => {
          chk.addEventListener("change", () => {
            if (chk.checked) state.selectedRuns.add(chk.value);
            else state.selectedRuns.delete(chk.value);
            updateRunActions();
          });
        });
        container.querySelectorAll(".load-run-btn").forEach(btn => {
          onAction(btn, "click", async () => {
            await callTool("manage_runs", { operation: "load", runId: btn.dataset.runId }, "正在打开这次检索…", btn);
            switchTab("results");
          });
        });
        if (focusedRun) {
          const row = [...container.querySelectorAll(".run-item-card")].find(el => el.dataset.runId === focusedRun);
          (row?.querySelector("input, button") || manageRuns).focus({ preventScroll: true });
        }
      }
