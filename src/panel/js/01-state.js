      // =========================================================================
      // 1. MCP App Host Bridge
      // =========================================================================
      const origGetElementById = document.getElementById.bind(document);
      document.getElementById = (id) => {
        if (id === "paperSortSelect") return origGetElementById("paperSortSelect") || origGetElementById("selResultSort");
        if (id === "form-topic") return origGetElementById("form-topic") || origGetElementById("form-search");
        return origGetElementById(id);
      };
      let rpcId = 1;
      const pendingRpc = new Map();
      let hostInitialized = false;
      let initPromise = null;
      let bannerOpenPath = null;
      let bannerUndoZotero = null;
      let hostOrigin = null;
      let disposed = false;
      let toolQueue = Promise.resolve();
      let pendingToolCount = 0;
      const actionErrors = new WeakSet();
      const RPC_TIMEOUT_MS = 300000;

      const STAGE_LABELS_MAP = STAGE_LABELS;

      const state = {
        activeTab: "search",
        searchMode: "search",
        citeFormat: "gbt7714",
        panelData: null,
        selectedRuns: new Set(),
        selectedPapers: new Set(),
        expandedAbstracts: new Set(),
        collapsedAbstracts: new Set(),
        expandAllAbstracts: false,
        resultSort: "default",
        resultFilter: "all",
        resultKeyword: "",
        basketTagFilter: "",
        inlineSubRuns: new Map(),
        runOrigins: new Map(),
        navStack: [],
        navIndex: -1,
        navSwitching: false,
        graphLayout: "force",
        graphSelectedNodeId: null,
        graphZoom: { k: 1, x: 0, y: 0 },
        timelineYearFilter: null,
        timelineSortOrder: "asc",
        doc2mdSourceMode: "local",
        doc2mdBoundMeta: null,
        doc2mdBoundPaperKey: null,
        doc2mdBoundZoteroKey: null,
        doc2mdPollTimer: null,
        draftNotesByPaperKey: new Map(),
        draftTagsByPaperKey: new Map(),
        activeDraftFocus: null,
        busy: false
      };

      let isRebuildingPaperList = false;
      const savingDrafts = new Map();

      function captureDraftAndFocusState() {
        const activeEl = document.activeElement;
        for (const inp of document.querySelectorAll(".inline-note-input, .inline-tags-input")) {
          const pk = inp.dataset?.paperKey || inp.getAttribute("data-paper-key");
          if (!pk) continue;
          const isTags = inp.classList.contains("inline-tags-input");
          const committedVal = inp.dataset?.committedValue ?? inp.getAttribute("data-committed-value") ?? "";
          const isFocused = inp === activeEl || inp.focused === true;
          if (isFocused) {
            state.activeDraftFocus = {
              paperKey: pk,
              isTags,
              inBasket: Boolean(inp.closest("#basketListContainer")),
              selectionStart: typeof inp.selectionStart === "number" ? inp.selectionStart : null,
              selectionEnd: typeof inp.selectionEnd === "number" ? inp.selectionEnd : null
            };
          }
          if (inp.value !== committedVal || isFocused) {
            if (isTags) state.draftTagsByPaperKey.set(pk, inp.value);
            else state.draftNotesByPaperKey.set(pk, inp.value);
          }
        }
      }

      function restoreDraftFocusState() {
        const focusInfo = state.activeDraftFocus;
        if (!focusInfo?.paperKey) return;
        const cls = focusInfo.isTags ? ".inline-tags-input" : ".inline-note-input";
        const scope = focusInfo.inBasket
          ? document.getElementById("basketListContainer") || document
          : document.getElementById("mainPapersList") || document;
        const candidates = [...scope.querySelectorAll(cls)];
        const targetInp = candidates.find(
          (el) => (el.dataset?.paperKey || el.getAttribute("data-paper-key")) === focusInfo.paperKey
        );
        if (targetInp) {
          targetInp.focus({ preventScroll: true });
          if (
            typeof targetInp.setSelectionRange === "function" &&
            focusInfo.selectionStart !== null &&
            focusInfo.selectionEnd !== null
          ) {
            try {
              targetInp.setSelectionRange(focusInfo.selectionStart, focusInfo.selectionEnd);
            } catch {}
          }
        }
      }

      function isAbstractExpanded(paperKey) {
        if (!paperKey) return false;
        if (state.expandAllAbstracts) {
          return !state.collapsedAbstracts.has(paperKey);
        }
        return state.expandedAbstracts.has(paperKey);
      }

      function toggleAbstractExpanded(paperKey) {
        if (!paperKey) return false;
        const currentlyExpanded = isAbstractExpanded(paperKey);
        if (currentlyExpanded) {
          state.expandedAbstracts.delete(paperKey);
          if (state.expandAllAbstracts) state.collapsedAbstracts.add(paperKey);
        } else {
          state.collapsedAbstracts.delete(paperKey);
          state.expandedAbstracts.add(paperKey);
        }
        return isAbstractExpanded(paperKey);
      }

      function getChosenSaveDir() {
        const val = document.getElementById("globalSaveDirInput")?.value?.trim();
        return val || state.panelData?.settings?.exportSubdir || "00-收件箱-待整理/文献检索";
      }

      function getChosenZoteroCol() {
        return document.getElementById("globalZoteroColSelect")?.value || "";
      }

      function safeJournalStr(paper) {
        if (!paper) return "";
        if (typeof paper.journal === "string" && paper.journal.trim()) return paper.journal.trim();
        if (paper.journal && typeof paper.journal === "object" && paper.journal.name) return String(paper.journal.name).trim();
        if (typeof paper.venue === "string" && paper.venue.trim()) return paper.venue.trim();
        return "";
      }

      function safeTldrStr(paper) {
        if (!paper?.tldr) return "";
        if (typeof paper.tldr === "string") return paper.tldr.trim();
        if (typeof paper.tldr === "object" && paper.tldr.text) return String(paper.tldr.text).trim();
        return "";
      }
