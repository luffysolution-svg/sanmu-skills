      // =========================================================================
      // 2. UI Helpers, Banner & View Navigation
      // =========================================================================
      const { esc } = PaperView;

      let bannerTimer;
      const banner = document.getElementById("bannerBox");
      function scheduleDismissal() {
        clearTimeout(bannerTimer);
        if (banner.classList.contains("success") && !bannerOpenPath && !bannerUndoZotero &&
            !banner.matches?.(":hover, :focus-within, .hidden")) {
          bannerTimer = setTimeout(hideBanner, 7000);
        }
      }
      banner.addEventListener("pointerenter", () => clearTimeout(bannerTimer));
      banner.addEventListener("focusin", () => clearTimeout(bannerTimer));
      banner.addEventListener("pointerleave", scheduleDismissal);
      banner.addEventListener("focusout", scheduleDismissal);

      function showBanner(msg, kind = "info", actionPath = null, actionLabel = "打开", undoZoteroInfo = null) {
        const box = document.getElementById("bannerBox");
        const txt = document.getElementById("bannerText");
        const actBtn = document.getElementById("btnBannerOpenAction");
        const undoBtn = document.getElementById("btnBannerUndoZotero");
        txt.textContent = msg;
        box.className = `notice ${kind}`;
        box.setAttribute("role", kind === "error" ? "alert" : "status");
        bannerOpenPath = actionPath;
        bannerUndoZotero = undoZoteroInfo;
        if (actionPath) {
          actBtn.textContent = actionLabel;
          actBtn.classList.remove("hidden");
        } else {
          actBtn.classList.add("hidden");
        }
        if (undoZoteroInfo?.itemKey) {
          undoBtn.classList.remove("hidden");
        } else {
          undoBtn.classList.add("hidden");
        }
        box.classList.remove("hidden");
        scheduleDismissal();
      }

      function hideBanner() {
        clearTimeout(bannerTimer);
        document.getElementById("bannerBox").classList.add("hidden");
        bannerOpenPath = null;
        bannerUndoZotero = null;
      }

      function canUndoZoteroImport(paper) {
        const match = paper?.zotero_match;
        return Boolean(match?.matched && match.itemKey && match.createdByPlugin === true);
      }

      function findUpdatedPaper(paperKey, fallbackPaper = null) {
        if (!paperKey) return fallbackPaper;
        const allSources = [
          ...(state.panelData?.activeRun?.papers || []),
          ...(state.panelData?.basket || []),
          ...[...state.inlineSubRuns.values()].flatMap((entry) => entry.bundle?.papers || []),
          ...(state.panelData?.activeRun?.results || []).map((r) => r.candidate_paper).filter(Boolean),
          ...(state.panelData?.graphData?.nodes || []).map((n) => n.paper).filter(Boolean)
        ];
        return allSources.find((p) => p?.paper_key === paperKey) || fallbackPaper;
      }

      async function executeUndoZoteroImport(itemKey, paperKey = null, triggerBtn = null) {
        if (!itemKey) return;
        const papers = [
          ...(state.panelData?.activeRun?.papers || []),
          ...(state.panelData?.activeRun?.results || []).map((r) => r.candidate_paper),
          ...(state.panelData?.basket || []),
          ...(state.panelData?.graphData?.nodes || []).map((n) => n.paper),
          ...[...state.inlineSubRuns.values()].flatMap((entry) => entry.bundle?.papers || [])
        ];
        if (state.panelData?.lastZoteroImport?.itemKey !== itemKey &&
            !papers.some((p) => p?.zotero_match?.itemKey === itemKey && canUndoZoteroImport(p))) {
          throw new Error("仅可撤销由本插件创建的 Zotero 导入记录。");
        }
        if (!await confirmAction("撤销 Zotero 导入？", `将从本机 Zotero 移除本插件创建的条目 ${itemKey}。`, "撤销导入")) return;
        const res = await callTool(
          "manage_basket",
          {
            action: "undo_zotero_save",
            zoteroItemKey: itemKey,
            paperKey: paperKey || undefined
          },
          `正在从本机 Zotero 撤销并移除条目 (${itemKey})...`,
          triggerBtn
        );
        if (res?.zoteroUndoResult?.deleted) {
          showBanner(`已成功撤销导入，条目 (${itemKey}) 已从本机 Zotero 移除。`, "info");
        }
        return res;
      }

      document.getElementById("btnDismissBanner").addEventListener("click", hideBanner);
      document.getElementById("btnBannerOpenAction").addEventListener("click", () => {
        if (!bannerOpenPath) return;
        const label = document.getElementById("btnBannerOpenAction")?.textContent || "";
        const fn = label.includes("文件位置") ? revealLocalPathInSystem : openLocalPathInSystem;
        fn(bannerOpenPath, "local").catch(reportActionError);
      });
      onAction(document.getElementById("btnBannerUndoZotero"), "click", async (e) => {
        if (bannerUndoZotero?.itemKey) {
          const info = { ...bannerUndoZotero };
          await executeUndoZoteroImport(info.itemKey, info.paperKey, e.currentTarget);
        }
      });
      onAction(document.getElementById("btnGlobalUndoZotero"), "click", async (e) => {
        const lastImp = state.panelData?.lastZoteroImport;
        if (lastImp?.itemKey) {
          await executeUndoZoteroImport(lastImp.itemKey, lastImp.paperKey, e.currentTarget);
        }
      });

      // Quick Open Download Directory Event
      onAction(document.getElementById("btnOpenSaveDir"), "click", async () => {
        const dirVal = getChosenSaveDir();
        await callTool("read_run_file", {
          runId: "__custom_dir__",
          relativePath: dirVal,
          openInSystem: true
        });
      });

      let detailReturn = null;

      function openDetailView(kindLabel, title, bodyHtml, afterMount, identity = title) {
        stopLookup();
        // Keep one return point for the list, even when following a reference inside a detail.
        const changed = !detailReturn || detailReturn.kind !== kindLabel || detailReturn.identity !== identity;
        if (!detailReturn) detailReturn = { origin: document.activeElement, scroll: window.scrollY };
        if (changed) detailReturn.section = "read";
        detailReturn.paper = null;
        detailReturn.kind = kindLabel;
        detailReturn.identity = identity;
        document.getElementById("readerQueue").innerHTML = "";
        const focusId = document.activeElement?.id;
        const backBtn = document.getElementById("btnBackToList");
        if (backBtn) {
          const backLabels = {
            graph: "← 返回关系图谱",
            basket: "← 返回收藏篮",
            runs: "← 返回搜索历史",
            doc2md: "← 返回文档解析",
            search: "← 返回检索发现",
            results: "← 返回结果列表"
          };
          backBtn.textContent = backLabels[state.activeTab] || "← 返回结果列表";
        }
        document.getElementById("detailKindBadge").textContent = kindLabel === "论文详情" ? "" : kindLabel;
        document.getElementById("detailTitle").textContent = title || "详细信息";
        const bodyEl = document.getElementById("detailBody");
        bodyEl.innerHTML = bodyHtml;
        document.getElementById("mainViewContainer").classList.add("hidden");
        document.getElementById("detailViewContainer").classList.remove("hidden");
        if (changed) {
          window.scrollTo({ top: 0 });
          backBtn?.focus({ preventScroll: true });
        } else if (focusId) {
          document.getElementById(focusId)?.focus({ preventScroll: true });
        }
        stopGraphPhysics();
        if (typeof afterMount === "function") afterMount(bodyEl);
      }

      function closeDetailView() {
        stopLookup();
        document.getElementById("detailViewContainer").classList.add("hidden");
        document.getElementById("mainViewContainer").classList.remove("hidden");
        if (detailReturn) {
          const { origin, scroll } = detailReturn;
          detailReturn = null;
          let target = origin;
          if (!origin?.isConnected || origin === document.body) {
            const row = origin?.closest?.(".batch-paper, .paper-card");
            const selector = row?.classList.contains("batch-paper") ? ".batch-paper" : ".paper-card";
            const replacement = row?.dataset.paperKey && [...document.querySelectorAll(`#tab-${state.activeTab} ${selector}`)]
              .find(el => el.dataset.paperKey === row.dataset.paperKey);
            target = replacement?.querySelector(".paper-title button") || replacement || document.querySelector(".tab-btn.active");
          }
          target?.focus({ preventScroll: true });
          window.scrollTo({ top: scroll });
        }
        if (state.activeTab === "graph") startGraphPhysics(0.2);
      }

      document.getElementById("btnBackToList").addEventListener("click", closeDetailView);
      window.addEventListener("keydown", (e) => {
        if (confirmDialog.open || shortcutDialog.open || e.isComposing || e.defaultPrevented) return;
        if (e.key === "Escape") {
          const layer = document.activeElement?.closest?.("details[open]");
          if (layer && !layer.closest("#configPanel")) {
            layer.open = false;
            layer.querySelector("summary")?.focus();
            e.preventDefault();
            return;
          }
        }
        if (e.key === "Escape" && !document.getElementById("configPanel").classList.contains("hidden")) {
          setConfigOpen(false);
          return;
        }
        if (e.key === "Escape") {
          const preview = document.querySelector("#detailBody .reader-page:not(.hidden) .excerpt-btn[aria-expanded=true]");
          if (detailReturn && preview) {
            preview.click();
            preview.focus();
            return;
          }
        }
        if (e.key === "Escape" && !document.getElementById("detailViewContainer").classList.contains("hidden")) {
          closeDetailView();
        }
      });

      function switchTab(tabId) {
        const changed = tabId !== state.activeTab;
        detailReturn = null;
        closeDetailView();
        state.activeTab = tabId;
        document.querySelectorAll(".tab-btn").forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.tab === tabId);
          btn.setAttribute("aria-pressed", String(btn.dataset.tab === tabId));
        });
        document.querySelectorAll(".tab-pane").forEach((pane) => {
          pane.classList.toggle("hidden", pane.id !== `tab-${tabId}`);
        });
        if (changed) {
          window.scrollTo({ top: 0 });
          document.querySelector(".tab-btn.active")?.focus({ preventScroll: true });
        }
        if (tabId === "graph") startGraphPhysics(0.45);
        else stopGraphPhysics();
      }

      function switchSearchMode(mode) {
        state.searchMode = mode;
        document.querySelectorAll("#searchModeBar .mode-chip").forEach((chip) => {
          if (chip.dataset.mode === mode) document.getElementById("currentMode").textContent = chip.textContent.trim();
          chip.classList.toggle("active", chip.dataset.mode === mode);
          chip.setAttribute("aria-pressed", String(chip.dataset.mode === mode));
        });
        document.querySelectorAll(".mode-form").forEach((form) => {
          form.classList.toggle("hidden", form.id !== `form-${mode}`);
        });
        if (mode === "serper") updateExtChannelHint();
      }

      function bindEnterKey(inputEl, buttonEl) {
        if (!inputEl || !buttonEl) return;
        inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            buttonEl.click();
          }
        });
      }

      function isDirectPaperIdentifier(raw) {
        const s = normalizeDirectId(raw);
        return /^(?:10\.\d{4,9}\/\S+|(?:arxiv|pmid|pmcid|s2|semantic-scholar|corpusid):\S+|openalex:W\d+|PMC\d+)$/i.test(s);
      }

      function normalizeDirectId(raw) {
        let s = String(raw || "").trim().replace(/^doi:\s*/i, "");
        s = s.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
        const pubDoiUrl = s.match(/^https?:\/\/[^/\s]+\/(?:.+?\/)?doi\/(?:(?:abs|abstract|full|pdf|epdf|pdfdirect)\/)?(10\.\d{4,9}\/[^?#\s]+)(?:[?#].*)?$/i);
        if (pubDoiUrl) {
          s = pubDoiUrl[1]
            .replace(/\/(?:full|pdf|epdf|pdfdirect|abs|abstract|html|meta|suppl)(?:\/.*)?$/i, "")
            .replace(/^(10\.1021\/[^/\s]+)\/\d{5,}$/i, "$1");
        }
        const arxivUrl = s.match(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^?#]+)(?:[?#].*)?$/i);
        if (arxivUrl) s = `arxiv:${arxivUrl[1].replace(/\.pdf$/i, "")}`;
        const pmidUrl = s.match(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?(?:[?#].*)?$/i);
        if (pmidUrl) s = `pmid:${pmidUrl[1]}`;
        const pmcidUrl = s.match(/^https?:\/\/(?:pmc|www)\.ncbi\.nlm\.nih\.gov\/(?:pmc\/)?articles\/(PMC\d+)\/?(?:[?#].*)?$/i);
        if (pmcidUrl) s = pmcidUrl[1].toUpperCase();
        s = s.replace(/^https?:\/\/openalex\.org\/(W\d+)\/?$/i, "openalex:$1");
        if (/^W\d+$/i.test(s)) return `openalex:${s.toUpperCase()}`;
        if (/^\d{4}\.\d{4,5}(v\d+)?$/i.test(s)) return `arxiv:${s}`;
        if (/^\d{6,10}$/.test(s)) return `pmid:${s}`;
        return s;
      }

      function focusInvalidField(field) {
        if (field?.closest("#queryFilters") && filterToggle.getAttribute("aria-expanded") !== "true") filterToggle.click();
        const group = field?.closest("details");
        if (group) group.open = true;
        field?.focus();
        field?.scrollIntoView?.({ block: "center" });
      }

      function readIntegerInput(id, label, fallback, min, max) {
        const value = document.getElementById(id).value.trim();
        if (!value) return fallback;
        const number = Number(value);
        if (!Number.isInteger(number) || number < min || number > max) {
          focusInvalidField(document.getElementById(id));
          throw new Error(`${label}必须是 ${min} 至 ${max} 的整数。`);
        }
        return number;
      }

      function readYearInput(id) {
        return readIntegerInput(id, "年份", undefined, 1000, 9999);
      }

      function readLimitInput(id) {
        return readIntegerInput(id, "返回条数", 10, 1, 20);
      }

      const relatedLabels = { references: "参考文献", citations: "施引文献", recommendations: "相似文献" };

      async function lookupWorks(btn, name, args, label, paper, render = null) {
        const lookup = { label, title: paper?.title, key: paper?.paper_key, seedId: paper?.resolvable_seed_id || args.id || "" };
        const scope = btn.closest(".tab-pane") || btn.closest("#detailBody");
        const nested = btn.closest(".inline-subrun-drawer");
        const sc = await callTool(name, { ...args, preserveActiveRun: true }, "", btn, lookup);
        if (!sc || activeLookup !== lookup) return;
        stopLookup();
        if (render) {
          render(sc.subRun, label);
          if (lookup.follow) revealLookup(document.getElementById("drwInlineRelatedMount"));
        } else if (!paper) {
          startGraphPhysics(0.95);
          showBanner(`已将 ${sc.subRun.papers?.length || 0} 篇文献加入图谱`, "success");
        } else if (lookup.follow) {
          const target = [...(scope?.querySelectorAll("[data-sub-parent]") || [])].find(el => el.dataset.subParent === lookup.key);
          if (target && scope.id !== "detailBody") revealLookup(target);
          else if (nested) {
            inspectPaper(paper);
            document.querySelector('[data-reader="related"]')?.click();
            revealLookup(document.getElementById("drwInlineRelatedMount"));
          }
        }
      }

      function lookupRelated(btn, paper, render) {
        const id = paper?.resolvable_seed_id || btn.dataset.id;
        const relation = btn.dataset.rel || "references";
        if (id) return lookupWorks(btn, "explore_related", { id, relation, limit: paper ? 12 : 10 },
          relatedLabels[relation] || "关联文献", paper, render);
      }

      function lookupCandidate(btn, paper, render) {
        const provider = btn.dataset.prov || "openalex";
        const google = provider === "google-scholar";
        const args = google
          ? { mode: "gs-author", id: btn.dataset.id, limit: 10 }
          : { provider, authorId: btn.dataset.id, query: btn.dataset.name || undefined, limit: 10 };
        return lookupWorks(btn, google ? "search_ai4scholar" : "search_author", args,
          `${btn.dataset.name || btn.dataset.id} 的作品`, paper, render);
      }

      function lookupAuthor(btn, paper, author, render) {
        const ids = author?.identifiers;
        const provider = btn.dataset.prov || (!ids?.openalex?.[0] && ids?.semantic_scholar?.[0] ? "semantic-scholar" : "openalex");
        const authorId = provider === "openalex" ? ids?.openalex?.[0] : ids?.semantic_scholar?.[0];
        const args = {
          provider, authorId: authorId || undefined, query: author.name || undefined,
          fromPaper: paper.resolvable_seed_id || undefined, limit: 10
        };
        return lookupWorks(btn, "search_author", args, `${author.name || "作者"} 的作品`, paper, render);
      }
