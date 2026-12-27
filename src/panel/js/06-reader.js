      // =========================================================================
      // 3. In-Panel Detail Views (Paper / Raw Serper Item / File)
      // =========================================================================
      const { paperPdfUrls, hasDeepReadFiles } = PaperView;

      function renderReadingList(paper) {
        const queue = document.getElementById("readerQueue");
        const active = state.panelData?.activeRun;
        const owner = [...state.inlineSubRuns.values()].find(entry => entry.bundle?.papers?.includes(paper));
        const same = item => item === paper || Boolean(paper.paper_key && item.paper_key === paper.paper_key);
        let papers = [];
        if (owner) papers = owner.bundle.papers;
        else if (state.activeTab === "basket") {
          papers = (state.panelData?.basket || []).filter(p => !state.basketTagFilter ||
            p.user_tags?.some(tag => String(tag).trim() === state.basketTagFilter));
        }
        else if (active?.papers?.some(same)) {
          papers = state.activeTab === "search" ? active.papers.slice(0, 3) : filterAndSortPapers(active.papers);
        }
        if (papers.length < 2 || !papers.some(same)) return;
        queue.innerHTML = `<h3>${owner ? esc(owner.label) : state.activeTab === "basket" ? "收藏" : "本次检索"}</h3>` +
          papers.map((p, i) => `<button type="button" data-read-index="${i}" ${same(p) ? 'aria-current="page"' : ""}>
            <small>${esc([p.year, safeJournalStr(p)].filter(Boolean).join("　"))}</small>
            <span>${esc(p.title || "未命名论文")}</span>
          </button>`).join("");
        queue.querySelectorAll("button").forEach(btn => {
          btn.addEventListener("click", () => {
            if (!same(papers[btn.dataset.readIndex])) inspectPaper(papers[btn.dataset.readIndex]);
          });
        });
        const current = queue.querySelector("[aria-current=page]");
        if (current && queue.clientHeight) queue.scrollTop = current.offsetTop - (queue.clientHeight - current.offsetHeight) / 2;
      }

      function inspectPaper(paper) {
        if (!paper) return;
        markDetailOrigin(paper);
        const doi = paper.identifiers?.doi?.[0] || "";
        const pmcid = paper.identifiers?.pmcid?.[0] || "";
        const canFetchEpmcSuppl = Boolean(pmcid || doi || paper.extra_epmc?.has_suppl);
        const seedId = paper.resolvable_seed_id || "";
        const journalStr = safeJournalStr(paper);
        const tldrStr = safeTldrStr(paper);
        const zMatch = paper.zotero_match;
        const zOnline = Boolean(state.panelData?.configStatus?.zotero_local?.online);
        const pdfUrls = paperPdfUrls(paper);
        const sciverseConfigured = Boolean(state.panelData?.configStatus?.sciverse_api_key?.configured);
        const svDocId = paper.sciverse_doc_id || paper.identifiers?.sciverse_doc?.[0] || "";
        const svSchemaId = paper.sciverse_schema_id || paper.identifiers?.sciverse_schema?.[0] || "";
        const svChunks = Array.isArray(paper.sciverse_chunks) ? paper.sciverse_chunks : [];
        const svSchema = paper.sciverse_schema || null;
        const draftTags = state.draftTagsByPaperKey.get(paper.paper_key);
        const draftNote = state.draftNotesByPaperKey.get(paper.paper_key);
        const userTagsList = draftTags !== undefined ? String(draftTags).split(/[,，;；]+/).map(s => s.trim()).filter(Boolean) : (Array.isArray(paper.user_tags) ? paper.user_tags : []);
        const userNoteStr = draftNote !== undefined ? String(draftNote) : (paper.user_note || "");

        const primaryPdf = pdfUrls[0];
        const webSources = new Map();
        for (const link of [...(paper.clickable_links || []), ...(paper.oa_locations || [])]) {
          const url = safeWebUrl(link.url);
          if (url && !webSources.has(url)) webSources.set(url, link.label || link.provider || new URL(url).hostname);
        }
        for (const url of pdfUrls) {
          if (!webSources.has(url)) webSources.set(url, new URL(url).hostname);
        }
        const download = (url, text) => `<button class="btn dl-pdf-btn exec-btn" data-url="${esc(url)}">${icon("download")}${text}</button>`;
        const sources = [...webSources].map(([url, label]) => `
          <div class="source-row">
            <button class="btn ext-link-btn" data-url="${esc(url)}" title="${esc(url)}">${esc(label)} ${icon("arrow-up-right")}</button>
            ${pdfUrls.includes(url) ? download(url, "下载 PDF") : ""}
          </div>`).join("");
        const authors = paper.authors || [];
        const vr = paper.venue_rank || {};
        const details = [
          ["期刊", journalStr], ["发表年份", paper.year], ["被引次数", paper.citation_count],
          ["参考文献", paper.reference_count], ["FWCI", paper.fwci],
          ["中科院分区", vr.cas_up], ["TOP", vr.cas_top], ["小类分区", vr.cas_small],
          ["JCR 分区", vr.jcr], ["影响因子", vr.if_str ?? vr.if], ["五年影响因子", vr.if5_str],
          ["JCI 指数", vr.jci], ["CCF 推荐", vr.ccf], ["ESI 学科", vr.esi], ["期刊预警", vr.warning],
          ["其他标注", !vr.cas_up && vr.badges?.join("　")],
          ["数据源", [...new Set((paper.provenance || []).map(pr => pr.provider))].join("，")],
          ["Zotero", zMatch?.matched ? [zMatch.itemKey, ...(zMatch.collections || [])].join("，") : zOnline ? "未收录" : "未连接"]
        ];
        const notes = `
          <section class="record-notes">
            <h3>标签与批注</h3>
            <label>课题标签<input type="text" id="drwUserTagsInput" value="${esc(userTagsList.join(", "))}" placeholder="多个标签用逗号分隔"></label>
            <label>批注<input type="text" id="drwUserNoteInput" value="${esc(userNoteStr)}" placeholder="按 Enter 或离开输入框保存"></label>
            <div class="source-row"><span>存入 Zotero 时同步标签和笔记</span><button class="btn exec-btn" id="drwSaveNoteTagsBtn">保存批注</button></div>
          </section>`;
        const relations = [
          ["references", "参考文献", paper.reference_count],
          ["citations", "施引文献", paper.citation_count],
          ["recommendations", "相似论文", null]
        ];
        const fileActions = `
          ${!paper.local_pdf_path && doi ? '<button class="btn exec-btn" id="drwTryDoiPdf">通过 DOI 下载</button>' : ""}
          <button class="btn exec-btn" id="drwClaimBrowserPdf" title="在下载目录匹配论文并归档">导入已下载 PDF</button>
          <button class="btn exec-btn" id="drwPickLocalPdf" title="手动选择本机任意 PDF 并归档关联">选择本地 PDF</button>
          ${seedId ? '<button class="btn exec-btn" id="drwResolveOa">查找开放全文</button>' : ""}
          ${canFetchEpmcSuppl ? '<button class="btn exec-btn" id="drwFetchEpmcAll">下载补充材料 SI</button>' : ""}`;
        const libraryActions = zMatch?.matched ? `<button class="btn" id="drwOpenZoteroItem">在 Zotero 打开</button>
          ${canUndoZoteroImport(paper) ? '<button class="btn danger exec-btn" id="drwUndoZoteroItem">撤销 Zotero 导入</button>' : ""}`
          : zOnline ? `<button class="btn exec-btn" id="drwSaveToZotero">存入 Zotero${paper.local_pdf_path ? "（含 PDF）" : ""}</button>` : "";
        const analysisActions = `
          <button class="btn" id="drwJumpToDoc2md">转为 Markdown</button>
          ${hasDeepReadFiles(paper) ? `<button class="btn deep-read-handoff-btn" id="drwDeepReadHandoff" data-paper-key="${esc(paper.paper_key)}">精读与复现评估</button>` : ""}
          <button class="btn" id="drwSendPaperChat">发送到对话分析</button>`;
        const svActions = `
          ${svDocId || sciverseConfigured ? '<button class="btn exec-btn" id="drwFetchSciverseContent">获取原文与配图</button>' : ""}
          ${svSchemaId || sciverseConfigured ? '<button class="btn exec-btn" id="drwFetchSciverseMaterials">提取复现材料包</button>' : ""}`;
        const svPreviewPath = paper.sciverse_excerpt_path || paper.sciverse_materials_path || "";
        const savedFiles = [
          ["PDF", paper.local_pdf_path, '<button class="btn" id="drwOpenLocalPdfRow">打开 PDF</button><button class="btn" id="drwRevealLocalPdf">打开文件位置</button>'],
          ["解析稿", paper.doc2md_md_path || paper.doc2md_out_dir, `${paper.doc2md_md_path ? '<button class="btn" id="drwPreviewDoc2mdMd">预览</button>' : ""}<button class="btn" id="drwRevealDoc2md">打开文件位置</button>`],
          ["补充材料", paper.epmc_saved_dir, '<button class="btn" id="drwRevealEpmcDir">打开文件位置</button>'],
          ["SciVerse", svPreviewPath || paper.sciverse_saved_dir, `${svPreviewPath ? '<button class="btn" id="drwPreviewSciverseMd">预览</button>' : ""}<button class="btn" id="drwRevealSciverseDir">打开文件位置</button>`]
        ].filter(([, path]) => path).map(([kind, path, buttons]) =>
          `<div class="source-row"><div>${kind}<code>${esc(path)}</code></div><div class="task-items">${buttons}</div></div>`).join("");
        const abstract = String(paper.abstract || "").trim();
        const note = state.panelData?.evidenceMap?.[paper.paper_key]?.readingNote;
        const pages = [["read", "摘要"], ["related", "引文与作者"], ["files", "全文与解析"], ["record", "题录与批注"]];
        const html = `
          <div class="paper-meta">${paperFacts(paper)}${paperNotices(paper)}</div>
          ${(paper.comment_corrections || []).map(c => `<p class="paper-warning">${esc(c.relation || c.type || "勘误")} ${esc(c.id || "")}</p>`).join("")}
          ${authors.length ? `<button class="reader-byline" id="readerAuthors">${paperByline(paper)} ${icon("chevron-right")}</button>` : ""}
          <div class="reader-tools task-items">
            ${paper.local_pdf_path ? `<button class="btn" id="drwOpenLocalPdf">${icon("book-open")}打开 PDF</button>`
              : primaryPdf ? download(primaryPdf, "下载 PDF") : ""}
            <button class="btn" id="drwToggleBasket" aria-pressed="${Boolean(paper.in_basket)}">${icon("bookmark")}${paper.in_basket ? "已收藏" : "收藏"}</button>
            <button class="btn" id="drwCopySingleCite" title="GB/T 7714">${icon("quote")}复制引用</button>
          </div>
          <nav class="reader-index" aria-label="论文内容">
            ${pages.map(([key, label]) => `<button data-reader="${key}" aria-controls="reader-${key}">${label}</button>`).join("")}
          </nav>
          <section class="reader-page" id="reader-read">
            ${tldrStr ? `<p class="reader-lead"><strong>要点</strong> ${esc(tldrStr)}</p>` : ""}
            ${abstract ? `<p class="reader-text" dir="auto">${esc(abstract)}</p>`
              : `<div class="source-row"><span>当前来源没有提供摘要。</span><button class="btn exec-btn" id="drwEnrichAbstract">从其他来源补全</button></div>`}
            ${doi ? `<div class="reader-doi"><span>DOI　${esc(doi)}</span><button class="btn sm" id="drwCopyDoiBtn">${icon("copy")}复制 DOI</button></div>` : ""}
          </section>
          <section class="reader-page" id="reader-related">
            ${seedId ? `<div class="relation-links" data-lookup-anchor>
              ${relations.map(([rel, label, count]) => `<button class="btn drw-rel-btn exec-btn" data-rel="${rel}">${label}
                ${count != null ? `<span>${esc(count)}</span>` : icon("arrow-up-right")}</button>`).join("")}
            </div>` : ""}
            <div id="drwInlineRelatedMount"></div>
            ${authors.length ? `<h3>作者与代表作 <span>${authors.length}</span></h3>
              ${authors.map((a, i) => `
                <details class="author-works" name="reader-author">
                  <summary>
                    <span><strong>${esc(a.name)}</strong><span class="extra-facts">${esc((a.affiliations || []).join("；"))}</span></span>
                    <span>查代表作${icon("chevron-down")}</span>
                  </summary>
                  <div class="task-items" data-lookup-anchor>
                    ${[["openalex","OpenAlex"], ["semantic-scholar","Semantic Scholar"]].map(([provider, label]) => {
                      const id = a.identifiers?.[provider.replace("-", "_")]?.[0];
                      return `<button class="btn anchor-author-btn exec-btn" data-idx="${i}" data-prov="${provider}" title="${esc(id || "按姓名检索")}" aria-label="用 ${label} 查找 ${esc(a.name)} 的代表作">${label}</button>`;
                    }).join("")}
                  </div>
                </details>`).join("")}` : "<p>未提供作者信息。</p>"}
          </section>
          <section class="reader-page" id="reader-files">
            <div class="task-items">
              <span class="parse-meta">${paper.local_pdf_path ? "PDF 已下载" : "无本地 PDF"} · ${paper.doc2md_md_path ? "已解析" : "未关联解析稿"} · ${note ? "已有精读笔记" : "未关联精读笔记"}</span>
              ${paper.doc2md_job_id && paper.doc2md_md_path ? inlinePreview(paper.doc2md_job_id) : ""}
            </div>
            ${note ? `<details><summary>精读笔记摘要</summary><div class="document-excerpt note">${esc(note)}</div></details>` : ""}
            ${actionGroup("获取全文", fileActions)}
            ${actionGroup("Zotero", libraryActions)}
            ${actionGroup("解析与精读", analysisActions)}
            ${actionGroup("SciVerse", svActions)}
            <div id="drwInlineSciverseMount"></div>
            ${savedFiles ? `<h3>本地文件</h3>${savedFiles}` : ""}
            ${sources ? `<h3>原文来源</h3>${sources}` : ""}
            ${svSchema ? `<h3>Paper Schema <span>${esc(svSchema.schema_id || svSchemaId)}</span></h3>
              ${[["研究问题", svSchema.research_problem], ["核心贡献", svSchema.central_contribution], ["实验结论", svSchema.headline_result],
                ["核心论点", svSchema.document_thesis]].filter(([, value]) => value).map(([label, value]) => `<p><strong>${label}</strong>　${esc(value)}</p>`).join("")}
              ${esc([svSchema.has_code && "含开源代码", svSchema.has_data && "含关联数据集", ...(svSchema.tasks || [])].filter(Boolean).join("，"))}` : ""}
            ${svChunks.length ? `<h3>原文证据 <span>${svChunks.length} 段</span></h3>` : ""}
            ${svChunks.map(ck => `<div class="source-row">
              <span>偏移 ${esc(ck.offset ?? 0)}${ck.page_no != null ? `　页码 ${esc(ck.page_no)}` : ""}${ck.score != null ? `　相关性 ${esc(ck.score)}` : ""}</span>
              <button class="btn drw-read-chunk-btn exec-btn" data-doc-id="${esc(ck.doc_id || svDocId)}" data-offset="${Math.max(0, Number(ck.offset || 0) - 300)}">查看上下文与配图</button>
            </div><p class="reader-text">${esc(ck.chunk || "")}</p>`).join("")}
          </section>
          <section class="reader-page" id="reader-record">
            ${notes}
            <div class="source-row">
              <h3>出版信息</h3>
              <div class="task-items">
                <button type="button" class="btn" id="drwCopyBibtex">复制 BibTeX</button>
                <button type="button" class="btn" id="drwCopyRis">复制 RIS</button>
                ${journalStr ? '<button class="btn exec-btn" id="drwLookupVenueRank">查询或更新分区</button>' : ""}
              </div>
            </div>
            <dl class="record-facts">${details.filter(([, v]) => v || v === 0).map(([k,v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
          </section>
        `;

        openDetailView("论文详情", paper.title || "Untitled Paper", html, (container) => {
          // A response must not reopen a dismissed article or replace another one.
          const mount = container.querySelector("#drwInlineRelatedMount");
          const stillReading = () => detailReturn && mount === container.querySelector("#drwInlineRelatedMount");
          const refreshDetail = (updated) => { if (stillReading()) inspectPaper(updated); };
          renderReadingList(paper);
          bindPreviews(container);
          const changeSection = (next, focus = false) => {
            if (detailReturn.section !== next) stopLookup();
            detailReturn.section = next;
            for (const btn of container.querySelectorAll("[data-reader]")) {
              const current = btn.dataset.reader === next;
              btn.setAttribute("aria-pressed", String(current));
              container.querySelector("#" + btn.getAttribute("aria-controls")).classList.toggle("hidden", !current);
              if (current && focus) btn.focus({ preventScroll: true });
            }
          };
          changeSection(detailReturn.section || "read");
          container.querySelectorAll("[data-reader]").forEach(btn => {
            btn.addEventListener("click", () => changeSection(btn.dataset.reader));
          });
          container.querySelector("#readerAuthors")?.addEventListener("click", () => changeSection("related", true));
          container.querySelectorAll(".ext-link-btn").forEach((btn) => {
            onAction(btn, "click", async () => openExternalUrl(btn.dataset.url));
          });
          container.querySelectorAll(".dl-pdf-btn").forEach((btn) => {
            onAction(btn, "click", async () => {
              const saveDir = getChosenSaveDir();
              const fallbackUrls = pdfUrls.filter(url => url !== btn.dataset.url);
              const res = await callTool(
                "resolve_oa_and_pdf",
                {
                  action: "download_pdf",
                  pdfUrl: btn.dataset.url,
                  fallbackUrls,
                  doi: doi || undefined,
                  title: paper.title || undefined,
                  year: paper.year || undefined,
                  paperKey: paper.paper_key || undefined,
                  saveDir
                },
                `正在下载 PDF（支持自动回退备选 OA 源）并保存到 ${saveDir} ...`,
                btn
              );
              if (res?.lastDownload?.pdfPath) {
                showBanner(
                  `PDF 已保存至：${res.lastDownload.pdfPath}`,
                  "success",
                  res.lastDownload.pdfPath,
                  "打开 PDF"
                );
                refreshDetail(findUpdatedPaper(paper.paper_key, paper));
              }
            });
          });
          onAction(container.querySelector("#drwOpenZoteroItem"), "click", async () => {
            if (!zMatch?.itemKey) return;
            await callTool("manage_basket", {
              action: "open_in_zotero",
              zoteroItemKey: zMatch.itemKey
            });
            showBanner(`已唤起本机 Zotero 并定位到条目 ${zMatch.itemKey}`, "success");
          });
          onAction(container.querySelector("#drwLookupVenueRank"), "click", async (e) => {
            if (!journalStr) return;
            const res = await callTool(
              "lookup_venue_rank",
              { venues: [journalStr], runId: state.panelData?.activeRun?.runId, preserveActiveRun: true },
              `正在通过 easyScholar 查询《${journalStr}》的中科院分区与影响因子...`,
              e.currentTarget
            );
            const firstHit = (res?.venueRanks || [])[0];
            if (firstHit?.found) {
              showBanner(`已获取《${journalStr}》等级：${firstHit.venue_rank?.summary || ""}`, "success");
            } else {
              showBanner(`easyScholar 未匹配到《${journalStr}》的等级记录`, "warn");
            }
            refreshDetail(findUpdatedPaper(paper.paper_key, paper));
          });
          onAction(container.querySelector("#drwTryDoiPdf"), "click", async (e) => {
            if (!doi) return;
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "download_pdf",
                doi,
                title: paper.title || undefined,
                year: paper.year || undefined,
                paperKey: paper.paper_key,
                fallbackUrls: pdfUrls,
                saveDir
              },
              `正在通过 Unpaywall / AI4Scholar / 出版商规则智能解析 DOI (${doi}) 并下载 PDF...`,
              e.currentTarget
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(`PDF 已保存至：${res.lastDownload.pdfPath}`, "success", res.lastDownload.pdfPath, "打开 PDF");
              refreshDetail(findUpdatedPaper(paper.paper_key, paper));
            }
          });
          onAction(container.querySelector("#drwClaimBrowserPdf"), "click", async (e) => {
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              {
                action: "claim_browser_pdf",
                doi: doi || undefined,
                title: paper.title || undefined,
                year: paper.year || undefined,
                paperKey: paper.paper_key,
                saveDir
              },
              `正在扫描本机 Downloads 目录认领刚下载的 PDF 并归档至 ${saveDir} ...`,
              e.currentTarget
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(
                `已成功认领浏览器 PDF 并归档至：${res.lastDownload.pdfPath}（首屏核验: ${res.lastDownload.identity_status || "已保存"}）。现可一键存入 Zotero！`,
                "success",
                res.lastDownload.pdfPath,
                "打开 PDF"
              );
              refreshDetail(findUpdatedPaper(paper.paper_key, { ...paper, local_pdf_path: res.lastDownload.pdfPath }));
            }
          });
          onAction(container.querySelector("#drwPickLocalPdf"), "click", async (e) => {
            const pick = await callTool("pick_system_path", { mode: "file", filter: "pdf", title: "选择要关联的本地 PDF 文件" }, "正在打开文件选择窗口...", e.currentTarget);
            if (!pick || pick.canceled || !pick.path) return;
            const saveDir = getChosenSaveDir();
            const res = await callTool(
              "resolve_oa_and_pdf",
              { action: "import_local_pdf", localPdfPath: pick.path, doi: doi || undefined, title: paper.title || undefined, year: paper.year || undefined, paperKey: paper.paper_key, saveDir },
              "正在核验并归档本地 PDF...",
              e.currentTarget
            );
            if (res?.lastDownload?.pdfPath) {
              showBanner(`已导入并归档本地 PDF（首屏核验: ${res.lastDownload.identity_status || "已保存"}）`, "success", res.lastDownload.pdfPath, "打开 PDF");
              refreshDetail(findUpdatedPaper(paper.paper_key, { ...paper, local_pdf_path: res.lastDownload.pdfPath }));
            }
          });
          onAction(container.querySelector("#drwDeepReadHandoff"), "click", async () => {
            await triggerDeepReadHandoff(findUpdatedPaper(paper.paper_key, paper));
          });
          const saveDetailNoteAndTags = () => savePaperNotes(paper,
            container.querySelector("#drwUserTagsInput"), container.querySelector("#drwUserNoteInput"));
          onAction(container.querySelector("#drwSaveNoteTagsBtn"), "click", saveDetailNoteAndTags);
          for (const inputId of ["#drwUserTagsInput", "#drwUserNoteInput"]) {
            const inp = container.querySelector(inputId);
            if (inp) {
              inp.addEventListener("input", () => editDraft(paper.paper_key, inputId === "#drwUserTagsInput", inp));
              onAction(inp, "change", () => saveDetailNoteAndTags());
              inp.addEventListener("keydown", (e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault();
                  saveDetailNoteAndTags().catch(reportActionError);
                }
              });
            }
          }
          onAction(container.querySelector("#drwUndoZoteroItem"), "click", async (e) => {
            if (!zMatch?.itemKey) return;
            await executeUndoZoteroImport(zMatch.itemKey, paper.paper_key, e.currentTarget);
            refreshDetail(findUpdatedPaper(paper.paper_key, paper));
          });
          onAction(container.querySelector("#drwSaveToZotero"), "click", async (e) => {
            const colKey = getChosenZoteroCol();
            const res = await callTool(
              "manage_basket",
              { action: "save_to_zotero", paper, collectionKey: colKey },
              "正在将论文写入本机 Zotero 库...",
              e.currentTarget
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
                zr.alreadyExists ? null : { itemKey: zr.itemKey, paperKey: paper.paper_key }
              );
              refreshDetail(findUpdatedPaper(paper.paper_key, paper));
            }
          });
          onAction(container.querySelector("#drwEnrichAbstract"), "click", async (event) => {
              const btn = event.currentTarget;
              state.collapsedAbstracts.delete(paper.paper_key);
              state.expandedAbstracts.add(paper.paper_key);
              const res = await callTool(
                "manage_basket",
                { action: "enrich_abstract", paper },
                "正在跨源（OpenAlex / EPMC / Crossref / S2）补全完整摘要与题录...",
                btn
              );
              if (res?.enrichedData?.abstract) {
                showBanner("已成功补全该论文的完整摘要与题录！", "success");
              } else {
                showBanner("已更新题录（公开源暂未收录该文摘要文本）", "warn");
              }
              refreshDetail(findUpdatedPaper(paper.paper_key, paper));
          });
          onAction(container.querySelector("#drwOpenLocalPdf"), "click", async () => {
            if (paper.local_pdf_path) await openLocalPathInSystem(paper.local_pdf_path, "local");
          });
          onAction(container.querySelector("#drwOpenLocalPdfRow"), "click", async () => {
            if (paper.local_pdf_path) await openLocalPathInSystem(paper.local_pdf_path, "local");
          });
          onAction(container.querySelector("#drwRevealLocalPdf"), "click", async () => {
            if (paper.local_pdf_path) await revealLocalPathInSystem(paper.local_pdf_path, "local");
          });
          onAction(container.querySelector("#drwJumpToDoc2md"), "click", async () => {
            prefillDoc2mdFromPaper(paper);
          });
          onAction(container.querySelector("#drwPreviewDoc2mdMd"), "click", async () => {
            if (paper.doc2md_md_path) await inspectRunFile("local", paper.doc2md_md_path);
          });
          onAction(container.querySelector("#drwRevealDoc2md"), "click", async () => {
            const target = paper.doc2md_md_path || paper.doc2md_out_dir;
            if (target) await revealLocalPathInSystem(target, "local");
          });
          onAction(container.querySelector("#drwRevealEpmcDir"), "click", async () => {
            if (paper.epmc_saved_dir) await revealLocalPathInSystem(paper.epmc_saved_dir, "local");
          });
          onAction(container.querySelector("#drwPreviewSciverseMd"), "click", async () => {
            if (svPreviewPath) await inspectRunFile("local", svPreviewPath);
          });
          onAction(container.querySelector("#drwRevealSciverseDir"), "click", async () => {
            const target = svPreviewPath || paper.sciverse_saved_dir;
            if (target) await revealLocalPathInSystem(target, "local");
          });
          const renderDetailSciverseResult = (res) => {
            if (!stillReading()) return;
            const mountEl = container.querySelector("#drwInlineSciverseMount");
            if (!mountEl) return;
            const sc = res?.sciverseContent || res?.subRun?.run?.sciverse_content;
            const sm = res?.sciverseMaterials || res?.subRun?.run?.sciverse_materials;
            if (sc) {
              const figs = Array.isArray(sc.downloaded_figures) ? sc.downloaded_figures : [];
              const prevOff = Math.max(0, Number(sc.offset || 0) - Number(sc.limit || 6000));
              const exportTarget = sc.exported_excerpt_path || res?.exportedSaveDir || "";
              const renderedHtml = MarkdownView.renderMarkdown(sc.text || "", sc.inlineImages || null);
              mountEl.innerHTML = `
                <div class="section-box sciverse-card">
                  <div class="file-preview-head">
                    <div>
                      <h4>SciVerse 原文切片 (offset: ${esc(sc.offset)} · ${esc(sc.chars_returned)} 字符)</h4>
                      ${res?.exportedSaveDir ? `<div class="parse-meta">已保存至 <code>${esc(res.exportedSaveDir)}</code></div>` : ""}
                    </div>
                    <div class="task-items">
                      ${sc.offset > 0 ? `<button type="button" class="btn sm drw-sv-page-btn exec-btn" data-doc-id="${esc(sc.doc_id)}" data-offset="${prevOff}">上一段</button>` : ""}
                      ${sc.more && sc.next_offset != null ? `<button type="button" class="btn sm primary drw-sv-page-btn exec-btn" data-doc-id="${esc(sc.doc_id)}" data-offset="${esc(sc.next_offset)}">下一段</button>` : ""}
                      <button type="button" class="btn sm" id="drwToggleSvSource" aria-pressed="false">源码</button>
                      ${exportTarget ? `<button type="button" class="btn sm" id="drwOpenSvExportDir">打开文件位置</button>` : ""}
                    </div>
                  </div>
                  ${figs.length ? `
                    <div class="sv-fig-bar">
                      <span class="parse-meta">已提取 ${figs.length} 张原图（已在正文内联渲染）：</span>
                      ${figs.map((f) => `<button type="button" class="btn sm drw-open-sv-fig-btn" data-path="${esc(f.saved_path || "")}">打开原图 #${esc(f.index)} (${Math.max(1, Math.round((f.bytes || 0) / 1024))} KB)</button>`).join("")}
                    </div>` : ""}
                  <div class="md-preview sciverse-md-box" id="drwSvExcerptBox">${renderedHtml}</div>
                  <pre class="pre-viewer sciverse-md-box hidden" id="drwSvSourceBox">${esc(sc.text || "")}</pre>
                </div>
              `;
              mountEl.querySelectorAll(".ext-link-btn").forEach((linkBtn) => {
                onAction(linkBtn, "click", async () => openExternalUrl(linkBtn.dataset.url));
              });
              const toggleBtn = mountEl.querySelector("#drwToggleSvSource");
              toggleBtn?.addEventListener("click", () => {
                const showRaw = toggleBtn.getAttribute("aria-pressed") !== "true";
                toggleBtn.setAttribute("aria-pressed", String(showRaw));
                toggleBtn.textContent = showRaw ? "渲染预览" : "源码";
                mountEl.querySelector("#drwSvExcerptBox")?.classList.toggle("hidden", showRaw);
                mountEl.querySelector("#drwSvSourceBox")?.classList.toggle("hidden", !showRaw);
              });
              onAction(mountEl.querySelector("#drwOpenSvExportDir"), "click", async () => {
                if (exportTarget) await revealLocalPathInSystem(exportTarget, "local");
              });
              mountEl.querySelectorAll(".drw-open-sv-fig-btn").forEach((b) => {
                onAction(b, "click", async () => {
                  if (b.dataset.path) await revealLocalPathInSystem(b.dataset.path, "local");
                });
              });
              mountEl.querySelectorAll(".drw-sv-page-btn").forEach((b) => {
                onAction(b, "click", async () => {
                  const nextRes = await callTool(
                    "search_sciverse",
                    {
                      mode: "content",
                      docId: b.dataset.docId,
                      offset: Number(b.dataset.offset || 0),
                      chars: 6000,
                      downloadFigures: true,
                      title: paper.title || undefined,
                      year: paper.year || undefined,
                      paperKey: paper.paper_key,
                      saveDir: getChosenSaveDir(),
                      preserveActiveRun: true
                    },
                    `正在读取 SciVerse 原文切片 (offset=${b.dataset.offset})...`,
                    b
                  );
                  renderDetailSciverseResult(nextRes);
                });
              });
            } else if (sm && Array.isArray(sm.items) && sm.items.length) {
              const m0 = sm.items[0] || {};
              const sp = m0.schema_paper || {};
              const ents = m0.entities || [];
              const rels = m0.relations || [];
              const evs = m0.evidence || [];
              mountEl.innerHTML = `
                <div class="section-box" style="border-color:var(--accent);">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap: var(--space-2); flex-wrap:wrap; margin-bottom: var(--space-2);">
                    <h4 style="margin:0; color:var(--accent);">SciVerse Paper Schema 复现与方法材料包 (<code>${esc(m0.schema_id || "")}</code> · goal: ${esc(sm.goal)})</h4>
                    <div class="task-items">
                      ${sm.exported_materials_path ? `<button type="button" class="btn sm primary" id="drwOpenSvMatFile">预览</button>` : ""}
                      ${res?.exportedSaveDir || sm.exported_materials_path ? `<button type="button" class="btn sm" id="drwOpenSvMatDir">打开文件位置</button>` : ""}
                    </div>
                  </div>
                  <div style="font-size: var(--type-caption); line-height:1.6; display:flex; flex-direction:column; gap: var(--space-1); margin-bottom: var(--space-2);">
                    ${sp.research_problem ? `<div><strong>研究问题：</strong>${esc(sp.research_problem)}</div>` : ""}
                    ${sp.central_contribution ? `<div><strong>核心贡献：</strong>${esc(sp.central_contribution)}</div>` : ""}
                    ${sp.headline_result ? `<div><strong>主要实验结论：</strong>${esc(sp.headline_result)}</div>` : ""}
                  </div>
                  <div style="font-size: var(--type-caption); max-height: var(--preview-max); overflow-y:auto; background:var(--bg-primary); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); border:1px solid var(--border-primary);">
                    <div style="margin-bottom: var(--space-2);"><strong>结构对象 Entities (${ents.length})：</strong></div>
                    ${ents.slice(0, 18).map((eItem) => `<div style="margin-bottom: var(--space-1);">• <span class="pill static">${esc(eItem.entity_type || "Entity")}${eItem.entity_subtype ? `/${esc(eItem.entity_subtype)}` : ""}</span> <strong>${esc(eItem.name || eItem.title || "")}</strong>: ${esc(String(eItem.text || "").slice(0, 180))}</div>`).join("")}
                    ${rels.length ? `<div style="margin: var(--space-2) 0 var(--space-1);"><strong>内部逻辑关系 Relations (${rels.length})：</strong></div>` + rels.slice(0, 12).map((rItem) => `<div>• <code>${esc(rItem.source_entity?.name || rItem.source_local_id || "?")}</code> ➔ <strong>${esc(rItem.relation_type)}</strong> ➔ <code>${esc(rItem.target_entity?.name || rItem.target_local_id || "?")}</code></div>`).join("") : ""}
                    ${evs.length ? `<div style="margin: var(--space-2) 0 var(--space-1);"><strong>结构化证据 Evidence (${evs.length})：</strong></div>` + evs.slice(0, 15).map((evItem) => `<div>• <code>[${esc((evItem.hot_groups || []).join(","))}] ${esc(evItem.key || "")}</code>: ${esc(String(evItem.value_text || "").slice(0, 180))}</div>`).join("") : ""}
                  </div>
                </div>
              `;
              onAction(mountEl.querySelector("#drwOpenSvMatFile"), "click", async () => {
                if (sm.exported_materials_path) await inspectRunFile("local", sm.exported_materials_path);
              });
              onAction(mountEl.querySelector("#drwOpenSvMatDir"), "click", async () => {
                const target = sm.exported_materials_path || res?.exportedSaveDir;
                if (target) await revealLocalPathInSystem(target, "local");
              });
            }
          };
          onAction(container.querySelector("#drwFetchSciverseContent"), "click", async (e) => {
            const firstChunkOffset = svChunks[0]?.offset ? Math.max(0, Number(svChunks[0].offset) - 300) : 0;
            const res = await callTool(
              "search_sciverse",
              {
                mode: "content",
                docId: svDocId || undefined,
                id: !svDocId ? (doi || paper.sciverse_unique_id || undefined) : undefined,
                query: !svDocId && !doi ? paper.title : undefined,
                offset: firstChunkOffset,
                chars: 6000,
                downloadFigures: true,
                title: paper.title || undefined,
                year: paper.year || undefined,
                paperKey: paper.paper_key,
                saveDir: getChosenSaveDir(),
                preserveActiveRun: true
              },
              "正在从 SciVerse 读取论文原文 Markdown 切片并提取正文高清原图...",
              e.currentTarget
            );
            renderDetailSciverseResult(res);
            showBanner("已读取 SciVerse 原文 Markdown 切片并同步提取正文配图！", "success", res?.exportedSaveDir || null, "打开文件夹");
          });
          container.querySelectorAll(".drw-read-chunk-btn").forEach((btn) => {
            onAction(btn, "click", async () => {
              const res = await callTool(
                "search_sciverse",
                {
                  mode: "content",
                  docId: btn.dataset.docId || svDocId || undefined,
                  offset: Number(btn.dataset.offset || 0),
                  chars: 6000,
                  downloadFigures: true,
                  title: paper.title || undefined,
                  year: paper.year || undefined,
                  paperKey: paper.paper_key,
                  saveDir: getChosenSaveDir(),
                  preserveActiveRun: true
                },
                `正在读取该片段前后的 SciVerse 原文上下文 (offset=${btn.dataset.offset})...`,
                btn
              );
              renderDetailSciverseResult(res);
              showBanner("已展开该处的 SciVerse 原文上下文与配图！", "success");
            });
          });
          onAction(container.querySelector("#drwFetchSciverseMaterials"), "click", async (e) => {
            const res = await callTool(
              "search_sciverse",
              {
                mode: "schema-materials",
                schemaId: svSchemaId || undefined,
                id: !svSchemaId && doi ? doi : undefined,
                query: !svSchemaId && !doi ? paper.title : undefined,
                goal: "reproduction",
                title: paper.title || undefined,
                year: paper.year || undefined,
                paperKey: paper.paper_key,
                saveDir: getChosenSaveDir(),
                preserveActiveRun: true
              },
              "正在从 SciVerse Paper Schema 提取论文结构拆解与复现材料包...",
              e.currentTarget
            );
            renderDetailSciverseResult(res);
            showBanner("已提取 SciVerse Paper Schema 结构拆解与复现材料包！", "success", res?.exportedSaveDir || null, "打开文件夹");
          });
          const renderDetailSubBundle = (subBundle, labelTitle) => {
            const mountEl = container.querySelector("#drwInlineRelatedMount");
            if (!mountEl || !subBundle) return;
            const subPapers = subBundle.papers || [];
            const candidates = subBundle.run?.author_candidates || [];
            const candidateHtml = authorCandidateRows(candidates, esc(paper.paper_key));
            mountEl.innerHTML = `
              <div class="inline-subrun-drawer">
                <div class="inline-subrun-header">
                  <strong>${esc(labelTitle)}（${subPapers.length || candidates.length} 条）</strong>
                  <div class="task-items">
                    <button class="btn" id="drwSubJumpGraph">查看图谱</button>
                    <button class="btn" id="drwSubPromoteMain">在结果页打开</button>
                  </div>
                </div>
                ${subPapers.length ? `<div class="paper-list" id="drwSubPapersList" data-origin-run="${esc(subBundle.runId)}">${subPapers.map(p => renderPaperCardHtml(p, true)).join("")}</div>` : candidates.length ? `<div class="candidate-list">${candidateHtml}</div>` : "没有找到相关文献。"}
              </div>`;
            const subListEl = mountEl.querySelector("#drwSubPapersList");
            if (subListEl) bindPaperListEvents(subListEl, subPapers);
            mountEl.querySelectorAll(".candidate-list .sub-cand-works-btn").forEach(btn => {
              onAction(btn, "click", () => lookupCandidate(btn, paper, renderDetailSubBundle));
            });
            mountEl.querySelector("#drwSubJumpGraph")?.addEventListener("click", () => {
              state.graphSelectedNodeId = paper.paper_key;
              closeDetailView();
              switchTab("graph");
              renderRelationshipGraph(state.panelData);
            });
            onAction(mountEl.querySelector("#drwSubPromoteMain"), "click", async () => {
              closeDetailView();
              switchTab("results");
              await callTool("manage_runs", { operation: "load", runId: subBundle.runId }, "正在切换为主结果视图...");
            });
          };
          const previous = state.inlineSubRuns.get(paper.paper_key);
          if (previous) renderDetailSubBundle(previous.bundle, previous.label);
          container.querySelectorAll(".anchor-author-btn").forEach((btn) => {
            onAction(btn, "click", () => {
              const author = paper.authors?.[Number(btn.dataset.idx)];
              if (author) return lookupAuthor(btn, paper, author, renderDetailSubBundle);
            });
          });
          container.querySelectorAll(".drw-rel-btn").forEach((btn) => {
            onAction(btn, "click", () => lookupRelated(btn, paper, renderDetailSubBundle));
          });
          onAction(container.querySelector("#drwCopyDoiBtn"), "click", async () => {
            if (!doi) return;
            await copyTextToClipboard(doi);
            showBanner(`已复制 DOI：${doi}`, "success");
          });
          onAction(container.querySelector("#drwCopySingleCite"), "click", async () => {
            const authorsList = (paper.authors || []).map((a) => a.name).filter(Boolean);
            const gbtAuthors =
              authorsList.length > 3 ? `${authorsList.slice(0, 3).join(", ")}, 等` : authorsList.join(", ") || "佚名";
            const citeStr = `[1] ${gbtAuthors}. ${paper.title || "Untitled"}[J]. ${journalStr || "Academic Venue"}${paper.year ? `, ${paper.year}` : ""}${doi ? `. DOI:${doi}` : ""}.`;
            await copyTextToClipboard(citeStr);
            showBanner("已复制该文献的 GB/T 7714 引用格式！", "success");
          });
          const buildSingleBib = () => {
            const authors = (paper.authors || []).map((a) => a.name).filter(Boolean);
            const key = ((authors[0] || "paper").split(/\s+/).pop().replace(/[^A-Za-z0-9]/g, "").toLowerCase() || "paper") + (paper.year || "nd");
            const ji = paper.journal_info || {};
            return [`@article{${key},`, `  title = {${paper.title || "Untitled"}},`, `  author = {${authors.join(" and ") || "Unknown"}},`,
              paper.year ? `  year = {${paper.year}},` : null, journalStr ? `  journal = {${journalStr}},` : null,
              ji.volume ? `  volume = {${ji.volume}},` : null, ji.pages ? `  pages = {${ji.pages}},` : null,
              doi ? `  doi = {${doi}},` : null, `}`].filter(Boolean).join("\n");
          };
          const buildSingleRis = () => {
            const authors = (paper.authors || []).map((a) => a.name).filter(Boolean);
            const ji = paper.journal_info || {};
            return [`TY  - JOUR`, `TI  - ${paper.title || "Untitled"}`, ...authors.map((a) => `AU  - ${a}`),
              paper.year ? `PY  - ${paper.year}` : null, journalStr ? `JO  - ${journalStr}` : null,
              ji.volume ? `VL  - ${ji.volume}` : null, doi ? `DO  - ${doi}` : null, "ER  -"].filter(Boolean).join("\n");
          };
          onAction(container.querySelector("#drwCopyBibtex"), "click", async () => {
            await copyTextToClipboard(buildSingleBib());
            showBanner("已复制该文献的 BibTeX 引用格式！", "success");
          });
          onAction(container.querySelector("#drwCopyRis"), "click", async () => {
            await copyTextToClipboard(buildSingleRis());
            showBanner("已复制该文献的 RIS 引用格式！", "success");
          });
          onAction(container.querySelector("#drwResolveOa"), "click", async (e) => {
            if (!seedId) return;
            const res = await callTool(
              "resolve_oa_and_pdf",
              { action: "resolve_oa", inputIdOrRun: seedId, paperKey: paper.paper_key, unpaywall: "auto", preserveActiveRun: true },
              "正在深度定位 OA 开放获取全文链接 (+Unpaywall)...",
              e.currentTarget
            );
            const updated = findUpdatedPaper(paper.paper_key, res?.subRun?.papers?.[0] || paper);
            const oaCount = updated?.oa_locations?.length || 0;
            const pdfCount = paperPdfUrls(updated).length;
            showBanner(
              pdfCount > 0
                ? `已定位到 ${pdfCount} 个免费 OA PDF 直链，可直接点击下载！`
                : oaCount > 0
                  ? `已核查到 ${oaCount} 个来源链接（未发现免登录直接 PDF 流，可点击浏览器打开）。`
                  : "未在公开 OA 源与 Unpaywall 中检索到免费全文副本。",
              pdfCount > 0 ? "success" : "info"
            );
            refreshDetail(updated);
          });
          onAction(container.querySelector("#drwFetchEpmcAll"), "click", async (e) => {
            const saveDir = getChosenSaveDir();
            const epmcId = pmcid || doi || paper.identifiers?.pmid?.[0] || "";
            const res = await callTool(
              "search_epmc",
              {
                id: epmcId || undefined,
                query: epmcId ? undefined : paper.title,
                fetchMode: "suppl",
                limit: 5,
                saveDir,
                preserveActiveRun: true
              },
              `正在从 Europe PMC 检索并下载 SI 补充材料包至 ${saveDir} ...`,
              e.currentTarget
            );
            if (res?.exportedSaveDir) {
              showBanner(
                `EPMC SI 补充材料包已解压保存至：${res.exportedSaveDir}`,
                "success",
                res.exportedSaveDir,
                "打开文件夹"
              );
              refreshDetail(findUpdatedPaper(paper.paper_key, { ...paper, epmc_saved_dir: res.exportedSaveDir }));
            } else {
              showBanner(
                "Europe PMC 暂未收录该论文的独立 SI 补充材料压缩包（仅开放获取 PMC 归档文章提供直下 SI），请在上方「原文来源」中打开出版商页面下载。",
                "warn"
              );
            }
          });
          onAction(container.querySelector("#drwToggleBasket"), "click", async () => {
            await callTool("manage_basket", {
              action: paper.in_basket ? "remove" : "add",
              paper,
              paperKey: paper.paper_key
            });
            showBanner(paper.in_basket ? "已从收藏篮移出" : "已加入收藏篮！", "success");
            refreshDetail(findUpdatedPaper(paper.paper_key, paper));
          });
          onAction(container.querySelector("#drwSendPaperChat"), "click", async () => {
            await sendToChat(buildPaperAnalysisDraft(findUpdatedPaper(paper.paper_key, paper)));
          });
        }, paper.paper_key || paper.title);
        detailReturn.paper = paper;
      }

      function inspectRawResultItem(item) {
        const title = item.title || item.id || `检索结果 #${item.index || ""}`;
        const url = item.link || item.url || "";
        const pdfUrl = item.pdfUrl || "";
        const dois = item.extracted_dois || [];
        const candPaper = item.candidate_paper;
        const inBasket = Boolean(candPaper?.in_basket);

        const figuresHtml = Array.isArray(item.figures) && item.figures.length
          ? `<div class="section-box">
              <h4>专利附图 (${item.figures.length} 张，点击可在浏览器查看高清原图)</h4>
              <div style="display:flex; flex-wrap:wrap; gap: var(--space-2);">
                ${item.figures
                  .slice(0, 8)
                  .map(
                    (fg, i) =>
                      `<button class="btn sm fig-open-btn" data-url="${esc(fg.imageUrl || fg.thumbnailUrl)}">附图 ${i + 1}</button>`
                  )
                  .join("")}
              </div>
            </div>`
          : "";

        const html = `
          <div class="section-box">
            <h4>条目操作与全文获取</h4>
            <div style="display:flex; flex-wrap:wrap; gap: var(--space-2); margin-bottom: var(--space-3);">
              ${candPaper ? `<button class="btn sm ${inBasket ? "success" : "primary"}" id="rawToggleBasket">${inBasket ? "已在收藏篮 (点击移出)" : "加入收藏篮"}</button>` : ""}
              ${pdfUrl ? `<button class="btn sm success exec-btn" id="rawDownloadPdf">下载PDF到保存位置</button>` : ""}
              ${dois.map((d) => `<button class="btn sm primary raw-lookup-doi exec-btn" data-doi="${esc(d)}">补全标准题录 (${esc(d)})</button>`).join("")}
              ${url ? `<button class="btn sm" id="rawOpenUrl">在浏览器中打开原网页</button>` : ""}
              <button class="btn sm" id="rawSendChat">发送给对话 AI 分析</button>
            </div>
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--space-2); font-size: var(--type-caption);">
              ${item.year ? `<div><strong>年份：</strong>${esc(item.year)}</div>` : ""}
              ${item.publicationInfo ? `<div><strong>来源信息：</strong>${esc(item.publicationInfo)}</div>` : ""}
              ${item.citedBy !== undefined ? `<div><strong>Google Scholar 被引：</strong><span class="pill info static">${esc(item.citedBy)}</span></div>` : ""}
              ${item.publicationNumber ? `<div><strong>专利公开号：</strong><code>${esc(item.publicationNumber)}</code></div>` : ""}
              ${item.inventor ? `<div><strong>发明人：</strong>${esc(item.inventor)}</div>` : ""}
              ${item.assignee ? `<div><strong>申请人/机构：</strong>${esc(item.assignee)}</div>` : ""}
              ${item.publicationDate ? `<div><strong>公开日期：</strong>${esc(item.publicationDate)}</div>` : ""}
            </div>
          </div>
          ${item.snippet || item.text || item.markdown ? `
          <div class="section-box">
            <h4>摘要片段 / 正文摘录</h4>
            ${item.markdown
              ? `<div class="md-preview file-preview-body">${MarkdownView.renderMarkdown(item.markdown)}</div>`
              : `<div style="font-size: var(--type-meta); line-height:1.65; white-space:pre-wrap; background:var(--bg-primary); padding: var(--space-3); border-radius: var(--radius-sm); border:1px solid var(--border-primary); max-height: var(--preview-max); overflow-y:auto;">${esc(item.text || item.snippet)}</div>`}
          </div>` : ""}
          ${figuresHtml}
        `;
        openDetailView(
          item.serper_type === "patents" ? "专利详情" : "检索条目详情",
          title,
          html,
          (container) => {
            onAction(container.querySelector("#rawOpenUrl"), "click", async () => openExternalUrl(url));
            container.querySelectorAll(".fig-open-btn").forEach((btn) => {
              onAction(btn, "click", async () => openExternalUrl(btn.dataset.url));
            });
            onAction(container.querySelector("#rawToggleBasket"), "click", async () => {
              if (!candPaper) return;
              const res = await callTool("manage_basket", {
                action: inBasket ? "remove" : "add",
                paper: candPaper,
                paperKey: candPaper.paper_key
              });
              showBanner(inBasket ? "已从收藏篮移出" : "已加入收藏篮！", "success");
              const updatedRaw = (res?.activeRun?.results || []).find((r) => r.index === item.index) || {
                ...item,
                candidate_paper: { ...candPaper, in_basket: !inBasket }
              };
              inspectRawResultItem(updatedRaw);
            });
            onAction(container.querySelector("#rawDownloadPdf"), "click", async (e) => {
              const saveDir = getChosenSaveDir();
              const res = await callTool(
                "resolve_oa_and_pdf",
                {
                  action: "download_pdf",
                  pdfUrl,
                  doi: dois[0] || undefined,
                  title: item.title || undefined,
                  year: item.year || undefined,
                  paperKey: candPaper?.paper_key || undefined,
                  saveDir
                },
                `正在下载 PDF 并保存到 ${saveDir} ...`,
                e.currentTarget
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
            container.querySelectorAll(".raw-lookup-doi").forEach((btn) => {
              onAction(btn, "click", async () => {
                closeDetailView();
                switchTab("results");
                await callTool(
                  "lookup_paper",
                  { id: btn.dataset.doi },
                  `正在精确核验 DOI ${btn.dataset.doi} 的标准题录...`,
                  btn
                );
              });
            });
            onAction(container.querySelector("#rawSendChat"), "click", async () => {
              await sendToChat(buildRawItemDraft(item));
            });
          }
        );
      }

      async function inspectRunFile(runId, relPath) {
        const res = await callTool("read_run_file", { runId, relativePath: relPath, maxChars: 120000 }, "正在读取文件...");
        if (!res) return;
        const isMarkdown = Boolean(res.isMarkdown || /\.md$/i.test(res.fullPath || relPath || ""));
        const isImage = Boolean(res.imageDataUri);
        const displayName = String(res.relativePath || relPath || "").split(/[\\/]/).pop() || relPath;
        let fullText = res.content || "";
        let mergedImages = { ...(res.inlineImages || {}) };
        let nextOffset = res.truncated ? res.nextOffset : null;
        const totalChars = res.totalChars || fullText.length;
        const renderedMd = isMarkdown ? MarkdownView.renderMarkdown(fullText, mergedImages) : "";
        const bodyContent = isImage
          ? `<figure class="md-figure"><img src="${esc(res.imageDataUri)}" alt="${esc(displayName)}"></figure>`
          : isMarkdown
            ? `<div class="md-preview file-preview-body" id="fileMdPreview">${renderedMd}</div><pre class="pre-viewer file-preview-body hidden" id="fileRawSource">${esc(fullText)}</pre>`
            : `<pre class="pre-viewer file-preview-body" id="filePlainPreview">${esc(fullText)}</pre>`;
        const html = `
          <div class="section-box">
            <div class="file-preview-head">
              <div>
                <div class="parse-meta"><strong>${esc(displayName)}</strong> · ${(res.size || 0).toLocaleString()} 字节</div>
                <div class="parse-meta file-preview-path"><code>${esc(res.fullPath)}</code></div>
              </div>
              <div class="task-items">
                ${isMarkdown ? `<button type="button" class="btn sm primary" id="btnToggleMdSource" aria-pressed="false">源码</button>` : ""}
                <button type="button" class="btn sm ${isMarkdown ? "" : "primary"}" id="btnRevealFileDir">打开文件位置</button>
              </div>
            </div>
            ${res.truncated ? `<div class="file-preview-pager" id="filePreviewPager">
              <span class="parse-meta" id="filePagerText">已加载前 ${res.nextOffset.toLocaleString()} / ${totalChars.toLocaleString()} 字符</span>
              <button type="button" class="btn sm primary exec-btn" id="btnLoadNextFileSlice">继续加载下一段</button>
            </div>` : ""}
          </div>
          <div class="section-box">${bodyContent}</div>
        `;
        openDetailView("文件预览", displayName, html, (container) => {
          const bindMdLinks = (rootEl) => {
            rootEl.querySelectorAll(".ext-link-btn").forEach((linkBtn) => {
              onAction(linkBtn, "click", async () => openExternalUrl(linkBtn.dataset.url));
            });
          };
          bindMdLinks(container);
          const toggleBtn = container.querySelector("#btnToggleMdSource");
          toggleBtn?.addEventListener("click", () => {
            const showRaw = toggleBtn.getAttribute("aria-pressed") !== "true";
            toggleBtn.setAttribute("aria-pressed", String(showRaw));
            toggleBtn.textContent = showRaw ? "渲染预览" : "源码";
            container.querySelector("#fileMdPreview")?.classList.toggle("hidden", showRaw);
            container.querySelector("#fileRawSource")?.classList.toggle("hidden", !showRaw);
          });
          onAction(container.querySelector("#btnLoadNextFileSlice"), "click", async (e) => {
            if (nextOffset == null) return;
            const more = await callTool("read_run_file", { runId, relativePath: relPath, offset: nextOffset, maxChars: 120000 }, "正在加载下一段内容...", e.currentTarget);
            if (!more) return;
            fullText += more.content || "";
            if (more.inlineImages) Object.assign(mergedImages, more.inlineImages);
            nextOffset = more.truncated ? more.nextOffset : null;
            if (isMarkdown) {
              const mdEl = container.querySelector("#fileMdPreview");
              if (mdEl) { mdEl.innerHTML = MarkdownView.renderMarkdown(fullText, mergedImages); bindMdLinks(mdEl); }
              const rawEl = container.querySelector("#fileRawSource");
              if (rawEl) rawEl.textContent = fullText;
            } else {
              const plainEl = container.querySelector("#filePlainPreview");
              if (plainEl) plainEl.textContent = fullText;
            }
            const pagerText = container.querySelector("#filePagerText");
            if (nextOffset == null) {
              container.querySelector("#filePreviewPager")?.classList.add("hidden");
            } else if (pagerText) {
              pagerText.textContent = `已加载前 ${nextOffset.toLocaleString()} / ${totalChars.toLocaleString()} 字符`;
            }
          });
          onAction(container.querySelector("#btnRevealFileDir"), "click", async () => {
            await callTool("read_run_file", { runId, relativePath: relPath, revealInFolder: true });
          });
        });
      }
