      function icon(name) {
        return `<svg class="ui-icon" aria-hidden="true"><use href="#ui-${name}"/></svg>`;
      }

      const { paperByline, paperFacts, paperNotices } = PaperView;

      function actionGroup(name, actions) {
        if (!actions.trim()) return "";
        return `<div class="task-group"><strong>${name}</strong><div class="task-items" data-lookup-anchor>${actions}</div></div>`;
      }

      function authorCandidateRows(candidates, key) {
        return candidates.map(c => `
                  <div class="source-row" data-lookup-anchor>
                    <div><strong>${esc(c.name)}</strong> ${esc(c.provider)} ${esc(c.author_id)}<br>${esc((c.affiliations || []).join("; "))}</div>
                    <button class="btn sm sub-cand-works-btn exec-btn" data-prov="${esc(c.provider)}" data-id="${esc(c.author_id)}" data-name="${esc(c.name)}" data-parent-key="${key}">查看代表作</button>
                  </div>`).join("");
      }

      function renderPaperCardHtml(p, isInsideSubDrawer = false, selectable = false) {
        const doi = p.identifiers?.doi?.[0] || "";
        const seedId = p.resolvable_seed_id || "";
        const tldrStr = safeTldrStr(p);
        const isExcluded = p.handoff_stage === "excluded";
        const [firstOaPdf, ...fallbackCands] = paperPdfUrls(p);
        const zMatch = p.zotero_match;
        const zOnline = Boolean(state.panelData?.configStatus?.zotero_local?.online);
        const key = esc(p.paper_key);
        const title = esc(p.title || "未命名论文");
        const abstract = String(p.abstract || "").trim();
        const isAbsExpanded = isAbstractExpanded(p.paper_key);
        const hasLongAbstract = abstract.length > 160;
        const committedTags = (p.user_tags || []).join(", ");
        const committedNote = p.user_note || "";
        const tags = state.draftTagsByPaperKey.get(p.paper_key) ?? committedTags;
        const note = state.draftNotesByPaperKey.get(p.paper_key) ?? committedNote;
        const editing = state.activeDraftFocus?.paperKey === p.paper_key;
        const diff = { added: "新增文献", changed: "题录更新", removed: "旧批次独有" }[p.diff_status];
        const extraFacts = [
          ...(p.venue_rank?.badges || []).filter(b => !/^(JCR|IF|CCF)\b/.test(b)).map(b => String(b).replace(/^🏆\s*/, "")),
          ...new Set((p.provenance || []).map(pr => pr.provider)),
          p.fwci != null && `FWCI ${p.fwci}`, p.sciverse_doc_id && "含SciVerse全文",
          p.sciverse_schema_id && "Paper Schema", p.sciverse_schema?.has_code && "含开源代码",
          p.sciverse_chunks?.length && `原文片段×${p.sciverse_chunks.length}`,
          !firstOaPdf && p.oa_locations?.length && "有开放获取页面", p.doc2md_out_dir && "已转 Markdown",
          zMatch?.matched && `Zotero 已收录 ${zMatch.collections?.[0] || ""}`
        ].filter(Boolean);
        const subEntry = !isInsideSubDrawer ? state.inlineSubRuns.get(p.paper_key) : null;
        let inlineSubHtml = "";
        if (subEntry?.bundle) {
          const { papers = [], run, runId } = subEntry.bundle;
          const candidates = run?.author_candidates || [];
          inlineSubHtml = `
            <section class="inline-subrun-drawer" data-sub-parent="${key}" data-origin-run="${esc(runId)}" onclick="event.stopPropagation()">
              <div class="inline-subrun-header">
                <strong>${esc(subEntry.label || "关联文献")}（${papers.length || candidates.length}）</strong>
                <div class="task-items">
                  <button class="btn sm sub-jump-graph-btn" data-seed-key="${key}">查看图谱</button>
                  <button class="btn sm sub-promote-main-btn" data-run-id="${esc(runId)}">在结果页打开</button>
                  <button class="btn sm sub-close-drawer-btn" data-parent-key="${key}">收起</button>
                </div>
              </div>
              ${papers.length
                ? `<div class="paper-list sub-papers-mount" data-parent-key="${key}">${papers.map(sp => renderPaperCardHtml(sp, true)).join("")}</div>`
                : candidates.length ? authorCandidateRows(candidates, key) : "没有找到相关文献。"}
            </section>`;
        }

        const relationTools = seedId ? [
          ["references", "参考文献"], ["citations", "施引文献"], ["recommendations", "相似论文"]
        ].map(([rel, label]) => `<button class="btn rel-quick-btn exec-btn" data-paper-key="${key}" data-id="${esc(seedId)}" data-rel="${rel}">${label}</button>`).join("") : "";
        const fileTools = `
          ${doi || p.url ? `<button class="btn open-doi-btn" data-url="${esc(doi ? "https://doi.org/" + doi : p.url)}">打开原文</button>` : ""}
          ${!p.local_pdf_path ? `<button class="btn claim-browser-pdf-btn exec-btn" data-doi="${esc(doi)}" data-title="${title}" data-year="${esc(p.year || "")}" data-key="${key}" title="从下载目录匹配并归档">导入已下载 PDF</button>` : ""}
          ${!p.local_pdf_path ? `<button class="btn pick-local-pdf-btn exec-btn" data-doi="${esc(doi)}" data-title="${title}" data-year="${esc(p.year || "")}" data-key="${key}" title="手动选择本地 PDF 归档关联">选择本地 PDF</button>` : ""}
          ${p.doc2md_out_dir ? `<button class="btn card-open-doc2md-btn" data-path="${esc(p.doc2md_md_path || p.doc2md_out_dir)}">预览解析稿</button>` : ""}
          ${p.local_pdf_path || zMatch?.matched || p.doc2md_out_dir || p.epmc_suppl_files?.length
            ? `<button class="btn card-to-doc2md-btn" data-paper-key="${key}">转为 Markdown</button>` : ""}
          ${hasDeepReadFiles(p) ? `<button class="btn deep-read-handoff-btn" data-paper-key="${key}">精读与复现评估</button>` : ""}`;
        const libraryTools = `
          ${zMatch?.matched ? `<button class="btn zotero-open-btn" data-zkey="${esc(zMatch.itemKey)}">在 Zotero 打开</button>
            ${canUndoZoteroImport(p) ? `<button class="btn danger zotero-undo-btn exec-btn" data-zkey="${esc(zMatch.itemKey)}" data-paper-key="${key}">撤销导入</button>` : ""}`
            : zOnline ? `<button class="btn zotero-save-btn exec-btn" data-paper-key="${key}">存入 Zotero${p.local_pdf_path ? "（含 PDF）" : ""}</button>` : ""}
          <button class="btn exclude-toggle-btn" data-paper-key="${key}">${isExcluded ? "恢复论文" : "排除论文"}</button>`;

        return `
          <article class="paper-card ${isExcluded && state.resultFilter !== "excluded" ? "excluded-card" : ""}" data-paper-key="${key}">
            <div class="paper-meta">
              ${paperFacts(p)}${paperNotices(p)}
              ${state.panelData?.evidenceMap?.[p.paper_key]?.readingNote ? "<span>已有精读笔记</span>" : ""}
              ${diff ? `<span title="${esc((p.diff_fields || []).join(", "))}">${esc(diff)}</span>` : ""}
              ${selectable ? `<label class="paper-choice" onclick="event.stopPropagation()">
                <input type="checkbox" class="paper-select-chk" data-paper-key="${key}" aria-label="选择论文 ${title}" ${state.selectedPapers.has(p.paper_key) ? "checked" : ""}>
              </label>` : ""}
            </div>
            <h3 class="paper-title"><button type="button">${title}</button></h3>
            ${p.authors?.length ? `<div class="author-list-row" data-lookup-anchor>${paperByline(p, true)}</div>` : ""}
            ${tldrStr ? `<p class="paper-keypoint">${esc(tldrStr)}</p>` : ""}
            ${abstract ? `<div class="snippet-wrap">
              <div class="snippet-box ${isAbsExpanded || !hasLongAbstract ? "expanded" : ""}">${esc(abstract)}</div>
            </div>` : ""}
            <div class="paper-tail" onclick="event.stopPropagation()">
              ${!abstract ? `<button class="btn enrich-abs-btn exec-btn" data-paper-key="${key}">补全摘要</button>`
                : hasLongAbstract ? `<button class="btn abs-toggle-link" data-abs-key="${key}" aria-expanded="${isAbsExpanded}">${isAbsExpanded ? "收起摘要" : "展开摘要"}</button>` : ""}
              ${p.local_pdf_path ? `<button class="btn card-open-local-pdf-btn" data-path="${esc(p.local_pdf_path)}">${icon("book-open")}打开 PDF</button>`
                : firstOaPdf ? `<button class="btn card-dl-pdf-btn exec-btn" data-url="${esc(firstOaPdf)}" data-fallbacks="${esc(JSON.stringify(fallbackCands))}" data-doi="${esc(doi)}" data-title="${title}" data-year="${esc(p.year || "")}" data-key="${key}">${icon("download")}下载 PDF</button>` : ""}
              <button class="btn basket-toggle-btn" data-paper-key="${key}" aria-pressed="${Boolean(p.in_basket)}">${icon("bookmark")}${p.in_basket ? "已收藏" : "收藏"}</button>
              <button class="btn" data-paper-tool="notes" aria-expanded="${editing}">${icon("notebook-pen")}${tags || note ? "查看批注" : "批注"}</button>
              <button class="btn" data-paper-tool="actions" aria-expanded="false">更多${icon("chevron-down")}</button>
            </div>
            <div class="paper-notes ${editing ? "" : "hidden"}" onclick="event.stopPropagation()">
              <div class="inline-note-tags-bar" data-paper-key="${key}">
                <label>课题标签<input type="text" class="inline-tags-input" data-paper-key="${key}" data-committed-value="${esc(committedTags)}" value="${esc(tags)}" placeholder="多个标签用逗号分隔"></label>
                <label>批注<input type="text" class="inline-note-input" data-paper-key="${key}" data-committed-value="${esc(committedNote)}" value="${esc(note)}" placeholder="按 Enter 或离开输入框保存"></label>
              </div>
            </div>
            <div class="more-actions hidden" onclick="event.stopPropagation()">
              ${actionGroup("拓展阅读", relationTools)}
              ${actionGroup("原文与文件", fileTools)}
              ${actionGroup("整理", libraryTools)}
              ${extraFacts.length ? `<div class="extra-facts">${esc(extraFacts.join("　"))}</div>` : ""}
            </div>
            ${inlineSubHtml}
          </article>`;
      }

      function renderRawResultCardHtml(item, i) {
        const title = item.title || item.id || `检索条目 #${i + 1}`;
        const url = item.link || item.url || "";
        const pdfUrl = item.pdfUrl || "";
        const dois = item.extracted_dois || [];
        const candPaper = item.candidate_paper;
        const inBasket = Boolean(candPaper?.in_basket);
        const localPdf = candPaper?.local_pdf_path || "";
        const fullAbstract = candPaper?.abstract && candPaper.abstract !== item.snippet ? candPaper.abstract : "";
        const zMatch = candPaper?.zotero_match;
        const zOnline = Boolean(state.panelData?.configStatus?.zotero_local?.online);
        const isPatent = item.serper_type === "patents" || Boolean(item.publicationNumber);
        const pKey = candPaper?.paper_key || `raw-${i}`;
        const isAbsExpanded = isAbstractExpanded(pKey);

        return `
          <div class="paper-card raw-item-card" data-idx="${i}">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap: var(--space-2);">
              <h4 class="paper-title">${i + 1}. ${esc(title)}</h4>
              <span class="pill info static" style="flex-shrink:0;">${isPatent ? "专利" : item.serper_type === "scholar" ? "谷歌学术" : "检索条目"}</span>
            </div>
            <div class="paper-meta">
              ${item.year ? `<span class="pill static">${esc(item.year)}</span>` : ""}
              ${item.publicationNumber ? `<span class="pill purple static">${esc(item.publicationNumber)}</span>` : ""}
              ${item.publicationInfo ? `<span>${esc(item.publicationInfo)}</span>` : ""}
              ${item.inventor ? `<span>发明人: ${esc(item.inventor)}</span>` : ""}
              ${item.assignee ? `<span>${esc(item.assignee)}</span>` : ""}
              ${item.citedBy !== undefined ? `<span class="pill info static">被引 ${esc(item.citedBy)}</span>` : ""}
              ${localPdf ? `<span class="pill ok static">已存PDF</span>` : pdfUrl ? `<span class="pill ok static">含PDF直链</span>` : ""}
              ${zMatch?.matched ? `<span class="pill ok static">Zotero已收录</span>` : ""}
              ${dois.map((d) => `<span class="pill ok static">DOI: ${esc(d)}</span>`).join("")}
            </div>
            ${
              fullAbstract
                ? `<div onclick="event.stopPropagation();">
                    <div class="snippet-box ${isAbsExpanded ? "expanded" : ""}"><strong>已补全完整摘要:</strong> ${esc(fullAbstract)}</div>
                    <button type="button" class="abs-toggle-link" data-abs-key="${esc(pKey)}" aria-expanded="${isAbsExpanded}">${isAbsExpanded ? "▴ 收起摘要" : "▾ 展开完整摘要"}</button>
                  </div>`
                : item.snippet || item.text
                  ? `<div class="snippet-box">${esc(item.snippet || item.text)}</div>`
                  : ""
            }
            <div class="action-bar" onclick="event.stopPropagation();">
              ${candPaper ? `<button class="btn sm raw-basket-btn ${inBasket ? "success" : "primary"}" data-idx="${i}">${inBasket ? "已收藏" : "收藏"}</button>` : ""}
              ${
                zMatch?.matched
                  ? `<button class="btn sm success zotero-open-btn" data-zkey="${esc(zMatch.itemKey)}">Zotero定位</button>
                     ${zMatch?.createdByPlugin === true ? `<button class="btn sm danger zotero-undo-btn exec-btn" data-zkey="${esc(zMatch.itemKey)}" data-paper-key="${esc(pKey)}" title="撤销由本插件创建的导入条目">撤销导入</button>` : ""}`
                  : zOnline && candPaper
                    ? `<button class="btn sm raw-zotero-save-btn exec-btn" data-idx="${i}">存入 Zotero</button>`
                    : ""
              }
              ${candPaper && !isPatent && !fullAbstract ? `<button class="btn sm raw-enrich-abs-btn exec-btn" data-idx="${i}" title="跨源检索补全完整摘要、DOI 与标准题录">补全完整摘要</button>` : ""}
              ${localPdf ? `<button class="btn sm success card-open-local-pdf-btn" data-path="${esc(localPdf)}">打开PDF</button>` : pdfUrl ? `<button class="btn sm success raw-dl-pdf-btn exec-btn" data-idx="${i}">下载PDF</button>` : ""}
              ${dois.map((d) => `<button class="btn sm raw-to-lookup-btn exec-btn" data-doi="${esc(d)}">精确核验</button>`).join("")}
              ${url ? `<button class="btn sm raw-url-btn" data-url="${esc(url)}">打开网页</button>` : ""}
            </div>
          </div>
        `;
      }

      function draftFields(pk, isTags) {
        const fields = [...document.querySelectorAll(isTags ? ".inline-tags-input" : ".inline-note-input")]
          .filter(field => field.dataset.paperKey === pk);
        if (detailReturn?.paper?.paper_key === pk) {
          const detail = document.getElementById(isTags ? "drwUserTagsInput" : "drwUserNoteInput");
          if (detail) fields.push(detail);
        }
        return fields;
      }

      function editDraft(pk, isTags, input) {
        const drafts = isTags ? state.draftTagsByPaperKey : state.draftNotesByPaperKey;
        drafts.set(pk, input.value);
        for (const field of draftFields(pk, isTags)) {
          if (field !== input) field.value = input.value;
        }
      }

      async function savePaperNotes(p, tagsEl, noteEl) {
        const pk = p.paper_key;
        const nextTags = (tagsEl ? tagsEl.value : (p.user_tags || []).join(","))
          .split(/[,，;；]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const nextNote = noteEl ? noteEl.value.trim() : (p.user_note || "");
        const signature = JSON.stringify([nextTags, nextNote]);
        if (savingDrafts.get(pk)?.signature === signature || (!savingDrafts.has(pk)
          && signature === JSON.stringify([p.user_tags || [], p.user_note || ""]))) return;
        const submission = { signature, tags: tagsEl?.value, note: noteEl?.value };
        savingDrafts.set(pk, submission);
        try {
          await callTool("manage_basket", {
            action: "update_evidence", paperKey: pk, user_tags: nextTags, user_note: nextNote
          }, "正在保存课题标签与批注…");
          p.user_tags = nextTags;
          p.user_note = nextNote;
          if (savingDrafts.get(pk) !== submission) return;
          for (const [isTags, drafts, submitted, committed] of [
            [true, state.draftTagsByPaperKey, submission.tags, nextTags.join(", ")],
            [false, state.draftNotesByPaperKey, submission.note, nextNote]
          ]) {
            if (drafts.get(pk) === submitted) drafts.delete(pk);
            for (const field of draftFields(pk, isTags)) {
              field.dataset.committedValue = committed;
              if (!drafts.has(pk)) field.value = committed;
            }
          }
        } finally {
          if (savingDrafts.get(pk) === submission) savingDrafts.delete(pk);
        }
        showBanner("已保存标签与批注", "success");
      }

      function bindPaperListEvents(container, papersList) {
        if (!container) return;
        const paperMap = new Map((papersList || []).map((p) => [p.paper_key, p]));
        for (const [, subEntry] of state.inlineSubRuns.entries()) {
          for (const sp of subEntry?.bundle?.papers || []) {
            if (sp?.paper_key && !paperMap.has(sp.paper_key)) {
              paperMap.set(sp.paper_key, sp);
            }
          }
        }
        container.querySelectorAll(".paper-card[data-paper-key]").forEach((card) => {
          card.addEventListener("click", (e) => {
            e.stopPropagation();
            if (window.getSelection?.()?.toString()) return;
            const p = paperMap.get(card.dataset.paperKey);
            if (p) inspectPaper(p);
          });
        });
        container.querySelectorAll("[data-paper-tool]").forEach(btn => {
          btn.addEventListener("click", () => {
            const row = btn.closest(".paper-card");
            const expand = btn.getAttribute("aria-expanded") !== "true";
            for (const tool of btn.parentElement.querySelectorAll("[data-paper-tool]")) {
              const active = expand && tool === btn;
              tool.setAttribute("aria-expanded", String(active));
              const panel = row.querySelector(tool.dataset.paperTool === "notes" ? ".paper-notes" : ".more-actions");
              panel.classList.toggle("hidden", !active);
              if (active && tool.dataset.paperTool === "notes") panel.querySelector(".inline-note-input")?.focus();
            }
          });
        });
        container.querySelectorAll(".abs-toggle-link").forEach((link) => {
          link.addEventListener("click", (e) => {
            e.stopPropagation();
            const k = link.dataset.absKey;
            if (!k) return;
            const nowExp = toggleAbstractExpanded(k);
            const box = link.closest(".paper-card")?.querySelector(".snippet-box");
            if (box) {
              box.classList.toggle("expanded", nowExp);
              link.setAttribute("aria-expanded", String(nowExp));
              link.textContent = nowExp ? "收起摘要" : "展开摘要";
            }
          });
        });
        container.querySelectorAll(".paper-select-chk").forEach((chk) => {
          chk.addEventListener("change", (e) => {
            e.stopPropagation();
            const k = chk.dataset.paperKey;
            if (!k) return;
            if (chk.checked) state.selectedPapers.add(k);
            else state.selectedPapers.delete(k);
            updateBatchSelectionCountUi();
          });
        });
        container.querySelectorAll(".exclude-toggle-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const p = paperMap.get(btn.dataset.paperKey);
            if (!p) return;
            const nextStage = p.handoff_stage === "excluded" ? (p.local_pdf_path ? "file_obtained" : p.abstract ? "metadata_checked" : "discovered") : "excluded";
            await callTool(
              "manage_basket",
              {
                action: "update_evidence",
                paperKey: p.paper_key,
                stage: nextStage,
                reason: nextStage === "excluded" ? (p.screening_reason || "手动标记排除/不相关") : p.screening_reason
              },
              nextStage === "excluded" ? "正在标记为已排除..." : "正在恢复文献状态...",
              btn
            );
            showBanner(nextStage === "excluded" ? "已将该文献标记为排除（已沉底折叠且移出关系图谱）" : "已恢复该文献状态", "info");
          });
        });
        container.querySelectorAll(".enrich-abs-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const p = paperMap.get(btn.dataset.paperKey);
            if (!p) return;
            state.collapsedAbstracts.delete(p.paper_key);
            state.expandedAbstracts.add(p.paper_key);
            const res = await callTool(
              "manage_basket",
              { action: "enrich_abstract", paper: p },
              `正在跨源补全《${(p.title || "").slice(0, 36)}...》的完整摘要...`,
              btn
            );
            if (res?.enrichedData?.abstract) {
              showBanner("已跨源补全完整摘要！", "success");
            } else {
              showBanner("已更新题录（公开源暂未收录该文摘要文本）", "warn");
            }
          });
        });
        container.querySelectorAll(".zotero-open-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (!btn.dataset.zkey) return;
            await callTool("manage_basket", {
              action: "open_in_zotero",
              zoteroItemKey: btn.dataset.zkey
            });
            showBanner(`已在 Zotero 桌面端定位条目 ${btn.dataset.zkey}`, "success");
          });
        });
        container.querySelectorAll(".zotero-undo-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (!btn.dataset.zkey) return;
            await executeUndoZoteroImport(btn.dataset.zkey, btn.dataset.paperKey || null, btn);
          });
        });
        container.querySelectorAll(".zotero-save-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const p = paperMap.get(btn.dataset.paperKey);
            if (!p) return;
            const colKey = getChosenZoteroCol();
            const res = await callTool(
              "manage_basket",
              { action: "save_to_zotero", paper: p, collectionKey: colKey },
              `正在将《${(p.title || "").slice(0, 32)}...》存入本机 Zotero...`,
              btn
            );
            const zr = res?.zoteroSaveResult;
            if (zr?.itemKey) {
              showBanner(
                zr.alreadyExists
                  ? `该论文已在 Zotero 中 (Key: ${zr.itemKey})`
                  : `已存入本机 Zotero (Key: ${zr.itemKey}${zr.pdfAttached ? "，已附加本地PDF" : ""})`,
                "success",
                null,
                "打开",
                zr.alreadyExists ? null : { itemKey: zr.itemKey, paperKey: p.paper_key }
              );
            }
          });
        });
        container.querySelectorAll(".author-chip").forEach((chip) => {
          onAction(chip, "click", async (e) => {
            e.stopPropagation();
            const p = paperMap.get(chip.dataset.paperKey);
            const authorObj = p?.authors?.[Number(chip.dataset.authorIdx)];
            if (authorObj && p) {
              await lookupAuthor(chip, p, authorObj);
            }
          });
        });
        container.querySelectorAll(".rel-quick-btn").forEach((btn) => {
          onAction(btn, "click", (e) => {
            e.stopPropagation();
            const paper = paperMap.get(btn.dataset.paperKey);
            if (paper) return lookupRelated(btn, paper);
          });
        });
        container.querySelectorAll(".sub-close-drawer-btn").forEach((btn) => {
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (state.inlineSubRuns.delete(btn.dataset.parentKey)) {
              state.inlineSubRunVersion += 1;
            }
            updatePanelData(state.panelData);
          });
        });
        container.querySelectorAll(".sub-jump-graph-btn").forEach((btn) => {
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            state.graphSelectedNodeId = btn.dataset.seedKey || null;
            switchTab("graph");
            renderRelationshipGraph(state.panelData);
          });
        });
        container.querySelectorAll(".sub-promote-main-btn").forEach((btn) => {
          onAction(btn, "click", async (e) => {
            e.stopPropagation();
            const rId = btn.dataset.runId;
            if (!rId) return;
            switchTab("results");
            await callTool("manage_runs", { operation: "load", runId: rId }, "正在切换为独立主结果页...", btn);
          });
        });
        container.querySelectorAll(".sub-cand-works-btn").forEach((btn) => {
          onAction(btn, "click", async (e) => {
            e.stopPropagation();
            const paper = paperMap.get(btn.dataset.parentKey);
            if (paper) await lookupCandidate(btn, paper);
          });
        });
        container.querySelectorAll(".basket-toggle-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const p = paperMap.get(btn.dataset.paperKey);
            if (!p) return;
            await callTool("manage_basket", {
              action: p.in_basket ? "remove" : "add",
              paper: p,
              paperKey: p.paper_key
            });
          });
        });
        container.querySelectorAll(".card-dl-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const saveDir = getChosenSaveDir();
            let fallbackUrls = [];
            try {
              fallbackUrls = JSON.parse(btn.dataset.fallbacks || "[]");
            } catch {}
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "download_pdf",
                pdfUrl: btn.dataset.url,
                fallbackUrls,
                doi: btn.dataset.doi || undefined,
                title: btn.dataset.title || undefined,
                year: btn.dataset.year || undefined,
                paperKey: btn.dataset.key || undefined,
                saveDir
              },
              `正在下载 PDF 并保存到 ${saveDir} ...`,
              btn
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(
                `PDF 已保存至：${res.lastDownload.pdfPath}`,
                "success",
                res.lastDownload.pdfPath,
                "打开 PDF"
              );
            }
          });
        });
        container.querySelectorAll(".card-open-local-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => openLocalPathInSystem(btn.dataset.path, "local"));
        });
        container.querySelectorAll(".card-open-doc2md-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const pth = btn.dataset.path || "";
            if (/\.md$/i.test(pth)) await inspectRunFile("local", pth);
            else if (pth) await revealLocalPathInSystem(pth, "local");
          });
        });
        container.querySelectorAll(".card-to-doc2md-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const p = paperMap.get(btn.dataset.paperKey);
            if (p) prefillDoc2mdFromPaper(p);
          });
        });
        container.querySelectorAll(".open-doi-btn").forEach((btn) => {
          onAction(btn, "click", async () => openExternalUrl(btn.dataset.url));
        });
        container.querySelectorAll(".claim-browser-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "claim_browser_pdf",
                doi: btn.dataset.doi || undefined,
                title: btn.dataset.title || undefined,
                year: btn.dataset.year || undefined,
                paperKey: btn.dataset.key || undefined,
                saveDir
              },
              `正在扫描本机 Downloads 目录认领刚下载的 PDF 并归档至 ${saveDir} ...`,
              btn
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(
                `已成功认领浏览器 PDF 并归档至：${res.lastDownload.pdfPath}（首屏核验: ${res.lastDownload.identity_status || "已保存"}）。现可一键存入 Zotero！`,
                "success",
                res.lastDownload.pdfPath,
                "打开 PDF"
              );
            }
          });
        });
        container.querySelectorAll(".pick-local-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const pick = await callTool("pick_system_path", { mode: "file", filter: "pdf", title: "选择要关联的本地 PDF 文件" }, "正在打开文件选择窗口...", btn);
            if (!pick || pick.canceled || !pick.path) return;
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "import_local_pdf",
                localPdfPath: pick.path,
                doi: btn.dataset.doi || undefined,
                title: btn.dataset.title || undefined,
                year: btn.dataset.year || undefined,
                paperKey: btn.dataset.key || undefined,
                saveDir
              },
              "正在核验并归档本地 PDF...",
              btn
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(`已导入并归档本地 PDF（首屏核验: ${res.lastDownload.identity_status || "已保存"}）`, "success", res.lastDownload.pdfPath, "打开 PDF");
            }
          });
        });
        container.querySelectorAll(".deep-read-handoff-btn").forEach((btn) => {
          onAction(btn, "click", async (e) => {
            e.stopPropagation();
            const p = paperMap.get(btn.dataset.paperKey);
            if (p) await triggerDeepReadHandoff(p);
          });
        });
        const saveCardInlineNoteTags = async (barEl) => {
          if (!barEl || isRebuildingPaperList) return;
          const pk = barEl.dataset.paperKey;
          const p = paperMap.get(pk);
          if (!p) return;
          const tagsEl = barEl.querySelector(".inline-tags-input");
          const noteEl = barEl.querySelector(".inline-note-input");
          await savePaperNotes(p, tagsEl, noteEl);
        };
        container.querySelectorAll(".inline-note-tags-bar").forEach((barEl) => {
          const pk = barEl.dataset.paperKey;
          barEl.querySelectorAll("input").forEach((inp) => {
            const isTags = inp.classList.contains("inline-tags-input");
            inp.addEventListener("focus", () => {
              state.activeDraftFocus = {
                paperKey: pk,
                isTags,
                inBasket: Boolean(inp.closest("#basketListContainer")),
                selectionStart: typeof inp.selectionStart === "number" ? inp.selectionStart : null,
                selectionEnd: typeof inp.selectionEnd === "number" ? inp.selectionEnd : null
              };
            });
            inp.addEventListener("input", () => {
              if (!pk) return;
              editDraft(pk, isTags, inp);
              if (state.activeDraftFocus?.paperKey === pk && state.activeDraftFocus?.isTags === isTags) {
                state.activeDraftFocus.selectionStart = typeof inp.selectionStart === "number" ? inp.selectionStart : null;
                state.activeDraftFocus.selectionEnd = typeof inp.selectionEnd === "number" ? inp.selectionEnd : null;
              }
            });
            inp.addEventListener("blur", () => {
              if (isRebuildingPaperList) return;
              if (state.activeDraftFocus?.paperKey === pk && state.activeDraftFocus?.isTags === isTags) {
                state.activeDraftFocus = null;
              }
            });
            onAction(inp, "change", () => {
              if (!isRebuildingPaperList) return saveCardInlineNoteTags(barEl);
            });
            inp.addEventListener("keydown", (e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                saveCardInlineNoteTags(barEl).catch(reportActionError);
              }
            });
          });
        });
      }

      function bindRawResultsEvents(container, rawResults) {
        container.querySelectorAll(".raw-item-card").forEach((card) => {
          card.addEventListener("click", () => {
            const item = rawResults[Number(card.dataset.idx)];
            if (item) inspectRawResultItem(item);
          });
        });
        container.querySelectorAll(".abs-toggle-link").forEach((link) => {
          link.addEventListener("click", (e) => {
            e.stopPropagation();
            const k = link.dataset.absKey;
            if (!k) return;
            const nowExp = toggleAbstractExpanded(k);
            const box = link.closest(".raw-item-card")?.querySelector(".snippet-box");
            if (box) {
              box.classList.toggle("expanded", nowExp);
              link.setAttribute("aria-expanded", String(nowExp));
              link.textContent = nowExp ? "▴ 收起摘要" : "▾ 展开完整摘要";
            }
          });
        });
        container.querySelectorAll(".raw-enrich-abs-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const item = rawResults[Number(btn.dataset.idx)];
            const cand = item?.candidate_paper;
            if (!cand) return;
            state.collapsedAbstracts.delete(cand.paper_key);
            state.expandedAbstracts.add(cand.paper_key);
            const res = await callTool(
              "manage_basket",
              { action: "enrich_abstract", paper: cand },
              `正在跨源检索补全《${(cand.title || "").slice(0, 32)}...》的完整摘要...`,
              btn
            );
            if (res?.enrichedData?.abstract) {
              showBanner("已补全完整摘要与题录！", "success");
            } else {
              showBanner("已更新题录（公开源暂未收录该文完整摘要）", "warn");
            }
          });
        });
        container.querySelectorAll(".zotero-open-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (!btn.dataset.zkey) return;
            await callTool("manage_basket", {
              action: "open_in_zotero",
              zoteroItemKey: btn.dataset.zkey
            });
          });
        });
        container.querySelectorAll(".zotero-undo-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (!btn.dataset.zkey) return;
            await executeUndoZoteroImport(btn.dataset.zkey, btn.dataset.paperKey || null, btn);
          });
        });
        container.querySelectorAll(".raw-zotero-save-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const item = rawResults[Number(btn.dataset.idx)];
            const cand = item?.candidate_paper;
            if (!cand) return;
            const colKey = getChosenZoteroCol();
            const res = await callTool(
              "manage_basket",
              { action: "save_to_zotero", paper: cand, collectionKey: colKey },
              "正在将条目存入本机 Zotero...",
              btn
            );
            const zr = res?.zoteroSaveResult;
            if (zr?.itemKey) {
              showBanner(
                `已存入本机 Zotero (Key: ${zr.itemKey})`,
                "success",
                null,
                "打开",
                zr.alreadyExists ? null : { itemKey: zr.itemKey, paperKey: cand.paper_key }
              );
            }
          });
        });
        container.querySelectorAll(".raw-basket-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const item = rawResults[Number(btn.dataset.idx)];
            const cand = item?.candidate_paper;
            if (!cand) return;
            await callTool("manage_basket", {
              action: cand.in_basket ? "remove" : "add",
              paper: cand,
              paperKey: cand.paper_key
            });
          });
        });
        container.querySelectorAll(".raw-dl-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            const item = rawResults[Number(btn.dataset.idx)];
            if (!item?.pdfUrl) return;
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "download_pdf",
                pdfUrl: item.pdfUrl,
                doi: item.extracted_dois?.[0] || undefined,
                title: item.title || undefined,
                year: item.year || undefined,
                paperKey: item.candidate_paper?.paper_key || undefined,
                saveDir
              },
              `正在下载 PDF 并保存到 ${saveDir} ...`,
              btn
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(
                `PDF 已保存至：${res.lastDownload.pdfPath}`,
                "success",
                res.lastDownload.pdfPath,
                "打开 PDF"
              );
            }
          });
        });
        container.querySelectorAll(".card-open-local-pdf-btn").forEach((btn) => {
          onAction(btn, "click", async () => openLocalPathInSystem(btn.dataset.path, "local"));
        });
        container.querySelectorAll(".raw-url-btn").forEach((btn) => {
          onAction(btn, "click", async () => openExternalUrl(btn.dataset.url));
        });
        container.querySelectorAll(".raw-to-lookup-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            switchTab("results");
            await callTool(
              "lookup_paper",
              { id: btn.dataset.doi },
              `正在补全 DOI ${btn.dataset.doi} 的标准题录...`,
              btn
            );
          });
        });
      }
