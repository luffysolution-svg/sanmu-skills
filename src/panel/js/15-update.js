

      function sliceSignature(value) {
        try { return JSON.stringify(value); } catch { return null; }
      }

      function shouldRenderSlice(key, value, force = false) {
        const nextSig = sliceSignature(value);
        if (force || nextSig === null || state.renderSignatures[key] !== nextSig) {
          state.renderSignatures[key] = nextSig;
          return true;
        }
        return false;
      }

      function updatePanelData(data, refreshReader = false) {
        if (disposed || !data) return;
        data = PaperModel.normalizePanel(data); // Older hosts can still send the legacy shape.
        if (data.settings && !savingAppearance) {
          let palette = data.settings.uiPalette;
          if (!palette && data.settings.workspaceRoot) {
            try { palette = window.localStorage?.getItem(paletteCacheKey(data.settings)) || window.localStorage?.getItem("sanmu_ui_palette"); } catch {}
            palette ||= "warm-paper";
          }
          if (palette && palette !== (document.documentElement.dataset.palette || "warm-paper")) applyUiPalette(palette, false);
          applyLanguage(data.settings.uiLanguage);
        }
        captureDraftAndFocusState();
        const isFirstLoad = !state.panelData;
        if (state.panelData?.activeRun?.runId !== data.activeRun?.runId) {
          stopLookup();
          state.expandAllAbstracts = false;
          state.expandedAbstracts.clear();
          state.collapsedAbstracts.clear();
          state.selectedPapers.clear();
          state.resultKeyword = "";
          state.resultFilter = "all";
          state.resultSort = "default";
        }
        state.panelData = data;
        const existingRuns = new Set((data.recentRuns || []).map((r) => r.runId));
        state.selectedRuns = new Set([...state.selectedRuns].filter((id) => existingRuns.has(id)));
        if (data.runLineage && typeof data.runLineage === "object") {
          for (const [childId, origin] of Object.entries(data.runLineage)) {
            if (origin?.parentId && (!existingRuns.size || existingRuns.has(childId))) {
              state.runOrigins.set(childId, origin);
            }
          }
        }
        if (!state.navSwitching) {
          const currentId = state.navStack[state.navIndex];
          state.navStack = state.navStack.filter((id) => existingRuns.has(id) || id === data.activeRun?.runId);
          state.navIndex = state.navStack.indexOf(currentId);
        }

        // Sync inlineSubRuns paper states with latest basket & evidenceMap
        const basketByKey = new Map((data.basket || []).map((bp) => [bp.paper_key, bp]));
        const evidenceMap = data.evidenceMap || {};
        const pluginImportsSet = new Set(data.zoteroImports || []);
        for (const [key, entry] of state.inlineSubRuns) {
          if (existingRuns.size === 0 || (entry.bundle?.runId && !existingRuns.has(entry.bundle.runId))) {
            state.inlineSubRuns.delete(key);
            state.inlineSubRunVersion += 1;
            continue;
          }
          if (Array.isArray(entry.bundle?.papers)) {
            entry.bundle.papers = entry.bundle.papers.map((sp) => {
              const pk = sp.paper_key;
              const ev = evidenceMap[pk] || {};
              const enriched = ev.enriched || {};
              const basketHit = basketByKey.get(pk);
              const nextAbs = enriched.abstract || basketHit?.abstract || sp.abstract || null;
              const nextPdf = ev.pdfPath || basketHit?.local_pdf_path || sp.local_pdf_path || null;
              const nextStage =
                ev.stage ||
                basketHit?.handoff_stage ||
                (nextPdf && sp.handoff_stage !== "read" && sp.handoff_stage !== "identity_checked" && sp.handoff_stage !== "excluded"
                  ? "file_obtained"
                  : sp.handoff_stage || "discovered");
              const wasUndone =
                ev.zoteroUndoneKey &&
                (sp.zotero_match?.itemKey === ev.zoteroUndoneKey || ev.zoteroMatch?.itemKey === ev.zoteroUndoneKey);
              const baseZ = wasUndone ? null : ev.zoteroMatch || basketHit?.zotero_match || sp.zotero_match || null;
              const nextZ = baseZ
                ? {
                    ...baseZ,
                    createdByPlugin: Boolean(baseZ.itemKey && (pluginImportsSet.has(baseZ.itemKey) || baseZ.createdByPlugin === true))
                  }
                : null;
              return {
                ...sp,
                ...enriched,
                abstract: nextAbs,
                abstract_available: Boolean(nextAbs),
                local_pdf_path: nextPdf,
                in_basket: basketByKey.has(pk),
                handoff_stage: nextStage,
                handoff_stage_label: STAGE_LABELS_MAP[nextStage] || nextStage,
                screening_basis: ev.basis || sp.screening_basis,
                screening_reason: ev.reason ?? sp.screening_reason ?? "",
                user_tags: Array.isArray(ev.user_tags) ? ev.user_tags : basketHit?.user_tags || sp.user_tags || [],
                user_note: ev.user_note !== undefined ? ev.user_note : basketHit?.user_note ?? sp.user_note ?? "",
                ...(ev.epmc_saved_dir || sp.epmc_saved_dir ? { epmc_saved_dir: ev.epmc_saved_dir || sp.epmc_saved_dir } : {}),
                ...(Array.isArray(ev.epmc_suppl_files) ? { epmc_suppl_files: ev.epmc_suppl_files } : {}),
                ...(ev.doc2md_out_dir || sp.doc2md_out_dir ? { doc2md_out_dir: ev.doc2md_out_dir || sp.doc2md_out_dir } : {}),
                ...(ev.doc2md_md_path || sp.doc2md_md_path ? { doc2md_md_path: ev.doc2md_md_path || sp.doc2md_md_path } : {}),
                ...(ev.doc2md_si_out_dir || sp.doc2md_si_out_dir ? { doc2md_si_out_dir: ev.doc2md_si_out_dir || sp.doc2md_si_out_dir } : {}),
                ...(ev.doc2md_job_id || sp.doc2md_job_id ? { doc2md_job_id: ev.doc2md_job_id || sp.doc2md_job_id } : {}),
                ...(ev.sciverse_saved_dir || sp.sciverse_saved_dir ? { sciverse_saved_dir: ev.sciverse_saved_dir || sp.sciverse_saved_dir } : {}),
                ...(Array.isArray(ev.sciverse_figure_files) ? { sciverse_figure_files: ev.sciverse_figure_files } : {}),
                ...(ev.sciverse_excerpt_path || sp.sciverse_excerpt_path ? { sciverse_excerpt_path: ev.sciverse_excerpt_path || sp.sciverse_excerpt_path } : {}),
                ...(ev.sciverse_materials_path || sp.sciverse_materials_path ? { sciverse_materials_path: ev.sciverse_materials_path || sp.sciverse_materials_path } : {}),
                zotero_match: nextZ
              };
            });
          }
        }

        if (shouldRenderSlice("settings", [data.configStatus, data.settings, data.lastZoteroImport], isFirstLoad)) {
          state.renderStats.settings += 1;
          renderSettings(data);
        }
        if (shouldRenderSlice("activeRun", [
          data.activeRun, data.recentRuns, data.runNavHistory, data.runLineage, data.evidenceMap,
          data.configStatus?.zotero_local, [...state.runOrigins.entries()], state.inlineSubRunVersion
        ], isFirstLoad)) {
          state.renderStats.activeRun += 1;
          renderActiveRun(data.activeRun);
        }
        const graphKey = data.graphData?.nodes?.length
          ? [data.graphData, data.evidenceMap]
          : [data.graphData, data.activeRun, data.basket, data.evidenceMap];
        if (shouldRenderSlice("graph", graphKey, isFirstLoad)) {
          state.renderStats.graph += 1;
          renderRelationshipGraph(data);
        }
        if (shouldRenderSlice("basket", [
          data.basket, data.citationsPreview, data.evidenceMap,
          data.configStatus?.zotero_local, state.inlineSubRunVersion
        ], isFirstLoad)) {
          state.renderStats.basket += 1;
          renderBasket(data);
        }
        if (shouldRenderSlice("runs", [data.recentRuns, data.activeRun?.runId, data.runNavHistory], isFirstLoad)) {
          state.renderStats.runs += 1;
          renderRunsManager(data);
        }
        if (shouldRenderSlice("doc2md", [
          data.doc2mdJobs, data.settings?.zoteroCollections, data.configStatus?.mineru_api_token,
          data.configStatus?.zotero_local,
          state.doc2mdSourceMode === "papers" ? [data.activeRun?.papers, data.basket] : null
        ], isFirstLoad)) {
          state.renderStats.doc2md += 1;
          renderDoc2mdTab(data);
        }
        const current = detailReturn?.paper;
        if (refreshReader && current?.paper_key && !activeLookup) {
          const next = findUpdatedPaper(current.paper_key);
          if (next && JSON.stringify(next) !== JSON.stringify(current)) {
            const focused = document.activeElement;
            const selection = [focused?.selectionStart, focused?.selectionEnd];
            inspectPaper(next);
            if (focused?.id && selection[0] != null) {
              document.getElementById(focused.id)?.setSelectionRange?.(...selection);
            }
          }
        }
        if (isFirstLoad && data.settings) {
          if (data.settings.doc2mdSubdir) {
            document.getElementById("doc2mdSaveDirInput").value = data.settings.doc2mdSubdir;
            updateDoc2mdOutputPreview();
          }
          if (Array.isArray(data.settings.defaultSources) && data.settings.defaultSources.length) {
            document.querySelectorAll(".src-chk").forEach((chk) => {
              chk.checked = data.settings.defaultSources.includes(chk.value);
            });
          }
          const dl = Number(data.settings.defaultLimit);
          if (Number.isInteger(dl) && dl >= 1 && dl <= 20) {
            const qLim = document.getElementById("qSearchLimit");
            if (qLim) qLim.value = String(dl);
          }
        }
      }
