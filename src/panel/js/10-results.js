      function computePaperRecommendScore(p) {
        if (!p) return -999;
        let score = 0;
        const idx = Math.max(1, Number(p.index) || 1);
        score += Math.max(0, 18 - (idx - 1) * 0.8);
        const vr = p.venue_rank || {};
        const badgesStr = [...(vr.badges || []), vr.cas_up || "", vr.jcr || "", vr.ccf ? `CCF ${vr.ccf}` : ""].join(" ");
        if (vr.is_top_tier) score += 35;
        if (/1区|TOP/i.test(badgesStr)) score += 20;
        else if (/Q1|CCF[\s-]*A/i.test(badgesStr)) score += 14;
        if (vr.warning) score -= 40;
        const ifVal = Number(vr.if);
        if (Number.isFinite(ifVal) && ifVal > 0) {
          score += Math.min(30, ifVal * 1.1);
        }
        const cites = Math.max(0, Number(p.citation_count) || 0);
        score += Math.log10(cites + 1) * 14;
        const yr = Number(p.year) || 0;
        if (yr >= 2000 && yr <= 2030) {
          score += Math.max(0, (yr - 2015) * 1.4);
        }
        return score;
      }

      // Counts describe the whole batch. The keyword narrows only the visible rows.
      const PAPER_FILTERS = {
        all: { label: "全部", matches: () => true },
        top_tier: {
          label: "顶刊/1区/Q1", title: "筛选中科院 1 区 / TOP / JCR Q1 / CCF-A / IF≥10 的顶刊文献",
          matches: p => p.venue_rank?.is_top_tier
        },
        has_pdf: { label: "有 PDF", matches: p => p.local_pdf_path || paperPdfUrls(p).length },
        not_in_zotero: { label: "未入 Zotero", matches: p => !p.zotero_match?.matched },
        has_abstract: { label: "含完整摘要", matches: p => p.abstract && String(p.abstract).trim() },
        excluded: { label: "已排除", matches: p => p.handoff_stage === "excluded" }
      };

      function matchesPaperFilter(paper, key) {
        if (paper.handoff_stage === "excluded" && key !== "all" && key !== "excluded") return false;
        return PAPER_FILTERS[key].matches(paper);
      }

      function filterAndSortPapers(papers) {
        const kw = (state.resultKeyword || "").trim().toLowerCase();
        const flt = state.resultFilter || "all";
        const srt = state.resultSort || "default";

        const filtered = (papers || []).filter((p) => {
          if (!matchesPaperFilter(p, flt)) return false;
          if (kw) {
            const hay = [
              p.title || "",
              p.abstract || "",
              safeTldrStr(p),
              safeJournalStr(p),
              p.venue_rank?.summary || "",
              ...(p.venue_rank?.badges || []),
              ...(p.user_tags || []),
              p.user_note || "",
              ...(p.authors || []).map((a) => a.name || ""),
              ...(p.identifiers?.doi || []),
              String(p.year || "")
            ]
              .join(" ")
              .toLowerCase();
            if (!hay.includes(kw)) return false;
          }
          return true;
        });

        return filtered.sort((a, b) => {
          if (flt !== "excluded") {
            const aEx = a.handoff_stage === "excluded" ? 1 : 0;
            const bEx = b.handoff_stage === "excluded" ? 1 : 0;
            if (aEx !== bEx) return aEx - bEx;
          }
          if (srt === "recommended" || srt === "comprehensive") {
            const sa = computePaperRecommendScore(a);
            const sb = computePaperRecommendScore(b);
            if (sb !== sa) return sb - sa;
          } else if (srt === "citations_desc") {
            const ca = a.citation_count !== undefined && a.citation_count !== null ? Number(a.citation_count) : -1;
            const cb = b.citation_count !== undefined && b.citation_count !== null ? Number(b.citation_count) : -1;
            if (cb !== ca) return cb - ca;
          } else if (srt === "if_desc") {
            const ia = a.venue_rank?.if !== undefined && a.venue_rank?.if !== null ? Number(a.venue_rank.if) : -1;
            const ib = b.venue_rank?.if !== undefined && b.venue_rank?.if !== null ? Number(b.venue_rank.if) : -1;
            if (ib !== ia) return ib - ia;
          } else if (srt === "year_desc") {
            const ya = Number(a.year) || 0;
            const yb = Number(b.year) || 0;
            if (yb !== ya) return yb - ya;
          }
          return (a.index || 0) - (b.index || 0);
        });
      }

      function updateBatchSelectionCountUi() {
        const countEl = document.getElementById("selectedPapersCount");
        if (countEl) {
          countEl.textContent = String(state.selectedPapers.size);
          countEl.classList.toggle("hidden-count", state.selectedPapers.size === 0);
        }
        const chkAll = document.getElementById("chkSelectAllPapers");
        const visibleCards = [...document.querySelectorAll("#mainPapersList > .paper-card[data-paper-key]")];
        if (chkAll) {
          const selected = visibleCards.filter(el => state.selectedPapers.has(el.dataset.paperKey)).length;
          chkAll.checked = selected > 0 && selected === visibleCards.length;
          chkAll.indeterminate = selected > 0 && !chkAll.checked;
          chkAll.disabled = !visibleCards.length;
        }
      }

      function setTabCount(id, count) {
        const badge = document.getElementById(id);
        badge.textContent = String(count);
        badge.classList.toggle("hidden", !count);
      }

      function emptyLibrary(icon, title, hint) {
        return `<div class="empty-library">
          <svg class="ui-icon" aria-hidden="true"><use href="#ui-${icon}"/></svg>
          <strong>${title}</strong><p>${hint}</p>
          <button type="button" class="btn sm new-search">去检索</button>
        </div>`;
      }

      function bindNewSearch(container) {
        container.querySelector(".new-search")?.addEventListener("click", () => {
          switchTab("search");
          switchSearchMode("search");
          document.getElementById("qSearch").focus();
        });
      }

      function renderActiveRun(bundle) {
        const headerEl = document.getElementById("activeRunHeader");
        const contentEl = document.getElementById("activeRunContent");
        const quickEl = document.getElementById("searchTabQuickResults");
        renderSessionNavBar(state.panelData);

        if (!bundle) {
          headerEl.innerHTML = emptyLibrary("files", "还没有检索结果", "输入主题或论文标识符，核对题录后即可收藏或下载。");
          bindNewSearch(headerEl);
          contentEl.innerHTML = "";
          quickEl.innerHTML = "";
          setTabCount("tabCountResults", 0);
          return;
        }

        const r = bundle.run || {};
        const human = r.humanSummary || {};
        const papers = bundle.papers || [];
        const rawResults = Array.isArray(bundle.results) ? bundle.results : [];
        const authorCandidates = Array.isArray(r.author_candidates) ? r.author_candidates : [];
        const deliverableFiles = Array.isArray(bundle.deliverableFiles) ? bundle.deliverableFiles : [];
        const diffData = r.diff || null;

        const totalCount =
          papers.length > 0
            ? papers.length
            : rawResults.length > 0
              ? rawResults.length
              : authorCandidates.length > 0
                ? authorCandidates.length
                : r.gs_citations?.citations?.length
                  ? r.gs_citations.citations.length
                  : bundle.acquisition || r.draw_result || r.auto_cite_result || r.credits_balance || r.sciverse_content || r.sciverse_materials || r.sciverse_evidence?.length
                    ? 1
                    : 0;
        setTabCount("tabCountResults", totalCount);

        const srcMap = r.source_status || r.source_statuses || {};
        const srcBadges = Object.entries(srcMap)
          .map(([src, st]) => {
            const isPubRestricted = st.reason === "publisher_restricted" || String(st.error || "").includes("publisher_restricted");
            const isOk = st.status === "ok";
            const isErr = !isPubRestricted && (st.status === "error" || st.status === "not_found");
            const cls = isOk ? "ok" : isPubRestricted ? "info" : isErr ? "err" : "warn";
            const labelSrc = src.replace(/^serper:\d+:page:\d+$/, "Google检索");
            if (st.fallback_used && (st.fetched || 0) > 0) {
              return `<span class="pill static ok" title="${esc(st.note || JSON.stringify(st))}">${esc(labelSrc)}: 已由开放引文自动补齐 (${esc(st.fetched ?? 0)}条)</span>`;
            }
            if (isPubRestricted) {
              return `<span class="pill static info" title="该出版商在 Semantic Scholar 隐藏了参考文献，已由 OpenAlex / Crossref 提供">${esc(labelSrc)}: 出版商隐藏引文 (已由开放源提供)</span>`;
            }
            const errSuffix = st.error ? ` · ${st.error}` : "";
            const sortScope = st.sort_scope === "retrieved_candidates" ? " · 候选内排序" : "";
            return `<span class="pill static ${cls}" title="${esc(st.note || JSON.stringify(st))}">${esc(labelSrc)}: ${esc(isOk ? `成功 (${st.fetched ?? 0}条)${sortScope}` : `${st.status || "未知"}${errSuffix}`)}</span>`;
          })
          .join(" ");

        const exportedDirNotice = r.exported_save_dir
          ? `<div class="notice success" style="margin-top: var(--space-2);">
              <span>全文与补充材料已保存至：<code>${esc(r.exported_save_dir)}</code></span>
              <button class="btn sm primary" id="btnOpenExportedRunDir">打开该文件夹</button>
            </div>`
          : "";

        const delivFilesHtml = deliverableFiles.length
          ? `<div style="margin-top: var(--space-2); padding-top: var(--space-2); border-top:1px dashed var(--border-primary);">
              <div style="font-size: var(--type-caption);font-weight:600;color:var(--text-secondary);margin-bottom: var(--space-1);">已抓取的全文与补充材料文件（点击直接预览或打开）：</div>
              <div class="file-grid">
                ${deliverableFiles
                  .map(
                    (f) =>
                      `<button class="btn sm success run-file-btn" data-run="${esc(bundle.runId)}" data-path="${esc(f.path)}">${esc(f.path)} (${Math.max(1, Math.round((f.size || 0) / 1024))} KB)</button>`
                  )
                  .join("")}
              </div>
            </div>`
          : "";

        const sourceProblems = Object.values(srcMap).filter(st => st.status !== "ok" && !st.fallback_used);
        headerEl.innerHTML = `
          <div class="run-summary">
            <span id="runTally" aria-live="polite">${totalCount} ${papers.length ? "篇论文" : "条结果"}</span>
            <details class="run-options">
              <summary>${sourceProblems.length ? "部分来源异常" : "检索信息"}${icon("chevron-down")}</summary>
              <div class="run-description">
                ${human.subtitle ? `<p>${esc(human.subtitle)}</p>` : ""}
                ${srcBadges ? `<div class="status-strip">${srcBadges}</div>` : ""}
                <div class="task-items">
                  ${papers.length ? `<button class="btn" id="btnToggleAllAbstracts">${state.expandAllAbstracts ? "收起全部摘要" : "展开全部摘要"}</button>` : ""}
                  <button class="btn" id="btnJumpToGraphFromRun">查看关系图谱</button>
                  <button class="btn" id="btnSendRunToChat">发送到对话筛选</button>
                </div>
              </div>
            </details>
          </div>
          ${exportedDirNotice}
          ${delivFilesHtml}
        `;

        headerEl.querySelector("#btnToggleAllAbstracts")?.addEventListener("click", () => {
          state.expandAllAbstracts = !state.expandAllAbstracts;
          state.expandedAbstracts.clear();
          state.collapsedAbstracts.clear();
          renderActiveRun(bundle);
        });
        headerEl.querySelector("#btnJumpToGraphFromRun")?.addEventListener("click", () => {
          switchTab("graph");
        });
        onAction(headerEl.querySelector("#btnOpenExportedRunDir"), "click", async () => {
          await openLocalPathInSystem(r.exported_save_dir, "local");
        });
        headerEl.querySelectorAll(".run-file-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await inspectRunFile(btn.dataset.run, btn.dataset.path);
          });
        });
        onAction(headerEl.querySelector("#btnSendRunToChat"), "click", async () => {
          const prompt = `我已经完成了文献检索（${human.title || bundle.runId}，共 ${totalCount} 条结果，保存在 \`${bundle.runDir}\`）。请读取该批次的结果文件，帮我按课题相关性做筛选并给出精读建议。`;
          await sendToChat(prompt, { runId: bundle.runId, runDir: bundle.runDir, query: r.query });
        });

        let bodySections = "";

        // 1. PDF Acquisition Summary (if action === fetch_pdf)
        if (bundle.acquisition) {
          const acq = bundle.acquisition;
          const reqId = acq.requested_identity || {};
          const kb = Math.max(1, Math.round((acq.format_checks?.bytes || 0) / 1024));
          const savedPdf = acq.saved_pdf_path || "";
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <h3 class="card-title">PDF 全文文件已就绪</h3>
                <div style="display:flex; gap: var(--space-2);">
                  <button class="btn sm primary" id="btnOpenAcqPdf">用本机默认阅读器打开 PDF</button>
                  ${acq.saved_dir ? `<button class="btn sm" id="btnOpenAcqFolder">打开所在文件夹</button>` : ""}
                </div>
              </div>
              <div style="font-size: var(--type-caption); display:flex; flex-direction:column; gap: var(--space-1);">
                ${reqId.title ? `<div><strong>论文标题：</strong>${esc(reqId.title)}</div>` : ""}
                ${reqId.doi ? `<div><strong>DOI：</strong><code>${esc(reqId.doi)}</code></div>` : ""}
                ${savedPdf ? `<div><strong>保存路径：</strong><code>${esc(savedPdf)}</code></div>` : ""}
                <div><strong>文件大小：</strong>${kb.toLocaleString()} KB · <strong>PDF 头尾校验：</strong>${acq.format_checks?.header && acq.format_checks?.trailer ? "通过" : "异常"}</div>
                <div><strong>首屏身份核对：</strong><span class="pill ok static">${esc(acq.identity?.status || "已保存")}</span></div>
              </div>
            </div>
          `;
        }

        // 2. Author Candidates (if any)
        if (authorCandidates.length > 0) {
          const candCards = authorCandidates
            .map(
              (c, idx) => `
              <div class="paper-card author-cand-card" data-idx="${idx}">
                <div style="display:flex; justify-content:space-between; align-items:center; gap: var(--space-2); flex-wrap:wrap;">
                  <h4 class="paper-title" style="margin:0;">${idx + 1}. ${esc(c.name)} <span style="font-size: var(--type-caption);font-weight:normal;color:var(--text-secondary);">(${esc(c.provider)}: <code>${esc(c.author_id)}</code>)</span></h4>
                  <button class="btn sm primary fetch-author-works-btn exec-btn" data-prov="${esc(c.provider)}" data-id="${esc(c.author_id)}" data-name="${esc(c.name)}">查看该学者代表作</button>
                </div>
                <div class="paper-meta" style="margin-top: var(--space-2); margin-bottom:0;">
                  <span>机构: <strong>${esc((c.affiliations || []).join("；") || "未注明")}</strong></span>
                  ${c.works_count !== undefined ? `<span class="pill static">发表作品: ${esc(c.works_count)}</span>` : ""}
                  ${c.cited_by_count !== undefined ? `<span class="pill info static">总被引: ${esc(c.cited_by_count)}</span>` : ""}
                </div>
              </div>
            `
            )
            .join("");
          bodySections += `<div class="card" style="margin-bottom: var(--space-2);"><h3 class="card-title" style="margin-bottom: var(--space-2);">匹配到的学者列表（点击「查看该学者代表作」拉取论文）</h3><div class="paper-list">${candCards}</div></div>`;
        }

        // 3. Diff Summary
        if (diffData) {
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <h3 class="card-title">两次检索对比结果</h3>
              <div class="status-strip" style="margin: var(--space-2) 0;">
                <span class="pill ok static">新增文献: ${esc(diffData.counts?.added ?? 0)}</span>
                <span class="pill err static">减少文献: ${esc(diffData.counts?.removed ?? 0)}</span>
                <span class="pill warn static">信息更新: ${esc(diffData.counts?.changed ?? 0)}</span>
              </div>
            </div>
          `;
        }

        // 3.5 AI4Scholar Nano Draw / Vectorize Result Card
        if (r.draw_result) {
          const dr = r.draw_result;
          const expFiles = dr.exportedFiles || {};
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <div>
                  <h3 class="card-title">AI4Scholar 科研绘图与矢量化结果 (${esc(dr.action)})</h3>
                  <div style="font-size: var(--type-caption); color:var(--text-secondary); margin-top: var(--space-1);">
                    模型: ${esc(dr.model || "flash")} · 比例: ${esc(dr.aspectRatio || "16:9")} · 分辨率: ${esc(dr.imageSize || "2K")}${dr.creditCost ? ` · 消耗积分: ${esc(dr.creditCost)}` : ""}
                  </div>
                </div>
                <div style="display:flex; gap: var(--space-1); flex-wrap:wrap;">
                  ${expFiles.image_file ? `<button class="btn sm primary open-exp-file-btn" data-path="${esc(expFiles.image_file)}">打开本地图片</button>` : ""}
                  ${expFiles.pdf_file ? `<button class="btn sm success open-exp-file-btn" data-path="${esc(expFiles.pdf_file)}">打开矢量PDF</button>` : ""}
                  ${expFiles.pptx_file ? `<button class="btn sm success open-exp-file-btn" data-path="${esc(expFiles.pptx_file)}">打开可编辑PPTX</button>` : ""}
                  ${dr.imageUrl && dr.action !== "vectorize" ? `<button class="btn sm primary exec-btn" id="btnVectorizeThisImg" data-img="${esc(dr.imageUrl)}">转为矢量 PDF + 可编辑 PPTX</button>` : ""}
                </div>
              </div>
              ${
                dr.imageUrl
                  ? `<div style="margin: var(--space-2) 0; text-align:center; background:var(--bg-secondary); padding: var(--space-2); border-radius: var(--radius-sm); border:1px solid var(--border-primary);">
                      <img src="${esc(safeWebUrl(dr.imageUrl))}" alt="Scientific Figure" style="max-width:100%; max-height: var(--preview-max); border-radius: var(--radius-xs); object-fit:contain;" />
                      <div style="margin-top: var(--space-2); display:flex; justify-content:center; gap: var(--space-2); flex-wrap:wrap;">
                        <button class="btn sm ext-url-direct-btn" data-url="${esc(safeWebUrl(dr.imageUrl))}">浏览器打开原图</button>
                        ${dr.pdfUrl ? `<button class="btn sm ext-url-direct-btn" data-url="${esc(safeWebUrl(dr.pdfUrl))}">下载矢量 PDF</button>` : ""}
                        ${dr.pptxUrl ? `<button class="btn sm ext-url-direct-btn" data-url="${esc(safeWebUrl(dr.pptxUrl))}">下载可编辑 PPTX</button>` : ""}
                      </div>
                    </div>`
                  : ""
              }
              ${dr.optimizedPrompt ? `<div class="section-box" style="margin-top: var(--space-2);"><h4>AI 优化后绘图提示词 (Optimized Prompt)</h4><div style="font-size: var(--type-caption); white-space:pre-wrap;">${esc(dr.optimizedPrompt)}</div></div>` : ""}
              ${dr.critique ? `<div class="section-box" style="margin-top: var(--space-2);"><h4>专家审图与改进建议 (Critique)</h4><div style="font-size: var(--type-caption); white-space:pre-wrap; line-height:1.6;">${esc(dr.critique)}</div></div>` : ""}
            </div>
          `;
        }

        // 3.6 AI4Scholar Auto-Cite Result Card
        if (r.auto_cite_result) {
          const ac = r.auto_cite_result;
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <h3 class="card-title">Auto-Cite 自动引文标注结果（共匹配 ${(ac.references || []).length} 篇真实文献）</h3>
                <div style="display:flex; gap: var(--space-1); flex-wrap:wrap;">
                  <button class="btn sm primary" id="btnCopyAutoCiteText">复制带引用正文</button>
                  ${ac.bibtex ? `<button class="btn sm" id="btnCopyAutoCiteBib">复制 BibTeX</button>` : ""}
                </div>
              </div>
              <pre class="pre-viewer" id="autoCiteTextBox" style="margin-bottom: var(--space-2);">${esc(ac.annotatedText || "")}</pre>
              ${
                Array.isArray(ac.references) && ac.references.length
                  ? `<div class="section-box">
                      <h4>自动匹配的参考文献列表（下方卡片可一键存入 Zotero 或加入收藏篮）</h4>
                      <div style="font-size: var(--type-caption); line-height:1.6; display:flex; flex-direction:column; gap: var(--space-1);">
                        ${ac.references.map((ref, idx) => `<div><strong>[${esc(ref.number || idx + 1)}]</strong> ${esc(ref.formatted || ref.title || "")}</div>`).join("")}
                      </div>
                    </div>`
                  : ""
              }
            </div>
          `;
        }

        // 3.7 AI4Scholar Google Scholar Citations (gs-cite) & Credits Balance Card
        if (r.gs_citations) {
          const gc = r.gs_citations;
          const citeItems = Array.isArray(gc.citations) ? gc.citations : [];
          const citeLinks = Array.isArray(gc.links) ? gc.links : [];
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <h3 class="card-title">Google Scholar 标准引用格式（共 ${citeItems.length} 种格式）</h3>
              </div>
              <div style="display:flex; flex-direction:column; gap: var(--space-2);">
                ${citeItems
                  .map(
                    (c, idx) => `
                  <div style="padding: var(--space-2) var(--space-3); background:var(--bg-primary); border:1px solid var(--border-primary); border-radius: var(--radius-sm); display:flex; justify-content:space-between; align-items:center; gap: var(--space-2);">
                    <div style="font-size: var(--type-caption); line-height:1.5;">
                      <strong style="color:var(--accent); margin-right: var(--space-2);">[${esc(c.title || `格式 ${idx + 1}`)}]</strong>
                      <span>${esc(c.snippet || "")}</span>
                    </div>
                    <button type="button" class="btn sm gs-copy-cite-btn" data-text="${esc(c.snippet || "")}" style="flex-shrink:0;">复制</button>
                  </div>`
                  )
                  .join("")}
              </div>
              ${
                citeLinks.length
                  ? `<div style="margin-top: var(--space-2); display:flex; gap: var(--space-2); flex-wrap:wrap;">
                      ${citeLinks.map((l) => `<button type="button" class="btn sm ext-url-direct-btn" data-url="${esc(safeWebUrl(l.link))}">导出 ${esc(l.name || "文件")}</button>`).join("")}
                    </div>`
                  : ""
              }
            </div>
          `;
        }

        if (r.credits_balance) {
          const cb = r.credits_balance;
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <h3 class="card-title" style="margin-bottom: var(--space-2);">AI4Scholar 账户积分余额</h3>
              <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: var(--space-2); font-size: var(--type-caption);">
                <div><strong>当前可用总积分：</strong><span class="pill ok static">${esc(cb.total_available ?? 0)}</span></div>
                <div><strong>永久积分：</strong>${esc(cb.permanent ?? 0)}</div>
                <div><strong>会员月度剩余：</strong>${esc(cb.member_monthly_remaining ?? 0)}</div>
                <div><strong>当前 Key 已消耗：</strong>${esc(cb.key_credits_used ?? 0)}</div>
              </div>
            </div>
          `;
        }

        // 3.8 SciVerse Fulltext Content & Extracted Figures Card
        if (r.sciverse_content) {
          const sc = r.sciverse_content;
          const figs = Array.isArray(sc.downloaded_figures) ? sc.downloaded_figures : [];
          const prevOff = Math.max(0, Number(sc.offset || 0) - Number(sc.limit || 6000));
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <div>
                  <h3 class="card-title">SciVerse 论文原文 Markdown 切片与原图 (${esc(sc.title || sc.doc_id)})</h3>
                  <div style="font-size: var(--type-caption); color:var(--text-secondary); margin-top: var(--space-1);">
                    doc_id: <code>${esc((sc.doc_id || "").slice(0, 16))}...</code> · 起始偏移: <code>${esc(sc.offset)}</code> · 返回字符: <code>${esc(sc.chars_returned)}</code> · 下一偏移: <code>${esc(sc.next_offset ?? "已到文末")}</code>
                  </div>
                </div>
                <div style="display:flex; gap: var(--space-1); flex-wrap:wrap;">
                  ${sc.offset > 0 ? `<button type="button" class="btn sm run-sv-page-btn exec-btn" data-doc-id="${esc(sc.doc_id)}" data-offset="${prevOff}">上一段 (${prevOff})</button>` : ""}
                  ${sc.more && sc.next_offset != null ? `<button type="button" class="btn sm primary run-sv-page-btn exec-btn" data-doc-id="${esc(sc.doc_id)}" data-offset="${esc(sc.next_offset)}">下一段 (${esc(sc.next_offset)})</button>` : ""}
                  <button type="button" class="btn sm primary" id="btnCopyRunSvExcerpt">复制原文切片</button>
                  ${sc.exported_excerpt_path ? `<button type="button" class="btn sm success open-exp-file-btn" data-path="${esc(sc.exported_excerpt_path)}">打开本地 Markdown</button>` : ""}
                </div>
              </div>
              ${
                figs.length
                  ? `<div class="section-box" style="margin-bottom: var(--space-2);">
                      <h4>已从本段 Markdown 自动提取并保存的高清论文原图 (${figs.length} 张)</h4>
                      <div style="display:flex; flex-wrap:wrap; gap: var(--space-2);">
                        ${figs.map((f) => `<button type="button" class="btn sm success open-exp-file-btn" data-path="${esc(f.saved_path || "")}">打开原图 #${esc(f.index)}: ${esc(f.alt || f.file_name)} (${Math.max(1, Math.round((f.bytes || 0) / 1024))} KB)</button>`).join("")}
                      </div>
                    </div>`
                  : ""
              }
              <pre class="pre-viewer" id="runSvExcerptBox" style="max-height: var(--preview-max);">${esc(sc.text || "")}</pre>
            </div>
          `;
        }

        // 3.9 SciVerse Paper Schema Research Materials Pack Card
        if (r.sciverse_materials && Array.isArray(r.sciverse_materials.items) && r.sciverse_materials.items.length) {
          const sm = r.sciverse_materials;
          const m0 = sm.items[0] || {};
          const sp = m0.schema_paper || {};
          const ents = m0.entities || [];
          const rels = m0.relations || [];
          const evs = m0.evidence || [];
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <div class="card-header">
                <div>
                  <h3 class="card-title">SciVerse Paper Schema 复现与方法材料包 (goal: ${esc(sm.goal)})</h3>
                  <div style="font-size: var(--type-caption); color:var(--text-secondary); margin-top: var(--space-1);">
                    schema_id: <code>${esc(m0.schema_id || "")}</code> · 结构对象 ${ents.length} 项 · 内部关系 ${rels.length} 条 · 结构证据 ${evs.length} 条
                  </div>
                </div>
                <div style="display:flex; gap: var(--space-1); flex-wrap:wrap;">
                  ${sm.exported_materials_path ? `<button type="button" class="btn sm primary open-exp-file-btn" data-path="${esc(sm.exported_materials_path)}">打开本地材料包 Markdown</button>` : ""}
                </div>
              </div>
              <div class="section-box" style="margin-bottom: var(--space-2); font-size: var(--type-caption); line-height:1.6; display:flex; flex-direction:column; gap: var(--space-1);">
                ${sp.research_problem ? `<div><strong>研究问题 (Problem)：</strong>${esc(sp.research_problem)}</div>` : ""}
                ${sp.central_contribution ? `<div><strong>核心贡献 (Contribution)：</strong>${esc(sp.central_contribution)}</div>` : ""}
                ${sp.headline_result ? `<div><strong>主要实验结论 (Headline Result)：</strong>${esc(sp.headline_result)}</div>` : ""}
                ${sp.document_thesis ? `<div><strong>核心论点 (Thesis)：</strong>${esc(sp.document_thesis)}</div>` : ""}
              </div>
              <div class="section-box" style="font-size: var(--type-caption); max-height: var(--preview-max); overflow-y:auto;">
                <h4 style="margin-bottom: var(--space-2);">结构对象 Entities (${ents.length}) / 关系 Relations (${rels.length}) / 证据 Evidence (${evs.length})</h4>
                ${ents.slice(0, 20).map((eItem) => `<div style="margin-bottom: var(--space-1);">• <span class="pill static">${esc(eItem.entity_type || "Entity")}${eItem.entity_subtype ? `/${esc(eItem.entity_subtype)}` : ""}</span> <strong>${esc(eItem.name || eItem.title || "")}</strong>: ${esc(String(eItem.text || "").slice(0, 200))}</div>`).join("")}
                ${rels.length ? `<div style="margin: var(--space-2) 0 var(--space-1);"><strong>内部逻辑关系 Relations：</strong></div>` + rels.slice(0, 15).map((rItem) => `<div>• <code>${esc(rItem.source_entity?.name || rItem.source_local_id || "?")}</code> ➔ <strong>${esc(rItem.relation_type)}</strong> ➔ <code>${esc(rItem.target_entity?.name || rItem.target_local_id || "?")}</code></div>`).join("") : ""}
                ${evs.length ? `<div style="margin: var(--space-2) 0 var(--space-1);"><strong>结构化证据 Evidence：</strong></div>` + evs.slice(0, 18).map((evItem) => `<div>• <code>[${esc((evItem.hot_groups || []).join(","))}] ${esc(evItem.key || "")}</code>: ${esc(String(evItem.value_text || "").slice(0, 200))}</div>`).join("") : ""}
              </div>
            </div>
          `;
        }

        // 3.10 SciVerse Structured Evidence Search Results
        if (Array.isArray(r.sciverse_evidence) && r.sciverse_evidence.length) {
          bodySections += `
            <div class="card" style="margin-bottom: var(--space-2);">
              <h3 class="card-title" style="margin-bottom: var(--space-2);">SciVerse 跨论文结构化证据命中（共 ${r.sciverse_evidence.length} 条）</h3>
              <div style="display:flex; flex-direction:column; gap: var(--space-2); max-height: var(--preview-max); overflow-y:auto;">
                ${r.sciverse_evidence
                  .map(
                    (ev, idx) => `
                  <div style="padding: var(--space-2) var(--space-3); background:var(--bg-primary); border:1px solid var(--border-primary); border-radius: var(--radius-sm); font-size: var(--type-caption);">
                    <div style="display:flex; justify-content:space-between; gap: var(--space-2); flex-wrap:wrap; margin-bottom: var(--space-1);">
                      <strong>#${idx + 1} [${esc((ev.groups || []).join(", "))}] <code>${esc(ev.key || "value")}</code></strong>
                      <span style="font-size: var(--type-caption); color:var(--text-secondary);">${esc(ev.paper_title || ev.schema_id || "")}</span>
                    </div>
                    <div style="white-space:pre-wrap; line-height:1.5;">${esc(ev.value_text || "")}</div>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        }

        // 4. Normalized Papers List with Secondary Sort, Filter Chips, Live Keyword Filter & Batch Actions
        if (papers.length > 0) {
          const filters = Object.entries(PAPER_FILTERS).map(([key, filter]) => {
            const count = papers.filter(p => matchesPaperFilter(p, key)).length;
            const selected = state.resultFilter === key;
            return `<button class="filter-chip ${selected ? "active" : ""}" data-flt="${key}"
              aria-pressed="${selected}" title="${filter.title || filter.label}">${filter.label} (${count})</button>`;
          });
          const zOnline = Boolean(state.panelData?.configStatus?.zotero_local?.online);
          const esConfigured = Boolean(state.panelData?.configStatus?.easyscholar_secret_key?.configured);

          bodySections += `
            <div class="filter-toolbar" id="resultsFilterToolbar">
              <div class="result-search">${icon("search")}
                <input type="text" id="resultKeywordInput" aria-label="在结果中查找" value="${esc(state.resultKeyword)}" placeholder="在结果中查找">
              </div>
              <button class="btn" id="filterPapers" aria-expanded="false" aria-controls="resultOptions">${icon("sliders-horizontal")}筛选与排序</button>
              <label class="checkbox-label choose-all">全选<input type="checkbox" id="chkSelectAllPapers"></label>
              <div id="resultOptions" class="hidden">
                <div class="paper-filters">${filters.join("")}</div>
                <div class="sort-options">
                  <label for="selResultSort">排序方式</label>
                  <select id="selResultSort">
                    <option value="default" ${state.resultSort === "default" ? "selected" : ""}>默认顺序</option>
                    <option value="recommended" ${state.resultSort === "recommended" ? "selected" : ""}>综合推荐</option>
                    <option value="citations_desc" ${state.resultSort === "citations_desc" ? "selected" : ""}>被引次数从高到低</option>
                    <option value="if_desc" ${state.resultSort === "if_desc" ? "selected" : ""}>影响因子从高到低</option>
                    <option value="year_desc" ${state.resultSort === "year_desc" ? "selected" : ""}>发表时间从新到旧</option>
                  </select>
                  ${esConfigured ? `<button class="btn exec-btn" id="btnEnrichRunRanks" title="用 easyScholar 补全这批文献的分区和影响因子">补全分区</button>` : ""}
                </div>
              </div>
              <div class="bulk-tools task-items">
                <span>已选 <span id="selectedPapersCount">${state.selectedPapers.size}</span> 篇</span>
                <button class="btn exec-btn" id="btnBatchAddBasket">收藏</button>
                ${zOnline ? `<button class="btn exec-btn" id="btnBatchSaveZotero">存入 Zotero</button>` : ""}
                <button class="btn exec-btn" id="btnBatchDownloadPdf">下载 OA PDF</button>
                <button class="btn" id="clearPaperSelection">取消选择</button>
              </div>
            </div>
            <div class="paper-list" id="mainPapersList" data-origin-run="${esc(bundle.runId)}"></div>
          `;
        }

        // 5. Raw Results (Serper Google Scholar / Patents / Web, or Exa raw items)
        if (rawResults.length > 0 && papers.length === 0) {
          bodySections += `<div class="paper-list" id="rawResultsList">${rawResults.map(renderRawResultCardHtml).join("")}</div>`;
        } else if (rawResults.length > 0 && papers.length > 0) {
          bodySections += `
            <details class="sub-fold" style="margin-top: var(--space-2);">
              <summary>▸ 展开查看原始网页摘录片段 (${rawResults.length} 条)</summary>
              <div class="paper-list" id="rawResultsList" style="margin-top: var(--space-2);">${rawResults.map(renderRawResultCardHtml).join("")}</div>
            </details>
          `;
        }

        contentEl.innerHTML =
          bodySections ||
          `<div class="card"><p style="margin:0;color:var(--text-secondary);">本次检索未找到匹配文献，建议缩短或更换英文核心关键词后重试。</p></div>`;

        // Bind events
        onAction(contentEl.querySelector("#btnOpenAcqPdf"), "click", async () => {
          const target = bundle.acquisition?.saved_pdf_path || bundle.acquisition?.file || "paper.pdf";
          await callTool("read_run_file", {
            runId: bundle.acquisition?.saved_pdf_path ? "local" : bundle.runId,
            relativePath: target,
            openInSystem: true
          });
        });
        onAction(contentEl.querySelector("#btnOpenAcqFolder"), "click", async () => {
          if (bundle.acquisition?.saved_dir) await openLocalPathInSystem(bundle.acquisition.saved_dir, "local");
        });
        contentEl.querySelectorAll(".open-exp-file-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (btn.dataset.path) await openLocalPathInSystem(btn.dataset.path, "local");
          });
        });
        contentEl.querySelectorAll(".ext-url-direct-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            if (btn.dataset.url) await openExternalUrl(btn.dataset.url);
          });
        });
        onAction(contentEl.querySelector("#btnVectorizeThisImg"), "click", async (e) => {
          const imgUrl = e.currentTarget.dataset.img;
          if (!imgUrl) return;
          const saveDir = getChosenSaveDir();
          await callTool(
            "ai4scholar_draw_and_cite",
            {
              mode: "draw",
              drawAction: "vectorize",
              images: [imgUrl],
              vectorizeMode: "standard",
              saveDir
            },
            "正在将该科研配图转换为矢量 PDF 与可编辑 PPTX 文件...",
            e.currentTarget
          );
          showBanner("已完成矢量化转换，矢量 PDF 与可编辑 PPTX 已保存至默认下载目录！", "success");
        });
        onAction(contentEl.querySelector("#btnCopyAutoCiteText"), "click", async () => {
          const txt = r.auto_cite_result?.annotatedText || "";
          await copyTextToClipboard(txt, contentEl.querySelector("#autoCiteTextBox"));
          showBanner("已复制带引用的学术段落到剪贴板！", "success");
        });
        onAction(contentEl.querySelector("#btnCopyAutoCiteBib"), "click", async () => {
          const bib = r.auto_cite_result?.bibtex || "";
          await copyTextToClipboard(bib);
          showBanner("已复制 BibTeX 参考文献到剪贴板！", "success");
        });
        onAction(contentEl.querySelector("#btnCopyRunSvExcerpt"), "click", async () => {
          const txt = r.sciverse_content?.text || "";
          await copyTextToClipboard(txt, contentEl.querySelector("#runSvExcerptBox"));
          showBanner("已复制 SciVerse 原文 Markdown 切片到剪贴板！", "success");
        });
        contentEl.querySelectorAll(".run-sv-page-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await callTool(
              "search_sciverse",
              {
                mode: "content",
                docId: btn.dataset.docId,
                offset: Number(btn.dataset.offset || 0),
                chars: 6000,
                downloadFigures: true,
                saveDir: getChosenSaveDir()
              },
              `正在读取 SciVerse 原文切片 (offset=${btn.dataset.offset})...`,
              btn
            );
          });
        });
        onAction(contentEl.querySelector("#btnEnrichRunRanks"), "click", async (e) => {
          await callTool(
            "lookup_venue_rank",
            { runId: bundle.runId, preserveActiveRun: true },
            "正在通过 easyScholar 补全当前批次文献的中科院分区与影响因子...",
            e.currentTarget
          );
          showBanner("已完成当前批次文献的期刊等级与分区标注！", "success");
        });

        const mainPapersEl = contentEl.querySelector("#mainPapersList");
        const refreshFilteredMainPapers = () => {
          if (!mainPapersEl) return;
          captureDraftAndFocusState();
          isRebuildingPaperList = true;
          try {
            const visiblePapers = filterAndSortPapers(papers);
            const shown = visiblePapers.length;
            const narrowed = state.resultFilter !== "all" || state.resultKeyword.trim();
            document.getElementById("runTally").textContent = narrowed ? `${shown} / ${papers.length} 篇论文` : `${shown} 篇论文`;
            const sort = contentEl.querySelector("#selResultSort");
            const modified = state.resultFilter !== "all" || state.resultSort !== "default";
            const summary = [
              state.resultFilter !== "all" && PAPER_FILTERS[state.resultFilter].label,
              state.resultSort !== "default" && sort.selectedOptions?.[0]?.textContent
            ].filter(Boolean).join("，");
            const toggle = contentEl.querySelector("#filterPapers");
            toggle.classList.toggle("modified", modified);
            toggle.title = summary || "筛选与排序";
            toggle.setAttribute("aria-label", modified ? `筛选与排序，${summary}` : "筛选与排序");
            if (!shown) {
              mainPapersEl.innerHTML = `<div class="no-matches">没有匹配的论文<button class="btn">清除筛选</button></div>`;
              mainPapersEl.querySelector("button").addEventListener("click", () => {
                const keyword = contentEl.querySelector("#resultKeywordInput");
                keyword.value = state.resultKeyword = "";
                contentEl.querySelector('[data-flt="all"]').click();
                keyword.focus();
              });
            } else {
              mainPapersEl.innerHTML = visiblePapers.map(p => renderPaperCardHtml(p, false, true)).join("");
              bindPaperListEvents(mainPapersEl, papers);
            }
          } finally {
            isRebuildingPaperList = false;
          }
          restoreDraftFocusState();
          updateBatchSelectionCountUi();
        };
        if (mainPapersEl) {
          const filterButton = contentEl.querySelector("#filterPapers");
          filterButton.addEventListener("click", () => {
            const closing = filterButton.getAttribute("aria-expanded") === "true";
            filterButton.setAttribute("aria-expanded", String(!closing));
            contentEl.querySelector("#resultOptions").classList.toggle("hidden", closing);
          });
          const syncSelectionCheckboxes = () => {
            for (const chk of mainPapersEl.querySelectorAll(".paper-select-chk[data-paper-key]")) {
              chk.checked = state.selectedPapers.has(chk.dataset.paperKey);
            }
            updateBatchSelectionCountUi();
          };
          contentEl.querySelector("#clearPaperSelection").addEventListener("click", () => {
            state.selectedPapers.clear();
            syncSelectionCheckboxes();
            contentEl.querySelector("#chkSelectAllPapers").focus();
          });
          refreshFilteredMainPapers();
          contentEl.querySelectorAll(".filter-chip[data-flt]").forEach((chip) => {
            chip.addEventListener("click", () => {
              state.resultFilter = chip.dataset.flt || "all";
              contentEl.querySelectorAll(".filter-chip[data-flt]").forEach(c => {
                c.classList.toggle("active", c === chip);
                c.setAttribute("aria-pressed", String(c === chip));
              });
              refreshFilteredMainPapers();
            });
          });
          contentEl.querySelector("#selResultSort")?.addEventListener("change", (e) => {
            state.resultSort = e.target.value || "default";
            refreshFilteredMainPapers();
          });
          let kwFilterTimer = null;
          contentEl.querySelector("#resultKeywordInput")?.addEventListener("input", (e) => {
            state.resultKeyword = e.target.value || "";
            if (kwFilterTimer) {
              clearTimeout(kwFilterTimer);
              kwFilterTimer = null;
            }
            if (papers.length > 25) {
              kwFilterTimer = setTimeout(() => {
                kwFilterTimer = null;
                refreshFilteredMainPapers();
              }, 80);
            } else {
              refreshFilteredMainPapers();
            }
          });
          contentEl.querySelector("#chkSelectAllPapers")?.addEventListener("change", (e) => {
            const visiblePapers = filterAndSortPapers(papers);
            for (const vp of visiblePapers) {
              if (e.target.checked) state.selectedPapers.add(vp.paper_key);
              else state.selectedPapers.delete(vp.paper_key);
            }
            syncSelectionCheckboxes();
          });
          onAction(contentEl.querySelector("#btnBatchAddBasket"), "click", async (e) => {
            const selectedList = papers.filter((p) => state.selectedPapers.has(p.paper_key));
            if (!selectedList.length) return showBanner("请先勾选要批量收藏的文献", "warn");
            await callTool(
              "manage_basket",
              { action: "add", papers: selectedList },
              `正在将选中的 ${selectedList.length} 篇文献批量加入收藏篮...`,
              e.currentTarget
            );
            showBanner(`已将 ${selectedList.length} 篇文献批量加入收藏篮！`, "success");
          });
          onAction(contentEl.querySelector("#btnBatchSaveZotero"), "click", async (e) => {
            const selectedList = papers.filter((p) => state.selectedPapers.has(p.paper_key));
            if (!selectedList.length) return showBanner("请先勾选要批量存入 Zotero 的文献", "warn");
            const colKey = getChosenZoteroCol();
            let savedCnt = 0;
            let existCnt = 0;
            for (let i = 0; i < selectedList.length; i++) {
              const p = selectedList[i];
              const res = await callTool(
                "manage_basket",
                { action: "save_to_zotero", paper: p, collectionKey: colKey },
                `正在批量存入本机 Zotero (${i + 1}/${selectedList.length})：《${(p.title || "").slice(0, 24)}...》`,
                e.currentTarget
              );
              if (res?.zoteroSaveResult?.alreadyExists) existCnt++;
              else if (res?.zoteroSaveResult?.itemKey) savedCnt++;
            }
            showBanner(`批量存入 Zotero 完成：新建 ${savedCnt} 篇${existCnt ? `，已存在跳过 ${existCnt} 篇` : ""}。`, "success");
          });
          onAction(contentEl.querySelector("#btnBatchDownloadPdf"), "click", async (e) => {
            const selectedList = papers.filter((p) => state.selectedPapers.has(p.paper_key));
            if (!selectedList.length) return showBanner("请先勾选要批量下载 PDF 的文献", "warn");
            const downloadable = selectedList.filter(p => !p.local_pdf_path)
              .map(paper => ({ paper, urls: paperPdfUrls(paper) }))
              .filter(entry => entry.urls.length);
            if (!downloadable.length) {
              return showBanner("勾选的文献中没有待下载的公开 OA PDF 直链（或均已下载到本地）。", "warn");
            }
            const saveDir = getChosenSaveDir();
            let okCnt = 0;
            let failCnt = 0;
            for (let i = 0; i < downloadable.length; i++) {
              const { paper: p, urls: cands } = downloadable[i];
              try {
                await callTool(
                  "resolve_oa_and_pdf",
                  {
                    action: "download_pdf",
                    pdfUrl: cands[0],
                    fallbackUrls: cands.slice(1),
                    doi: p.identifiers?.doi?.[0] || undefined,
                    title: p.title || undefined,
                    year: p.year || undefined,
                    paperKey: p.paper_key,
                    saveDir
                  },
                  `正在批量下载 OA PDF (${i + 1}/${downloadable.length})：《${(p.title || "").slice(0, 24)}...》`,
                  e.currentTarget
                );
                okCnt++;
              } catch {
                failCnt++;
              }
            }
            showBanner(
              `批量下载 OA PDF 完成：成功保存 ${okCnt} 篇至 ${saveDir}${failCnt ? `，${failCnt} 篇因反爬或需登录跳过` : ""}。`,
              okCnt > 0 ? "success" : "warn",
              saveDir,
              "打开保存目录"
            );
          });
        }

        const rawListEl = contentEl.querySelector("#rawResultsList");
        if (rawListEl) bindRawResultsEvents(rawListEl, rawResults);

        contentEl.querySelectorAll(".gs-copy-cite-btn").forEach((btn) => {
          onAction(btn, "click", async () => {
            await copyTextToClipboard(btn.dataset.text || "");
            showBanner("已复制该条标准引用格式到剪贴板！", "success");
          });
        });
        contentEl.querySelectorAll(".fetch-author-works-btn").forEach((btn) => {
          onAction(btn, "click", async (e) => {
            e.stopPropagation();
            const prov = btn.dataset.prov || "openalex";
            const activeTopic =
              (document.getElementById("qAuthorTopic")?.value || "").trim() ||
              (r.query?.topic ? String(r.query.topic).trim() : "") ||
              undefined;
            const activeSort =
              (document.getElementById("qAuthorSort")?.value || "").trim() ||
              (r.query?.sort ? String(r.query.sort).trim() : "") ||
              undefined;
            if (prov === "google-scholar") {
              await callTool(
                "search_ai4scholar",
                { mode: "gs-author", id: btn.dataset.id, limit: 10 },
                `正在拉取 Google Scholar 学者 ${btn.dataset.name || btn.dataset.id} 的代表作...`,
                btn
              );
            } else {
              await callTool(
                "search_author",
                {
                  provider: prov,
                  authorId: btn.dataset.id,
                  limit: 10,
                  ...(activeTopic ? { topic: activeTopic } : {}),
                  ...(activeSort ? { sort: activeSort } : {})
                },
                `正在拉取学者 ${btn.dataset.name || btn.dataset.id} 的代表作${activeTopic ? `（方向过滤: ${activeTopic}）` : ""}...`,
                btn
              );
            }
          });
        });

        // Keep the full action card and draft editors in the results view only.
        if (totalCount > 0) {
          const preview = papers.slice(0, 3);
          quickEl.innerHTML = `
            <div id="quickStatusBarCard" title="切换到检索结果">
              <div class="batch-title">
                <strong>${esc(human.title || bundle.runId)}</strong>
              </div>
              <div class="batch-links">
                <button class="btn sm" id="btnJumpGraphQuick" aria-label="关系图谱" title="关系图谱"><svg class="ui-icon" aria-hidden="true"><use href="#ui-network"/></svg></button>
                <button class="btn sm" id="btnJumpFullResults">全部 ${totalCount} ${papers.length ? "篇" : "条"}</button>
              </div>
            </div>
            ${preview.map(paper => `<button class="batch-paper" type="button" data-paper-key="${esc(paper.paper_key || "")}">
              <span>${esc(paper.year || "—")}</span>
              ${esc(paper.title || "无标题")}
              <span>${esc(safeJournalStr(paper))}</span>
            </button>`).join("")}
          `;
          quickEl.querySelectorAll(".batch-paper").forEach((button, index) => {
            button.addEventListener("click", () => inspectPaper(preview[index]));
          });
          quickEl.querySelector("#quickStatusBarCard")?.addEventListener("click", () => switchTab("results"));
          quickEl.querySelector("#btnJumpFullResults")?.addEventListener("click", e => {
            e.stopPropagation();
            switchTab("results");
          });
          quickEl.querySelector("#btnJumpGraphQuick")?.addEventListener("click", e => {
            e.stopPropagation();
            switchTab("graph");
          });
        } else {
          quickEl.innerHTML = "";
        }
      }
