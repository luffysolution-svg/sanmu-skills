      function toggleGraphPin(node) {
        if (!node) return;
        node.pinned = !node.pinned;
        node.fx = node.pinned ? node.x : null;
        node.fy = node.pinned ? node.y : null;
        updateGraphVisualHighlights();
        startGraphPhysics(0.45);
      }

      function selectGraphNode(node, spotlight = false) {
        if (!node) return;
        state.graphSelectedNodeId = node.id;
        graphSim.hoveredNodeId = spotlight ? node.id : null;
        updateGraphVisualHighlights();
        renderSelectedGraphNodeCard(node);
        document.querySelectorAll(".timeline-paper-row").forEach(row => {
          row.setAttribute("aria-current", String(row.dataset.nodeId === node.id));
        });
      }

      function bindGraphRecords(container) {
        container.querySelectorAll(".graph-paper-link").forEach(button => {
          button.addEventListener("click", () => {
            const node = graphSim.nodeById.get(button.dataset.nodeId);
            selectGraphNode(node);
            inspectGraphNodePaper(node);
          });
        });
      }

      function renderGraphIntelligencePanel() {
        const panel = document.getElementById("graphIntelligencePanel");
        const score = n => (n.isBridgeNode ? 12 : 0) + (n.isCoCitedHub ? 10 : 0) +
          Number(n.inDegree || 0) * 3 + Number(n.connectedSourcesCount || 0) * 2 +
          Math.log10(Number(n.citationCount || 0) + 1);
        const ranked = graphSim.nodes.filter(n => n.isCoCitedHub || n.isBridgeNode)
          .sort((a, b) => score(b) - score(a)).slice(0, 5);
        panel.classList.toggle("hidden", !ranked.length);
        const opened = panel.querySelector("details")?.open;
        panel.innerHTML = ranked.length ? `
          <details class="graph-fold" ${opened ? "open" : ""}>
            <summary>桥梁与共被引文献（${ranked.length}）${icon("chevron-down")}</summary>
            ${ranked.map(n => {
              const stats = [n.isBridgeNode && "桥梁文献", n.isCoCitedHub && `共被引 × ${n.inDegree}`,
                n.connectedSourcesCount >= 2 && `连接 ${n.connectedSourcesCount} 个来源`,
                `图内被引 ${n.inDegree}`, `图内施引 ${n.outDegree}`].filter(Boolean);
              return `<div class="graph-record">
                <button type="button" class="graph-paper-link intel-detail-btn" data-node-id="${esc(n.id)}">
                  ${esc(n.title)}
                  <span class="graph-meta">${graphFacts(graphNodeMeta(n))}</span>
                  <span class="graph-meta">${graphFacts(stats)}</span>
                </button>
                <button class="btn intel-spotlight-btn" data-node-id="${esc(n.id)}" aria-label="定位 ${esc(n.title)}">定位</button>
              </div>`;
            }).join("")}
          </details>` : "";
        panel.querySelectorAll(".intel-spotlight-btn").forEach(button => {
          button.addEventListener("click", () => {
            const node = graphSim.nodeById.get(button.dataset.nodeId);
            if (!node) return;
            selectGraphNode(node, true);
            graphSim.nodeElMap.get(node.id)?.focus({ preventScroll: true });
            document.getElementById("graphStageContainer").scrollIntoView?.({ block: "center" });
          });
        });
        bindGraphRecords(panel);
      }

      function toggleGraphYear(key) {
        state.timelineYearFilter = state.timelineYearFilter === key ? null : key;
        const first = graphSim.timelineColumns.find(col => col.key === key)?.nodes[0];
        if (first) state.graphSelectedNodeId = first.id;
        renderRelationshipGraph(state.panelData);
      }

      function timelineHighlights(columns, opened) {
        const years = columns.filter(col => col.year !== null);
        if (years.length < 2) return "";
        const parts = Math.min(3, years.length);
        const rows = Array.from({length: parts}, (_, i) => {
          const period = years.slice(Math.floor(i * years.length / parts), Math.floor((i + 1) * years.length / parts));
          const nodes = period.flatMap(col => col.nodes);
          const top = nodes.reduce((a, b) => Number(a.citationCount || 0) >= Number(b.citationCount || 0) ? a : b);
          const span = period.length === 1 ? period[0].year : `${period[0].year}–${period.at(-1).year}`;
          return `<button class="graph-paper-link stage-rep-link" data-node-id="${esc(top.id)}">
            <span class="graph-meta">${span} 年　${nodes.length} 篇　最高被引 ${esc(top.citationCount || 0)} 次</span>
            ${esc(top.title)}
          </button>`;
        });
        return `<details class="graph-fold" ${opened ? "open" : ""}>
          <summary>各时期高被引论文${icon("chevron-down")}</summary>${rows.join("")}
        </details>`;
      }

      function renderTimelineChronicle() {
        const panel = document.getElementById("graphTimelineChronicle");
        const cols = graphSim.timelineColumns || [];
        const visible = state.graphLayout === "timeline" && cols.length > 0;
        panel.classList.toggle("hidden", !visible);
        if (!visible) {
          panel.innerHTML = "";
          return;
        }
        const maxCount = Math.max(1, ...cols.map(col => col.count));
        const current = state.timelineYearFilter;
        const ordered = cols.filter(col => !current || col.key === current);
        const recentFirst = state.timelineSortOrder === "desc";
        if (recentFirst) ordered.sort((a, b) => (b.year || 0) - (a.year || 0));
        const bars = cols.map(col => `
          <button class="timeline-year-col" data-year-key="${esc(col.key)}" aria-pressed="${current === col.key}"
            aria-label="筛选 ${esc(col.label)}，${col.count} 篇，累计被引 ${col.totalCitations}" title="累计被引 ${col.totalCitations}">
            ${col.count}
            <span class="timeline-bar-track"><span class="timeline-bar-fill" style="height:${100 * col.count / maxCount}%"></span></span>
            ${esc(col.label)}
          </button>`).join("");
        const groups = ordered.map(col => `
          <section class="timeline-year-group">
            <header><h3>${col.year || "年份未知"}</h3><span class="graph-meta">${col.count} 篇　累计被引 ${col.totalCitations}</span></header>
            ${col.nodes.map(n => `<button class="graph-paper-link timeline-paper-row" data-node-id="${esc(n.id)}"
              aria-current="${state.graphSelectedNodeId === n.id}">
              ${esc(n.title)}
              <span class="graph-meta">${graphRoleLabel(n.role)}${graphFacts(graphNodeMeta(n, false))}</span>
            </button>`).join("")}
          </section>`).join("");
        panel.innerHTML = `
          <header><h3>按年份浏览</h3>
            ${current ? '<button class="btn" id="btnClearTimelineFilter">全部年份</button>' : ""}
            <button class="btn" id="btnToggleTimelineSort" aria-label="切换年份顺序">${recentFirst ? "从新到旧 ↓" : "从旧到新 ↑"}</button>
          </header>
          <div class="timeline-year-bars">${bars}</div>
          ${timelineHighlights(cols, panel.querySelector("details")?.open)}
          ${groups}`;
        panel.querySelector("#btnClearTimelineFilter")?.addEventListener("click", () => {
          toggleGraphYear(null);
          panel.querySelector(".timeline-year-col")?.focus();
        });
        panel.querySelector("#btnToggleTimelineSort").addEventListener("click", () => {
          state.timelineSortOrder = recentFirst ? "asc" : "desc";
          renderTimelineChronicle();
          panel.querySelector("#btnToggleTimelineSort").focus();
        });
        panel.querySelectorAll(".timeline-year-col").forEach(button => {
          button.addEventListener("click", () => {
            const key = button.dataset.yearKey;
            toggleGraphYear(key);
            panel.querySelector(`.timeline-year-col[data-year-key="${key}"]`)?.focus();
          });
        });
        bindGraphRecords(panel);
      }

      function renderSelectedGraphNodeCard(node) {
        const selCardEl = document.getElementById("graphSelectedNodeCard");
        if (!node?.paper) {
          selCardEl.innerHTML = "";
          return;
        }
        const rawKey = node.paper.paper_key || node.paperKey || node.id;
        const p = { ...(findUpdatedPaper(rawKey, node.paper) || node.paper), paper_key: rawKey };
        node.paper = p;
        const seedId = node.seedId || p.resolvable_seed_id || p.identifiers?.doi?.[0] || "";
        const inResults = state.panelData?.activeRun?.papers?.some(ap => ap.paper_key === p.paper_key);
        const same = selCardEl.dataset.nodeId === node.id;
        const isOpen = selector => same && selCardEl.querySelector(selector)?.open ? "open" : "";
        selCardEl.dataset.nodeId = node.id;
        selCardEl.innerHTML = `
          <div class="graph-links">
            <button type="button" class="btn" id="btnGraphNodeOpenDetail">${icon("book-open")}阅读论文</button>
            ${inResults ? `<button type="button" class="btn" id="btnGraphNodeLocateInResults">在结果中定位</button>` : ""}
          </div>
          ${seedId ? `<details class="graph-fold" id="graphExpansion" ${isOpen("#graphExpansion")}>
            <summary>扩展图谱${icon("chevron-down")}</summary>
            <div class="graph-links">
              <button class="btn graph-expand-btn exec-btn" data-id="${esc(seedId)}" data-rel="references">加入参考文献</button>
              <button class="btn graph-expand-btn exec-btn" data-id="${esc(seedId)}" data-rel="citations">加入施引文献</button>
              <button class="btn graph-expand-btn exec-btn" data-id="${esc(seedId)}" data-rel="recommendations">加入相似文献</button>
            </div>
          </details>` : ""}
          <details class="graph-fold" id="graphPaperTools" ${isOpen("#graphPaperTools")}>
            <summary>摘要与文献管理${icon("chevron-down")}</summary>
            <div id="graphNodeCardMount">${renderPaperCardHtml(p, false)}</div>
          </details>`;
        selCardEl.querySelector("#btnGraphNodeOpenDetail")?.addEventListener("click", () => {
          inspectPaper(p);
        });
        selCardEl.querySelector("#btnGraphNodeLocateInResults")?.addEventListener("click", () => {
          state.resultFilter = "all";
          state.resultKeyword = "";
          switchTab("results");
          renderActiveRun(state.panelData?.activeRun);
          setTimeout(() => {
            const targetCard = document.querySelector(`#mainPapersList .paper-card[data-paper-key="${CSS.escape(p.paper_key)}"]`);
            if (targetCard) {
              targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
              targetCard.style.boxShadow = "0 0 0 3px var(--accent)";
              setTimeout(() => {
                targetCard.style.boxShadow = "";
              }, 2200);
            }
          }, 60);
        });
        bindPaperListEvents(selCardEl.querySelector("#graphNodeCardMount"), [p]);
        selCardEl.querySelectorAll(".graph-expand-btn").forEach((btn) => {
          onAction(btn, "click", () => lookupRelated(btn));
        });
      }

      const graphFocus = document.getElementById("graphFocus");
      let focusCenter = null;
      let focusRun = null;
      let fullLayout = null;
      graphFocus.addEventListener("change", () => {
        focusCenter = graphFocus.checked ? state.graphSelectedNodeId : null;
        focusRun = state.panelData?.activeRun?.runId;
        if (focusCenter) fullLayout = new Map(graphSim.nodeById);
        graphSim.autoFit = true;
        renderRelationshipGraph(state.panelData);
      });
      const graphColor = document.getElementById("graphColor");
      graphColor.addEventListener("change", () => renderRelationshipGraph(state.panelData));

      function renderRelationshipGraph(data) {
        const legend = Workbench.legend(graphColor.value);
        document.getElementById("graphRoles").innerHTML = legend.length
          ? legend.map(({ label, color }) => `<span><i class="legend-dot" style="background:${color}"></i>${label}</span>`).join("")
          : Object.keys(graphRoles).map(graphRoleLabel).join("");
        const gData = data?.graphData || buildClientFallbackGraph(data);
        let incomingNodes = gData.nodes || [];
        let allEdges = gData.edges || [];
        setTabCount("tabCountGraph", incomingNodes.length);
        if (focusRun !== data?.activeRun?.runId || !incomingNodes.some(n => n.id === focusCenter)) {
          focusCenter = null;
          graphFocus.checked = false;
        }
        if (focusCenter) {
          const keep = new Set([focusCenter]);
          for (const edge of allEdges) {
            if (edge.source === focusCenter) keep.add(edge.target);
            if (edge.target === focusCenter) keep.add(edge.source);
          }
          incomingNodes = incomingNodes.filter(n => keep.has(n.id));
          allEdges = allEdges.filter(e => keep.has(e.source) && keep.has(e.target));
        }
        document.getElementById("tab-graph").classList.toggle("no-graph", !incomingNodes.length);
        const empty = document.getElementById("graphEmpty");
        empty.innerHTML = incomingNodes.length ? "" : emptyLibrary("network", "暂无关联文献", "检索文献或展开参考文献后，可在这里查看关联。");
        if (!incomingNodes.length) bindNewSearch(empty);

        const svg = document.getElementById("graphSvg");
        const selCardEl = document.getElementById("graphSelectedNodeCard");
        const tooltipEl = document.getElementById("graphHoverTooltip");
        if (!svg) return;

        stopGraphPhysics();
        if (incomingNodes.length === 0) {
          graphSim.nodes = [];
          graphSim.edges = [];
          graphSim.timelineColumns = [];
          graphSim.nodeById.clear();
          graphSim.neighborsById.clear();
          graphSim.nodeElMap.clear();
          graphSim.edgeElMap.clear();
          graphSim.viewportEl = null;
          graphSim.autoFit = true;
          graphSim.labels = [];
          graphSim.centerId = null;
          state.graphSelectedNodeId = null;
          svg.onwheel = null;
          svg.onpointerdown = null;
          svg.innerHTML = "";
          if (selCardEl) selCardEl.innerHTML = "";
          tooltipEl?.classList.add("hidden");
          document.getElementById("graphIntelligencePanel")?.classList.add("hidden");
          document.getElementById("graphTimelineChronicle")?.classList.add("hidden");
          return;
        }

        const enabledEdgeTypes = new Set(
          [...document.querySelectorAll(".graph-edge-chk:checked")].map((c) => c.value)
        );

        // Compute/normalize topological metrics on incomingNodes from allEdges
        const inDegCount = new Map();
        const outDegCount = new Map();
        const allNeighborSets = new Map();
        const seedConnSets = new Map();
        const rawById = new Map(incomingNodes.map((n) => [n.id, n]));
        for (const n of incomingNodes) {
          inDegCount.set(n.id, 0);
          outDegCount.set(n.id, 0);
          allNeighborSets.set(n.id, new Set());
          seedConnSets.set(n.id, new Set());
        }
        for (const e of allEdges) {
          if (!rawById.has(e.source) || !rawById.has(e.target) || e.source === e.target) continue;
          allNeighborSets.get(e.source)?.add(e.target);
          allNeighborSets.get(e.target)?.add(e.source);
          if (rawById.get(e.source)?.role === "seed") seedConnSets.get(e.target)?.add(e.source);
          if (rawById.get(e.target)?.role === "seed") seedConnSets.get(e.source)?.add(e.target);
          if (e.type === "cites") {
            outDegCount.set(e.source, (outDegCount.get(e.source) || 0) + 1);
            inDegCount.set(e.target, (inDegCount.get(e.target) || 0) + 1);
          }
        }

        // Preserve existing node positions & velocities so the graph flows continuously without jumping!
        const prevNodeMap = !focusCenter && fullLayout && focusRun === data?.activeRun?.runId
          ? new Map([...fullLayout, ...graphSim.nodeById]) : graphSim.nodeById;
        if (!focusCenter) fullLayout = null;
        const centerId = focusCenter || (
          gData.centerNodeId && incomingNodes.some((n) => n.id === gData.centerNodeId)
            ? gData.centerNodeId
            : incomingNodes[0].id);
        graphSim.centerId = centerId;

        let addedNewNodes = false;
        const nextNodes = incomingNodes.map((raw, idx) => {
          const inDegree = raw.inDegree !== undefined ? Number(raw.inDegree) : (inDegCount.get(raw.id) || 0);
          const outDegree = raw.outDegree !== undefined ? Number(raw.outDegree) : (outDegCount.get(raw.id) || 0);
          const totalDegree = raw.totalDegree !== undefined ? Number(raw.totalDegree) : (allNeighborSets.get(raw.id)?.size || 0);
          const seedConns = seedConnSets.get(raw.id)?.size || 0;
          const connectedSourcesCount =
            raw.connectedSourcesCount !== undefined ? Math.max(Number(raw.connectedSourcesCount), seedConns) : seedConns;
          const isCoCitedHub = Boolean(raw.isCoCitedHub || inDegree >= 2);
          const isBridgeNode = Boolean(
            raw.isBridgeNode ||
              (raw.role !== "seed" &&
                (seedConns >= 2 ||
                  (connectedSourcesCount >= 2 && totalDegree >= 2) ||
                  (inDegree >= 1 && outDegree >= 1 && totalDegree >= 3)))
          );
          const enrichedRaw = {
            ...raw,
            inDegree,
            outDegree,
            totalDegree,
            connectedSourcesCount,
            isCoCitedHub,
            isBridgeNode
          };
          const prev = prevNodeMap.get(raw.id);
          const r = computeNodeRadius(enrichedRaw);
          if (prev) {
            return {
              ...prev,
              ...enrichedRaw,
              r,
              x: prev.x,
              y: prev.y,
              vx: prev.vx || 0,
              vy: prev.vy || 0,
              fx: prev.pinned ? prev.x : null,
              fy: prev.pinned ? prev.y : null
            };
          }
          addedNewNodes = true;
          const angle = (idx / Math.max(1, incomingNodes.length)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
          const dist = raw.id === centerId ? 0 : 90 + Math.random() * 65;
          return {
            ...enrichedRaw,
            r,
            x: GRAPH_CX + Math.cos(angle) * dist,
            y: GRAPH_CY + Math.sin(angle) * dist,
            vx: (Math.random() - 0.5) * 2,
            vy: (Math.random() - 0.5) * 2,
            fx: null,
            fy: null,
            pinned: false
          };
        });

        const nextNodeById = new Map(nextNodes.map((n) => [n.id, n]));
        if (!state.graphSelectedNodeId || !nextNodeById.has(state.graphSelectedNodeId)) {
          state.graphSelectedNodeId = centerId;
        }

        const nextNeighbors = new Map(nextNodes.map((n) => [n.id, new Set()]));
        const nextEdges = [];
        allEdges.forEach((e, idx) => {
          if (!enabledEdgeTypes.has(e.type)) return;
          const s = nextNodeById.get(e.source);
          const t = nextNodeById.get(e.target);
          if (!s || !t || s === t) return;
          nextNeighbors.get(s.id)?.add(t.id);
          nextNeighbors.get(t.id)?.add(s.id);
          nextEdges.push({
            id: `edge-${idx}-${e.source}-${e.target}-${e.type}`,
            sourceId: s.id,
            targetId: t.id,
            source: s,
            target: t,
            type: e.type,
            label: e.label || e.type
          });
        });

        const hint = document.getElementById("graphHint");
        hint.classList.toggle("hidden", nextEdges.length > 0 && nextNodes.length > 3);
        hint.textContent = !nextEdges.length && allEdges.length
          ? "当前筛选隐藏了关系，可在筛选中重新勾选。"
          : "选择文献，在「扩展图谱」中加入参考文献或施引文献。";
        const filters = document.querySelectorAll(".graph-edge-chk");
        const filtered = !!focusCenter || legend.length > 0 || enabledEdgeTypes.size < filters.length;
        document.getElementById("graphFilterState").textContent = filtered ? "已筛选" : "筛选";
        document.getElementById("graphFilterToggle").classList.toggle("filtered", filtered);
        for (const filter of filters) {
          document.getElementById(filter.value + "Count").textContent = allEdges.filter(edge => edge.type === filter.value).length;
        }
        document.getElementById("graphSummarySubtitle").textContent = `${nextNodes.length} 篇文献　${nextEdges.length} 条关系`;
        computeTimelineTargets(nextNodes);
        if (state.timelineYearFilter && !graphSim.timelineColumns.some(col => col.key === state.timelineYearFilter)) {
          state.timelineYearFilter = null;
        }

        graphSim.nodes = nextNodes;
        graphSim.edges = nextEdges;
        graphSim.nodeById = nextNodeById;
        graphSim.neighborsById = nextNeighbors;
        graphSim.nodeElMap.clear();
        graphSim.edgeElMap.clear();

        // Build persistent SVG DOM once per structural update
        const timelineGridHtml = buildTimelineSvgGuides();

        const edgesDomHtml = nextEdges
          .map((e) => {
            const dash = e.type === "similar" ? 'stroke-dasharray="5,4"' : e.type === "coauthor" ? 'stroke-dasharray="2,3"' : "";
            const marker = e.type === "cites" ? 'marker-end="url(#arrowCites)"' : "";
            return `<line class="graph-edge-line" data-edge-id="${esc(e.id)}" x1="${e.source.x.toFixed(1)}" y1="${e.source.y.toFixed(1)}" x2="${e.target.x.toFixed(1)}" y2="${e.target.y.toFixed(1)}" stroke="var(--border-primary)" stroke-width="1.25" ${dash} ${marker}></line>`;
          })
          .join("");

        const nodesDomHtml = nextNodes
          .map((n) => {
            const group = legend[Workbench.groupIndex(graphColor.value, n)];
            n.colorLabel = group?.label;
            const fill = group?.color || graphRole(n.role)[1];
            const badgeIcon = n.role === "seed" ? "◎" : n.inBasket ? "★" : n.inZotero ? "Z" : "";
            const intelHaloHtml =
              n.isBridgeNode
                ? `<circle class="node-intel-halo bridge-halo" r="${(n.r + 3.5).toFixed(1)}" fill="none" stroke="var(--purple)" stroke-width="1.35" stroke-dasharray="3.5,2.5" />`
                : n.isCoCitedHub
                  ? `<circle class="node-intel-halo hub-halo" r="${(n.r + 3.5).toFixed(1)}" fill="none" stroke="var(--warning)" stroke-width="1.35" stroke-dasharray="3,2.5" />`
                  : "";
            const intelBadgeText =
              n.isBridgeNode && n.isCoCitedHub
                ? `桥梁 · 共被引×${n.inDegree}`
                : n.isBridgeNode
                  ? "桥梁"
                  : n.isCoCitedHub
                    ? `共被引×${n.inDegree}`
                    : "";
            return `
              <g class="graph-node-g" role="button" data-node-id="${esc(n.id)}" transform="translate(${n.x.toFixed(1)},${n.y.toFixed(1)})">
                <circle class="node-hit" r="${(n.r + 5).toFixed(1)}" fill="transparent" stroke="none" />
                ${intelHaloHtml}
                <circle class="node-ring" r="${(n.r + 5).toFixed(1)}" fill="none" stroke="var(--accent)" stroke-width="2" opacity="0" />
                <circle class="node-main" r="${n.r.toFixed(1)}" fill="${fill}" stroke="var(--bg-primary)" stroke-width="1.6" />
                ${badgeIcon ? `<text class="node-mark" x="0" y="3.8" text-anchor="middle" font-size="9.5" fill="var(--on-accent)">${badgeIcon}</text>` : ""}
                ${intelBadgeText ? `<title>${esc(intelBadgeText)}</title>` : ""}
                <text class="node-pin" x="${(n.r + 4).toFixed(1)}" y="${(-n.r + 4).toFixed(1)}" font-size="9">${n.pinned ? "◆" : ""}</text>
                <text class="node-label" dominant-baseline="central" text-anchor="middle" font-weight="500" fill="var(--text-primary)">${esc(n.shortLabel)}</text>
              </g>
            `;
          })
          .join("");

        const z = state.graphZoom;
        svg.innerHTML = `
          <defs>
            <marker id="arrowCites" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="var(--accent)" />
            </marker>
          </defs>
          <g id="graphViewport" transform="translate(${z.x.toFixed(2)},${z.y.toFixed(2)}) scale(${z.k.toFixed(3)})">
            ${timelineGridHtml}
            <g id="graphEdgesGroup">${edgesDomHtml}</g>
            <g id="graphNodesGroup">${nodesDomHtml}</g>
          </g>
        `;

        svg.classList.toggle("network", state.graphLayout === "force");
        graphSim.viewportEl = svg.querySelector("#graphViewport");
        svg.querySelectorAll(".timeline-year-tick").forEach((tickEl) => {
          tickEl.addEventListener("click", (e) => {
            e.stopPropagation();
            toggleGraphYear(tickEl.dataset.yearKey);
          });
        });
        svg.querySelectorAll(".graph-edge-line").forEach((el) => {
          graphSim.edgeElMap.set(el.dataset.edgeId, el);
        });
        svg.querySelectorAll(".graph-node-g").forEach((gEl) => {
          const nid = gEl.dataset.nodeId;
          graphSim.nodeElMap.set(nid, gEl);
          gEl.addEventListener("keydown", event => {
            const node = graphSim.nodeById.get(nid);
            if (event.key === "Enter") {
              event.preventDefault();
              inspectGraphNodePaper(node);
            } else if (event.key === " ") {
              event.preventDefault();
              if (!event.repeat) toggleGraphPin(node);
            } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
              event.preventDefault();
              const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
              const nodes = graphSim.nodes;
              const next = nodes[(nodes.indexOf(node) + nodes.length + step) % nodes.length];
              selectGraphNode(next);
              graphSim.nodeElMap.get(next.id)?.focus({ preventScroll: true });
            }
          });

          // Hover Spotlight & Docked Bar (with grace timer so switching nodes never flickers)
          gEl.addEventListener("pointerenter", () => {
            if (graphSim.draggingNode) return;
            if (graphSim.hoverLeaveTimer !== null) {
              clearTimeout(graphSim.hoverLeaveTimer);
              graphSim.hoverLeaveTimer = null;
            }
            if (graphSim.hoveredNodeId !== nid) {
              graphSim.hoveredNodeId = nid;
              updateGraphVisualHighlights();
            }
          });

          gEl.addEventListener("pointerleave", () => {
            if (graphSim.draggingNode) return;
            if (graphSim.hoverLeaveTimer !== null) {
              clearTimeout(graphSim.hoverLeaveTimer);
            }
            graphSim.hoverLeaveTimer = setTimeout(() => {
              graphSim.hoverLeaveTimer = null;
              if (!graphSim.draggingNode && !graphSim.tooltipHovered && graphSim.hoveredNodeId === nid) {
                graphSim.hoveredNodeId = null;
                updateGraphVisualHighlights();
              }
            }, 70);
          });

          // Double-click to toggle pin/unpin a node
          gEl.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            toggleGraphPin(graphSim.nodeById.get(nid));
          });

          // Smooth Obsidian Drag & Click handling via Pointer Events
          gEl.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            const n = graphSim.nodeById.get(nid);
            if (!n) return;
            graphSim.pointerCleanup?.();
            gEl.setPointerCapture(e.pointerId);
            const downX = e.clientX;
            const downY = e.clientY;
            let dragged = false;

            graphSim.draggingNode = n;
            graphSim.hoveredNodeId = nid;
            n.fx = n.x;
            n.fy = n.y;
            updateGraphVisualHighlights();

            const onPointerMove = (me) => {
              const distMoved = Math.hypot(me.clientX - downX, me.clientY - downY);
              if (distMoved >= 4 && !dragged) {
                dragged = true;
                graphSim.autoFit = false;
                graphSim.alphaTarget = 0.38;
                startGraphPhysics(0.55);
              }
              if (dragged) {
                const pt = clientToGraphWorld(svg, me.clientX, me.clientY);
                n.fx = Math.max(25, Math.min(GRAPH_W - 25, pt.x));
                n.fy = Math.max(25, Math.min(GRAPH_H - 25, pt.y));
                n.x = n.fx;
                n.y = n.fy;
                syncGraphDomPositions();
              }
            };

            const cleanup = () => {
              gEl.removeEventListener("pointermove", onPointerMove);
              gEl.removeEventListener("pointerup", onPointerUp);
              gEl.removeEventListener("pointercancel", onPointerUp);
              try { gEl.releasePointerCapture(e.pointerId); } catch {}
              if (!n.pinned) { n.fx = null; n.fy = null; }
              graphSim.draggingNode = null;
              graphSim.alphaTarget = 0;
              if (graphSim.pointerCleanup === cleanup) graphSim.pointerCleanup = null;
            };
            const onPointerUp = (ue) => {
              cleanup();
              if (ue.type === "pointercancel") return;
              const pinAfterDrag = document.getElementById("chkPinDraggedNode")?.checked;
              if (dragged && pinAfterDrag) {
                n.pinned = true;
                n.fx = n.x;
                n.fy = n.y;
              } else if (!n.pinned) {
                n.fx = null;
                n.fy = null;
              }

              selectGraphNode(n);
              startGraphPhysics(dragged ? 0.32 : 0.12);
            };

            graphSim.pointerCleanup = cleanup;
            gEl.addEventListener("pointermove", onPointerMove);
            gEl.addEventListener("pointerup", onPointerUp);
            gEl.addEventListener("pointercancel", onPointerUp);
          });
        });

        // Stage Pan & Zoom-to-Cursor (bound directly to current svg)
        svg.onwheel = (e) => {
          graphSim.autoFit = false;
          e.preventDefault();
          const pt = clientToGraphWorld(svg, e.clientX, e.clientY);
          const factor = e.deltaY < 0 ? 1.13 : 0.885;
          const nextK = Math.max(0.42, Math.min(3.0, state.graphZoom.k * factor));
          state.graphZoom.x = pt.svgX - pt.x * nextK;
          state.graphZoom.y = pt.svgY - pt.y * nextK;
          state.graphZoom.k = nextK;
          syncGraphDomPositions();
        };

        svg.onpointerdown = (e) => {
          if (e.button !== 0 || e.target.closest(".graph-node-g")) return;
          graphSim.pointerCleanup?.();
          svg.style.cursor = "grabbing";
          const startClientX = e.clientX;
          const startClientY = e.clientY;
          const origZoomX = state.graphZoom.x;
          const origZoomY = state.graphZoom.y;
          const rect = svg.getBoundingClientRect();
          const scaleX = 1 / graphScale(rect);
          const scaleY = scaleX;

          const onMove = (me) => {
            graphSim.autoFit = false;
            state.graphZoom.x = origZoomX + (me.clientX - startClientX) * scaleX;
            state.graphZoom.y = origZoomY + (me.clientY - startClientY) * scaleY;
            syncGraphDomPositions();
          };
          const onUp = () => {
            svg.style.cursor = "grab";
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            if (graphSim.pointerCleanup === onUp) graphSim.pointerCleanup = null;
          };
          graphSim.pointerCleanup = onUp;
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
          window.addEventListener("pointercancel", onUp);
        };

        measureGraphLabels();
        updateGraphVisualHighlights();
        syncGraphDomPositions();
        renderGraphIntelligencePanel();
        renderTimelineChronicle();
        renderSelectedGraphNodeCard(nextNodeById.get(state.graphSelectedNodeId));
        startGraphPhysics(addedNewNodes ? 0.92 : 0.45);
      }

      function zoomGraphByFactor(factor) {
        graphSim.autoFit = false;
        const nextK = Math.max(0.42, Math.min(3.0, state.graphZoom.k * factor));
        state.graphZoom.x = GRAPH_CX - ((GRAPH_CX - state.graphZoom.x) / state.graphZoom.k) * nextK;
        state.graphZoom.y = GRAPH_CY - ((GRAPH_CY - state.graphZoom.y) / state.graphZoom.k) * nextK;
        state.graphZoom.k = nextK;
        syncGraphDomPositions();
      }

      function resetAndCenterGraph() {
        state.graphZoom = { k: 1, x: 0, y: 0 };
        graphSim.autoFit = true;
        state.timelineYearFilter = null;
        for (const n of graphSim.nodes) {
          n.pinned = false;
          n.fx = null;
          n.fy = null;
        }
        renderRelationshipGraph(state.panelData);
        startGraphPhysics(0.88);
      }

      document.querySelectorAll(".graph-layout-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.graphLayout = btn.dataset.layout;
          graphSim.autoFit = true;
          state.graphZoom = { k: 1, x: 0, y: 0 };
          state.timelineYearFilter = null;
          document.querySelectorAll(".graph-layout-btn").forEach((b) => {
            b.setAttribute("aria-pressed", String(b === btn));
          });
          for (const n of graphSim.nodes) {
            n.pinned = false;
            n.fx = null;
            n.fy = null;
          }
          renderRelationshipGraph(state.panelData);
          startGraphPhysics(0.95);
        });
      });

      document.querySelectorAll(".graph-edge-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
          renderRelationshipGraph(state.panelData);
          startGraphPhysics(0.65);
        });
      });

      document.getElementById("btnResetGraphZoom")?.addEventListener("click", resetAndCenterGraph);
      document.getElementById("btnGraphZoomIn")?.addEventListener("click", () => zoomGraphByFactor(1.2));
      document.getElementById("btnGraphZoomOut")?.addEventListener("click", () => zoomGraphByFactor(0.84));

      onAction(document.getElementById("btnExportGraphSvg"), "click", async (e) => {
        const svgEl = document.getElementById("graphSvg");
        if (!svgEl || !graphSim.nodes.length) {
          return showBanner("当前没有可导出的关系图谱节点。", "warn");
        }
        const rootStyle = getComputedStyle(document.documentElement);
        const resolveCssVars = (str) =>
          String(str || "").replace(/var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)/g, (_, name, fb) => {
            const v = rootStyle.getPropertyValue(name).trim();
            return v || (fb || "").trim() || "#666666";
          });
        const clone = svgEl.cloneNode(true);
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        const bgColor = resolveCssVars("var(--bg-primary)") || "#faf9f5";
        const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        bgRect.setAttribute("width", "100%");
        bgRect.setAttribute("height", "100%");
        bgRect.setAttribute("fill", bgColor);
        clone.insertBefore(bgRect, clone.firstChild);
        const rawSvg = new XMLSerializer().serializeToString(clone);
        const svgContent = `<?xml version="1.0" encoding="UTF-8"?>\n${resolveCssVars(rawSvg)}`;
        const res = await callTool(
          "manage_basket",
          {
            action: "export_files",
            format: "svg",
            svgContent,
            saveDir: getChosenSaveDir(),
            filenameStem: "sanmu-literature-graph"
          },
          "正在导出关系图谱 SVG...",
          e.currentTarget
        );
        if (res?.exportResult?.exportedPath) {
          showBanner(`已导出关系图谱 SVG：${res.exportResult.exportedPath}`, "success", res.exportResult.exportedPath, "打开文件位置");
        }
      });
