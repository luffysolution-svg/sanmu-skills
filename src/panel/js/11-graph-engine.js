      // =========================================================================
      // 4.5 Interactive Literature Relationship Graph (Force & Timeline SVG)
      // =========================================================================
      function buildClientFallbackGraph(data) {
        const nodes = [];
        const edges = [];
        const nodeMap = new Map();
        const bundle = data?.activeRun;
        const basket = data?.basket || [];
        const cmd = bundle?.run?.command || bundle?.run?.action || "search";
        const q = bundle?.run?.query || {};

        const addNode = (p, role = "search_hit") => {
          if (!p || p.handoff_stage === "excluded") return null;
          const id = p.paper_key || p.identifiers?.doi?.[0] || p.title || `n-${nodes.length}`;
          if (nodeMap.has(id)) return id;
          const firstAuthor = p.authors?.[0]?.name || "Unknown";
          const shortAuthor = firstAuthor.split(/\s+/).pop() || firstAuthor.slice(0, 8);
          const n = {
            id,
            paperKey: p.paper_key || id,
            seedId: p.resolvable_seed_id || p.identifiers?.doi?.[0] || "",
            title: p.title || id,
            shortLabel: `${shortAuthor}${p.year ? ` (${p.year})` : ""}`,
            year: p.year || null,
            journal: safeJournalStr(p),
            firstAuthor,
            citationCount: p.citation_count ?? 0,
            role,
            inBasket: Boolean(p.in_basket),
            inZotero: Boolean(p.zotero_match?.matched),
            hasPdf: Boolean(p.local_pdf_path),
            paper: p
          };
          nodeMap.set(id, n);
          nodes.push(n);
          return id;
        };

        let centerNodeId = null;
        if (cmd === "related" && q.id) {
          centerNodeId = addNode(
            {
              paper_key: `seed:${q.id}`,
              title: `种子文献 (${q.id})`,
              year: null,
              authors: [{ name: "Seed" }],
              resolvable_seed_id: q.id,
              identifiers: q.id.startsWith("10.") ? { doi: [q.id] } : {}
            },
            "seed"
          );
        }

        const activePapers =
          bundle?.papers?.length > 0
            ? bundle.papers
            : (bundle?.results || []).map((r) => r.candidate_paper).filter(Boolean);

        for (const p of activePapers) {
          const rel = (p.relations || [])[0];
          const role =
            rel?.type === "references"
              ? "reference"
              : rel?.type === "citations"
                ? "citation"
                : rel?.type === "recommendations"
                  ? "recommendation"
                  : cmd === "lookup"
                    ? "seed"
                    : "search_hit";
          const nid = addNode(p, role);
          if (!centerNodeId && role === "seed") centerNodeId = nid;
          if (centerNodeId && nid && nid !== centerNodeId && rel) {
            if (rel.type === "references") edges.push({ source: centerNodeId, target: nid, type: "cites", label: "引用参考文献" });
            else if (rel.type === "citations") edges.push({ source: nid, target: centerNodeId, type: "cites", label: "施引" });
            else edges.push({ source: centerNodeId, target: nid, type: "similar", label: "相似推荐" });
          }
        }

        for (const bp of basket) addNode(bp, "basket");

        // Co-author edges
        const byAuthor = new Map();
        for (const n of nodes) {
          for (const a of n.paper?.authors || []) {
            const nm = String(a?.name || "").trim();
            if (!nm || nm === "Seed" || nm === "Unknown") continue;
            const k = nm.toLowerCase();
            if (!byAuthor.has(k)) byAuthor.set(k, { name: nm, ids: [] });
            byAuthor.get(k).ids.push(n.id);
          }
        }
        for (const { name, ids } of byAuthor.values()) {
          if (ids.length >= 2 && ids.length <= 8) {
            for (let i = 0; i < ids.length; i++) {
              for (let j = i + 1; j < ids.length; j++) {
                edges.push({ source: ids[i], target: ids[j], type: "coauthor", label: `共同作者: ${name}` });
              }
            }
          }
        }

        return {
          centerNodeId: centerNodeId || nodes[0]?.id || null,
          nodes,
          edges,
          counts: {
            nodes: nodes.length,
            citesEdges: edges.filter((e) => e.type === "cites").length,
            similarEdges: edges.filter((e) => e.type === "similar").length,
            coauthorEdges: edges.filter((e) => e.type === "coauthor").length
          }
        };
      }

      // =========================================================================
      // 4.5 Obsidian-Style Live Physics Force-Directed & Timeline Graph Engine
      // =========================================================================
      const GRAPH_W = 720;
      const GRAPH_H = 430;
      const GRAPH_CX = GRAPH_W / 2;
      const GRAPH_CY = GRAPH_H / 2;

      const graphSim = {
        nodes: [],
        edges: [],
        nodeById: new Map(),
        neighborsById: new Map(),
        nodeElMap: new Map(),
        edgeElMap: new Map(),
        viewportEl: null,
        centerId: null,
        hoveredNodeId: null,
        hoverLeaveTimer: null,
        tooltipHovered: false,
        lastTooltipKey: "",
        draggingNode: null,
        alpha: 0,
        alphaTarget: 0,
        rafId: null,
        autoFit: true,
        pointerCleanup: null
      };

      const graphRoles = {
        seed: ["种子文献", "var(--purple)"],
        reference: ["参考文献", "var(--info)"],
        citation: ["施引文献", "var(--success)"],
        recommendation: ["相似文献", "var(--warning)"],
        basket: ["收藏文献", "var(--text-secondary)"],
        search_hit: ["检索结果", "var(--text-secondary)"]
      };

      function graphRole(role) {
        return Object.hasOwn(graphRoles, role) ? graphRoles[role] : graphRoles.search_hit;
      }

      function graphRoleLabel(role) {
        const [name, color] = graphRole(role);
        return `<span><i class="legend-dot" style="background:${color}"></i>${name}</span>`;
      }

      document.getElementById("graphRoles").innerHTML = Object.keys(graphRoles).map(graphRoleLabel).join("");
      for (const id of ["graphFilterToggle", "graphLegendToggle"]) {
        const button = document.getElementById(id);
        button.addEventListener("click", () => {
          const expanded = button.getAttribute("aria-expanded") !== "true";
          button.setAttribute("aria-expanded", String(expanded));
          document.getElementById(button.getAttribute("aria-controls")).classList.toggle("hidden", !expanded);
        });
      }

      function graphFacts(items) {
        return items.map(item => `<span>${esc(item)}</span>`).join("");
      }

      function graphNodeMeta(node, includeYear = true) {
        return [node.firstAuthor, includeYear && node.year, node.journal, `被引 ${node.citationCount || 0}`,
          node.inZotero && "Zotero 已收录", node.inBasket && "已收藏", node.hasPdf && "已存 PDF"].filter(Boolean);
      }

      function computeNodeRadius(n) {
        if (n.role === "seed") return 16.5;
        const c = Number(n.citationCount || 0);
        let base = Math.max(9.5, Math.min(15.5, 9.5 + Math.log10(c + 1) * 2.4));
        if (n.isBridgeNode) base += 2.2;
        if (n.isCoCitedHub) base += Math.min(3.0, 1.2 + Math.max(0, Number(n.inDegree || 2) - 1) * 0.6);
        return Math.min(18.5, base);
      }

      function graphScale(rect) {
        return Math.max(0.0001, Math.min(rect.width / GRAPH_W, rect.height / GRAPH_H));
      }

      function clientToGraphWorld(svgEl, clientX, clientY) {
        const rect = svgEl.getBoundingClientRect();
        const scale = graphScale(rect);
        const svgX = (clientX - rect.left - (rect.width - GRAPH_W * scale) / 2) / scale;
        const svgY = (clientY - rect.top - (rect.height - GRAPH_H * scale) / 2) / scale;
        const z = state.graphZoom;
        return {
          svgX,
          svgY,
          x: (svgX - z.x) / z.k,
          y: (svgY - z.y) / z.k
        };
      }

      function computeTimelineTargets(nodes) {
        const validYear = (year) => Number.isInteger(Number(year)) && Number(year) >= 1000 && Number(year) <= 9999;
        const byYearBuckets = new Map();
        const unknownGroup = [];
        nodes.forEach((n) => {
          if (validYear(n.year)) {
            const yr = Number(n.year);
            if (!byYearBuckets.has(yr)) byYearBuckets.set(yr, []);
            byYearBuckets.get(yr).push(n);
          } else {
            unknownGroup.push(n);
          }
        });

        const sortedYears = [...byYearBuckets.keys()].sort((a, b) => a - b);
        const minY = sortedYears.length ? sortedYears[0] : 2020;
        const maxY = sortedYears.length ? sortedYears[sortedYears.length - 1] : 2026;
        const yearSpan = Math.max(1, maxY - minY);

        const rawBuckets = sortedYears.map((yr) => ({
          key: String(yr),
          year: yr,
          label: String(yr),
          nodes: byYearBuckets.get(yr) || []
        }));
        if (unknownGroup.length > 0) {
          rawBuckets.push({
            key: "unknown",
            year: null,
            label: "未知",
            nodes: unknownGroup
          });
        }

        const K = rawBuckets.length;
        const leftPad = 82;
        const rightPad = 60;
        const usableW = GRAPH_W - leftPad - rightPad;

        const xPositions = rawBuckets.map((b, idx) => {
          if (K === 1) return GRAPH_CX;
          const evenT = idx / Math.max(1, K - 1);
          const linearT = b.year !== null && sortedYears.length > 1 ? (b.year - minY) / yearSpan : evenT;
          const blendedT = 0.72 * evenT + 0.28 * linearT;
          return leftPad + blendedT * usableW;
        });

        // Enforce minimum horizontal separation between adjacent year columns
        if (K > 1) {
          const minGap = Math.min(54, usableW / (K - 1));
          for (let i = 1; i < K; i++) {
            if (xPositions[i] - xPositions[i - 1] < minGap) {
              xPositions[i] = xPositions[i - 1] + minGap;
            }
          }
          const overflow = xPositions[K - 1] - (GRAPH_W - rightPad);
          if (overflow > 0) {
            for (let i = K - 1; i >= 0; i--) {
              xPositions[i] -= overflow * (i / Math.max(1, K - 1));
            }
          }
        }

        const topY = 64;
        const bottomY = GRAPH_H - 64;
        const timelineColumns = [];

        rawBuckets.forEach((b, colIdx) => {
          const xPos = xPositions[colIdx] ?? GRAPH_CX;
          const sortedGroup = b.nodes.slice().sort((a, c) => {
            if (a.role === "seed" && c.role !== "seed") return -1;
            if (c.role === "seed" && a.role !== "seed") return 1;
            return Number(c.citationCount || 0) - Number(a.citationCount || 0);
          });
          const total = sortedGroup.length;
          const totalCitations = sortedGroup.reduce((acc, item) => acc + Number(item.citationCount || 0), 0);

          sortedGroup.forEach((n, idx) => {
            const staggerX = total >= 5 ? (idx % 2 === 0 ? -11 : 11) : total >= 3 ? (idx % 2 === 0 ? -6 : 6) : 0;
            n.targetX = Math.max(leftPad - 22, Math.min(GRAPH_W - rightPad, xPos + staggerX));
            n.targetY =
              total === 1
                ? GRAPH_CY - 8
                : topY + (idx / Math.max(1, total - 1)) * (bottomY - topY);
            n.timelineYearKey = b.key;
          });

          timelineColumns.push({
            key: b.key,
            year: b.year,
            label: b.label,
            x: xPos,
            count: total,
            totalCitations,
            nodes: sortedGroup
          });
        });

        graphSim.timelineColumns = timelineColumns;
      }

      function buildTimelineSvgGuides() {
        if (state.graphLayout !== "timeline") return "";
        const cols = graphSim.timelineColumns || [];
        const width = Math.min(64, (GRAPH_W - 134) / cols.length);
        const step = Math.ceil(cols.length / 10);
        const lanes = cols.map((col, i) => {
          const selected = state.timelineYearFilter === col.key;
          const show = selected || i % step === 0;
          const x = col.x.toFixed(1);
          return `<g class="timeline-year-tick" data-year-key="${esc(col.key)}">
            <rect x="${col.x - width / 2}" y="14" width="${width}" height="${GRAPH_H - 24}"
              rx="6" fill="${selected ? "var(--accent-soft)" : "transparent"}" />
            <line x1="${x}" y1="42" x2="${x}" y2="${GRAPH_H - 38}" stroke="var(--border-primary)" stroke-dasharray="3,4"/>
            ${show ? `
              <text x="${x}" y="31" text-anchor="middle" fill="var(--text-secondary)">${col.count} 篇</text>
              <text x="${x}" y="${GRAPH_H - 16}" text-anchor="middle" font-weight="600"
                fill="${selected ? "var(--accent)" : "var(--text-primary)"}">${esc(col.label)}</text>` : ""}
          </g>`;
        });
        return `<g class="timeline-guides">
          <line x1="42" y1="${GRAPH_H - 38}" x2="${GRAPH_W - 24}" y2="${GRAPH_H - 38}" stroke="var(--border-primary)"/>
          ${lanes.join("")}
        </g>`;
      }

      function inspectGraphNodePaper(node) {
        if (!node) return;
        const rawP = node.paper || {};
        const pKey = rawP.paper_key || node.paperKey || node.id;
        const latestP = findUpdatedPaper(pKey, rawP) || { ...rawP, paper_key: pKey };
        inspectPaper({ ...latestP, paper_key: latestP.paper_key || pKey });
      }

      function renderGraphFloatingBar() {
        const tooltipEl = document.getElementById("graphHoverTooltip");
        if (!tooltipEl) return;
        const activeId = graphSim.hoveredNodeId || state.graphSelectedNodeId;
        const n = activeId ? graphSim.nodeById.get(activeId) : null;
        if (!n || !n.paper) {
          tooltipEl.classList.add("hidden");
          graphSim.lastTooltipKey = "";
          return;
        }
        const p = findUpdatedPaper(n.paper.paper_key || n.paperKey || n.id, n.paper) || n.paper;
        const deg = graphSim.neighborsById.get(n.id)?.size || 0;
        const rankBadge = String(p.venue_rank?.badges?.[0] || "").replace(/^🏆\s*/, "");
        const renderKey = JSON.stringify([n.id, state.graphSelectedNodeId, deg, n.role, graphNodeMeta(n), rankBadge, p.title || n.title]);
        tooltipEl.classList.remove("hidden");
        if (graphSim.lastTooltipKey === renderKey) {
          return;
        }
        graphSim.lastTooltipKey = renderKey;

        const hovering = n.id !== state.graphSelectedNodeId;
        const meta = graphNodeMeta(n);
        if (rankBadge) meta.push(rankBadge);
        if (n.isBridgeNode) meta.push("桥梁文献");
        if (n.isCoCitedHub) meta.push(`共被引 ${n.inDegree} 次`);
        tooltipEl.innerHTML = `
          <div class="graph-caption">
            ${graphRoleLabel(n.role)}
            ${hovering ? "<span>预览</span>" : ""}
            <span>关联 ${deg} 篇</span>
          </div>
          <button type="button" class="graph-paper-link" id="btnGraphTooltipInspect" title="阅读论文详情">
            ${esc(p.title || n.title)}
          </button>
          <span class="graph-meta">${graphFacts(meta)}</span>`;
        tooltipEl.querySelector("#btnGraphTooltipInspect").addEventListener("click", () => {
          if (hovering) {
            selectGraphNode(n);
            tooltipEl.querySelector("#btnGraphTooltipInspect").focus({ preventScroll: true });
          }
          inspectGraphNodePaper(n);
        });
        if (!tooltipEl.dataset.hoverBound) {
          tooltipEl.dataset.hoverBound = "1";
          tooltipEl.addEventListener("pointerenter", () => {
            graphSim.tooltipHovered = true;
            if (graphSim.hoverLeaveTimer) {
              clearTimeout(graphSim.hoverLeaveTimer);
              graphSim.hoverLeaveTimer = null;
            }
          });
          tooltipEl.addEventListener("pointerleave", () => {
            graphSim.tooltipHovered = false;
            if (graphSim.hoveredNodeId && !graphSim.draggingNode) {
              graphSim.hoveredNodeId = null;
              updateGraphVisualHighlights();
            }
          });
        }
      }

      function updateGraphVisualHighlights() {
        const focusId = graphSim.hoveredNodeId || state.graphSelectedNodeId;
        const focusNeighbors = graphSim.hoveredNodeId ? graphSim.neighborsById.get(graphSim.hoveredNodeId) || new Set() : null;
        const yearFilter = state.graphLayout === "timeline" ? state.timelineYearFilter : null;

        for (const n of graphSim.nodes) {
          const gEl = graphSim.nodeElMap.get(n.id);
          if (!gEl) continue;
          const circleEl = gEl.querySelector("circle.node-main");
          const ringEl = gEl.querySelector("circle.node-ring");
          const textEl = gEl.querySelector("text.node-label");
          const pinBadgeEl = gEl.querySelector("text.node-pin");

          const isSelected = n.id === state.graphSelectedNodeId;
          gEl.setAttribute("aria-pressed", String(isSelected));
          gEl.setAttribute("tabindex", isSelected ? "0" : "-1");
          gEl.setAttribute("aria-label", `${n.colorLabel || graphRole(n.role)[0]}，${n.title || n.shortLabel}${n.pinned ? "，已固定" : ""}`);
          const isHovered = n.id === graphSim.hoveredNodeId;
          const isNeighborOfHover = focusNeighbors ? focusNeighbors.has(n.id) : false;
          const matchesYearFilter = !yearFilter || n.timelineYearKey === yearFilter;

          let opacity = 1;
          if (graphSim.hoveredNodeId && !isHovered && !isNeighborOfHover) {
            opacity = 0.22;
          } else if (yearFilter && !matchesYearFilter && !isSelected) {
            opacity = 0.25;
          }
          gEl.style.opacity = String(opacity);
          gEl.classList.toggle("muted", opacity < 1);

          if (circleEl) {
            const strokeColor = isSelected ? "var(--text-primary)" : isHovered ? "var(--accent)" : n.inZotero ? "var(--warning)" : "var(--bg-primary)";
            const sw = isSelected ? 3.2 : isHovered ? 2.8 : n.inZotero ? 2.5 : 1.6;
            circleEl.setAttribute("stroke", strokeColor);
            circleEl.setAttribute("stroke-width", String(sw));
          }
          if (ringEl) {
            ringEl.setAttribute("opacity", isSelected || isHovered ? "0.42" : "0");
            ringEl.setAttribute("stroke", isSelected ? "var(--text-primary)" : "var(--accent)");
          }
          if (textEl) {
            textEl.setAttribute("font-weight", isSelected || isHovered ? "700" : "500");
          }
          if (pinBadgeEl) {
            pinBadgeEl.textContent = n.pinned ? "◆" : "";
          }
        }

        for (const e of graphSim.edges) {
          const lineEl = graphSim.edgeElMap.get(e.id);
          if (!lineEl) continue;
          const isConnectedToFocus = e.sourceId === focusId || e.targetId === focusId;
          const isConnectedToHover =
            graphSim.hoveredNodeId && (e.sourceId === graphSim.hoveredNodeId || e.targetId === graphSim.hoveredNodeId);

          let opacity = isConnectedToFocus ? 0.95 : 0.48;
          if (graphSim.hoveredNodeId && !isConnectedToHover) {
            opacity = 0.12;
          } else if (yearFilter && e.source?.timelineYearKey !== yearFilter && e.target?.timelineYearKey !== yearFilter) {
            opacity = 0.14;
          }
          lineEl.style.opacity = String(opacity);
          const stroke = e.type === "cites" ? (isConnectedToFocus ? "var(--accent)" : "var(--text-secondary)")
            : e.type === "similar" ? "var(--warning)" : "var(--purple)";
          lineEl.setAttribute("stroke", stroke);
          lineEl.setAttribute("stroke", stroke);
          lineEl.setAttribute("stroke-width", isConnectedToFocus ? "2.3" : "1.3");
          lineEl.classList.toggle("active-flow", Boolean(isConnectedToFocus && e.type === "cites"));
        }

        positionGraphLabels();
        renderGraphFloatingBar();
      }

      const graphObserver = typeof ResizeObserver === "function" ? new ResizeObserver(([entry]) => {
        graphSim.frame = entry.contentRect;
        measureGraphLabels();
        syncGraphDomPositions();
      }) : null;
      graphObserver?.observe(document.getElementById("graphSvg"));

      // Read SVG text metrics once per resize or structural change, never inside the physics loop.
      function measureGraphLabels() {
        graphSim.labels = [];
        if (!graphObserver) graphSim.frame = document.getElementById("graphSvg").getBoundingClientRect();
        if (!graphSim.frame?.width) return;
        for (const node of graphSim.nodes) {
          const label = graphSim.nodeElMap.get(node.id)?.querySelector(".node-label");
          if (label) graphSim.labels.push({ node, label, width: label.getComputedTextLength?.() || 0 });
        }
      }

      function fitGraphView() {
        const frame = graphSim.frame;
        if (!frame?.width || !graphSim.nodes.length || !graphSim.autoFit || state.graphLayout !== "force") return;
        const scale = graphScale(frame);
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const n of graphSim.nodes) {
          left = Math.min(left, n.x - n.r);
          top = Math.min(top, n.y - n.r);
          right = Math.max(right, n.x + n.r);
          bottom = Math.max(bottom, n.y + n.r);
        }
        const k = Math.min(3, Math.min(1.75, frame.width / (right - left + 88), frame.height / (bottom - top + 72)) / scale);
        state.graphZoom = { k, x: GRAPH_CX - (left + right) * k / 2, y: GRAPH_CY - (top + bottom) * k / 2 };
      }

      function positionGraphLabels() {
        const { labels, frame } = graphSim;
        if (!labels?.length || !frame?.width) return;
        const z = state.graphZoom;
        const scale = graphScale(frame);
        const px = z.k * scale;
        const worldX = x => frame.width / 2 + (z.x + z.k * x - GRAPH_CX) * scale;
        const worldY = y => frame.height / 2 + (z.y + z.k * y - GRAPH_CY) * scale;
        const boxes = graphSim.nodes.map(n => ({ x: worldX(n.x), y: worldY(n.y), w: (n.r + 5) * px, h: (n.r + 5) * px }));
        const selected = graphSim.hoveredNodeId || state.graphSelectedNodeId;
        const limit = frame.width < 480 ? 6 : 12;
        const edge = state.graphLayout === "timeline" ? 36 * scale + 8 : 4;
        let count = 0;
        // Prioritize the active paper. If all four sides are crowded, the dock still has its full title.
        const active = labels.find(item => item.node.id === selected);
        const ordered = active ? [active, ...labels.filter(item => item !== active)] : labels;
        for (const [i, { node, label, width }] of ordered.entries()) {
          const x = worldX(node.x), y = worldY(node.y);
          const w = width * .55 + 4, h = 10;
          const r = (node.r + 6) * px;
          let placed = false;
          if (count < limit && i < limit * 3) {
            const side = x < frame.width / 2 ? -r - w : r + w;
            const end = y < frame.height / 2 ? -r - h : r + h;
            const slots = Math.abs(x - frame.width / 2) > Math.abs(y - frame.height / 2)
              ? [[side, 0], [0, end], [0, -end], [-side, 0]]
              : [[0, end], [side, 0], [-side, 0], [0, -end]];
            for (const [dx, dy] of slots) {
              const cx = x + dx, cy = y + dy;
              if (cx - w < 0 || cy - h < edge || cx + w > frame.width || cy + h > frame.height - edge) continue;
              if (boxes.some(box => Math.abs(box.x - cx) < box.w + w && Math.abs(box.y - cy) < box.h + h)) continue;
              boxes.push({ x: cx, y: cy, w, h });
              label.setAttribute("transform", `translate(${dx / px},${dy / px}) scale(${1 / px})`);
              placed = true;
              count++;
              break;
            }
          }
          label.style.visibility = placed ? "visible" : "hidden";
        }
      }

      function syncGraphDomPositions() {
        fitGraphView();
        positionGraphLabels();
        if (graphSim.viewportEl) {
          const z = state.graphZoom;
          graphSim.viewportEl.setAttribute("transform", `translate(${z.x.toFixed(2)},${z.y.toFixed(2)}) scale(${z.k.toFixed(3)})`);
        }
        for (const n of graphSim.nodes) {
          const gEl = graphSim.nodeElMap.get(n.id);
          if (gEl) {
            gEl.setAttribute("transform", `translate(${n.x.toFixed(2)},${n.y.toFixed(2)})`);
          }
        }
        for (const e of graphSim.edges) {
          const lineEl = graphSim.edgeElMap.get(e.id);
          const s = e.source;
          const t = e.target;
          if (!lineEl || !s || !t) continue;
          const dx = t.x - s.x;
          const dy = t.y - s.y;
          const dist = Math.hypot(dx, dy) || 1;
          const startPad = s.r + 1;
          const endPad = e.type === "cites" ? t.r + 5 : t.r + 1;
          const x1 = dist > startPad + endPad ? s.x + (dx / dist) * startPad : s.x;
          const y1 = dist > startPad + endPad ? s.y + (dy / dist) * startPad : s.y;
          const x2 = dist > startPad + endPad ? t.x - (dx / dist) * endPad : t.x;
          const y2 = dist > startPad + endPad ? t.y - (dy / dist) * endPad : t.y;
          lineEl.setAttribute("x1", x1.toFixed(2));
          lineEl.setAttribute("y1", y1.toFixed(2));
          lineEl.setAttribute("x2", x2.toFixed(2));
          lineEl.setAttribute("y2", y2.toFixed(2));
        }
      }

      function stepGraphPhysics() {
        const nodes = graphSim.nodes;
        const edges = graphSim.edges;
        if (!nodes.length) {
          graphSim.rafId = null;
          return;
        }

        graphSim.alpha += (graphSim.alphaTarget - graphSim.alpha) * 0.048;
        const alpha = graphSim.alpha;

        if (state.graphLayout === "timeline") {
          // Spring attraction toward timeline column + clean vertical spacing within each swimlane
          for (let i = 0; i < nodes.length; i++) {
            const a = nodes[i];
            if (a.fx == null) {
              a.vx += ((a.targetX ?? GRAPH_CX) - a.x) * 0.24 * Math.max(0.3, alpha);
              a.vy += ((a.targetY ?? GRAPH_CY) - a.y) * 0.16 * Math.max(0.3, alpha);
            }
            for (let j = i + 1; j < nodes.length; j++) {
              const b = nodes[j];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const dist = Math.hypot(dx, dy) || 0.5;
              const minDist = a.r + b.r + 16;
              if (dist < minDist) {
                const push = ((minDist - dist) / dist) * 0.32 * Math.max(0.25, alpha);
                const sameCol = a.timelineYearKey === b.timelineYearKey;
                const px = dx * push * (sameCol ? 0.35 : 0.15);
                const py = dy * push;
                if (a.fx == null) { a.vx -= px; a.vy -= py; }
                if (b.fx == null) { b.vx += px; b.vy += py; }
              }
            }
          }
        } else {
          // Obsidian Force-Directed Galaxy Physics:
          // 1. Many-body Coulomb repulsion + Soft label collision avoidance
          for (let i = 0; i < nodes.length; i++) {
            const a = nodes[i];
            for (let j = i + 1; j < nodes.length; j++) {
              const b = nodes[j];
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
                dx = (Math.random() - 0.5) * 2;
                dy = (Math.random() - 0.5) * 2;
              }
              const distSq = dx * dx + dy * dy + 16;
              const dist = Math.sqrt(distSq);
              const charge = (a.role === "seed" || b.role === "seed" ? 3100 : 2100) * alpha;
              let force = charge / distSq;
              const minSep = a.r + b.r + 24;
              if (dist < minSep) {
                force += (minSep - dist) * 0.42 * Math.max(0.2, alpha);
              }
              const fx = (dx / dist) * force;
              const fy = (dy / dist) * force;
              if (a.fx == null) { a.vx -= fx; a.vy -= fy; }
              if (b.fx == null) { b.vx += fx; b.vy += fy; }
            }
          }

          // 2. Hooke's Law Spring Link Forces (pulls connected neighbors fluidly when dragging!)
          for (const e of edges) {
            const s = e.source;
            const t = e.target;
            if (!s || !t) continue;
            const dx = t.x - s.x;
            const dy = t.y - s.y;
            const dist = Math.hypot(dx, dy) || 1;
            const restLen = e.type === "cites" ? 116 : e.type === "similar" ? 136 : 102;
            const stiffness = (e.type === "cites" ? 0.082 : 0.062) * Math.max(0.18, alpha);
            const f = (dist - restLen) * stiffness;
            const fx = (dx / dist) * f;
            const fy = (dy / dist) * f;
            const sWeight = s.fx != null ? 0 : t.fx != null ? 1.0 : 0.5;
            const tWeight = t.fx != null ? 0 : s.fx != null ? 1.0 : 0.5;
            s.vx += fx * sWeight;
            s.vy += fy * sWeight;
            t.vx -= fx * tWeight;
            t.vy -= fy * tWeight;
          }

          // 3. Gentle Centering & Role Flow Gravity
          for (const n of nodes) {
            if (n.fx != null) continue;
            const idealX =
              n.id === graphSim.centerId
                ? GRAPH_CX
                : n.role === "reference"
                  ? GRAPH_CX - 32
                  : n.role === "citation"
                    ? GRAPH_CX + 32
                    : GRAPH_CX;
            const idealY = GRAPH_CY;
            const pull = n.id === graphSim.centerId ? 0.045 * alpha : 0.022 * alpha;
            n.vx += (idealX - n.x) * pull;
            n.vy += (idealY - n.y) * pull;
          }
        }

        // 4. Velocity integration, damping & soft boundary bounce
        let maxDisp = 0;
        for (const n of nodes) {
          if (n.fx != null && n.fy != null) {
            n.x = n.fx;
            n.y = n.fy;
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          n.vx *= 0.78;
          n.vy *= 0.78;
          const speed = Math.hypot(n.vx, n.vy);
          if (speed > 14) {
            n.vx = (n.vx / speed) * 14;
            n.vy = (n.vy / speed) * 14;
          }
          n.x += n.vx;
          n.y += n.vy;

          // Soft elastic boundary walls
          const padX = 46;
          const padY = 34;
          if (n.x < padX) { n.x = padX; n.vx *= -0.4; }
          if (n.x > GRAPH_W - padX) { n.x = GRAPH_W - padX; n.vx *= -0.4; }
          if (n.y < padY) { n.y = padY; n.vy *= -0.4; }
          if (n.y > GRAPH_H - padY) { n.y = GRAPH_H - padY; n.vy *= -0.4; }

          maxDisp = Math.max(maxDisp, Math.hypot(n.vx, n.vy));
        }

        syncGraphDomPositions();

        if (graphSim.alpha > 0.005 || graphSim.alphaTarget > 0 || maxDisp > 0.08) {
          graphSim.rafId = requestAnimationFrame(stepGraphPhysics);
        } else {
          graphSim.rafId = null;
        }
      }

      function stopGraphPhysics() {
        if (graphSim.rafId !== null) cancelAnimationFrame(graphSim.rafId);
        graphSim.rafId = null;
        if (graphSim.hoverLeaveTimer !== null) {
          clearTimeout(graphSim.hoverLeaveTimer);
          graphSim.hoverLeaveTimer = null;
        }
        graphSim.pointerCleanup?.();
        graphSim.pointerCleanup = null;
        graphSim.draggingNode = null;
        graphSim.hoveredNodeId = null;
        graphSim.tooltipHovered = false;
        graphSim.alphaTarget = 0;
      }

      function startGraphPhysics(reheatAlpha = 0.85) {
        if (disposed || document.hidden || state.activeTab !== "graph" || !graphSim.nodes.length ||
            !document.getElementById("detailViewContainer").classList.contains("hidden")) return;
        graphSim.alpha = Math.max(graphSim.alpha, reheatAlpha);
        if (graphSim.rafId === null) {
          graphSim.rafId = requestAnimationFrame(stepGraphPhysics);
        }
      }

      document.addEventListener("visibilitychange", () => {
        if (document.hidden) stopGraphPhysics();
        else startGraphPhysics(0.2);
      });
      window.addEventListener("pagehide", () => {
        disposed = true;
        stopLookup();
        clearTimeout(bannerTimer);
        ro?.disconnect();
        graphObserver?.disconnect();
        stopGraphPhysics();
        if (state.doc2mdPollTimer) {
          clearTimeout(state.doc2mdPollTimer);
          state.doc2mdPollTimer = null;
        }
        for (const { reject, timer } of pendingRpc.values()) {
          clearTimeout(timer);
          reject(new Error("面板已关闭"));
        }
        pendingRpc.clear();
        state.inlineSubRuns.clear();
      });
