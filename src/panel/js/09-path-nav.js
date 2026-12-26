      // A run is a branch only when the user actually followed a paper or author.
      // Visits, matching search terms and timestamps are not evidence of ancestry.
      function markDetailOrigin(paper) {
        const body = document.getElementById("detailBody");
        if (detailReturn && detailReturn.identity === (paper.paper_key || paper.title)) return;
        const active = state.panelData?.activeRun;
        const owner = active?.papers?.includes(paper) ? active :
          [...state.inlineSubRuns.values()].find(entry => entry.bundle?.papers?.includes(paper))?.bundle;
        body.setAttribute("data-origin-run", owner?.runId || "");
      }

      function captureRunOrigin(name, args, button, lookup) {
        const author = name === "search_author" || (name === "search_ai4scholar" && args.mode === "gs-author");
        if ((!author && name !== "explore_related") || !button) return null;
        // Capture before asynchronous work replaces the originating button.
        const parentId = state.inlineSubRuns.get(button.dataset.parentKey)?.bundle?.runId ||
          button.closest("[data-origin-run]")?.getAttribute("data-origin-run") ||
          (button.closest("#activeRunContent") ? state.panelData?.activeRun?.runId : null);
        if (!parentId) return null;
        return author
          ? { parentId, label: "学者", title: button.dataset.name || args.query, provider: args.provider || button.dataset.prov }
          : { parentId, label: lookup?.label, title: lookup?.title };
      }

      function runPathModel(data) {
        const active = data.activeRun;
        const history = data.runNavHistory || [];
        const byId = new Map((data.recentRuns || []).map(run => [run.runId, run]));
        for (const run of history) if (!byId.has(run.runId)) byId.set(run.runId, run);
        if (active?.runId) {
          const meta = byId.get(active.runId);
          byId.set(active.runId, {
            ...meta, runId: active.runId, humanTitle: active.run?.humanSummary?.title || meta?.humanTitle,
            count: active.papers?.length || active.results?.length || active.run?.author_candidates?.length || meta?.count
          });
        }
        // Only retain live branches. Missing parents become roots without relinking grandchildren.
        const ids = new Set([...history.map(run => run.runId).reverse(), ...state.navStack, active?.runId]);
        for (const [id, origin] of state.runOrigins) {
          if (!byId.has(id)) state.runOrigins.delete(id);
          else {
            ids.add(id);
            ids.add(origin.parentId);
          }
        }
        const children = new Map();
        const nodes = new Map();
        for (const id of ids) {
          const run = byId.get(id);
          if (!id || !run) continue;
          const origin = state.runOrigins.get(id);
          const parent = byId.has(origin?.parentId) ? origin.parentId : null;
          const label = origin?.title ? origin.label :
            run.action === "author" || run.humanTitle?.startsWith?.("学者：") ? "学者" : run.action === "search" ? "主题" : "";
          const source = { openalex: "OpenAlex", "semantic-scholar": "S2", "google-scholar": "Google Scholar" }[origin?.provider];
          // Display only human summaries or the clicked author / paper, never serialized tool arguments.
          const text = String(origin?.title || run.humanTitle || run.modeLabel || "检索结果");
          const title = /(?:file:\/\/|\b[a-z]:[\\/]|\\\\|\/(?:Users|home)\/|(?:api[_-]?key|token|password)\s*[=:]|(?:sk-|sci-)[\w-]{12})/i.test(text)
            ? "检索记录" : text.replace(/^检索：「(.+)」$/, "$1").replace(/^学者：/, "");
          const count = run.count ?? (run.paperCount || run.resultCount);
          nodes.set(id, { title, label, count, source });
          if (!children.has(parent)) children.set(parent, []);
          children.get(parent).push(id);
        }
        return { nodes, children };
      }

      function renderSessionNavBar(data) {
        const nav = document.getElementById("runSessionNavBar");
        if (!nav || !data) return;
        const activeId = data.activeRun?.runId;
        if (activeId && !state.navSwitching && state.navStack[state.navIndex] !== activeId) {
          state.navStack = state.navStack.slice(0, state.navIndex + 1).filter(id => id !== activeId);
          state.navStack.push(activeId);
          state.navIndex = state.navStack.length - 1;
        }
        const { nodes, children } = runPathModel(data);
        const current = nodes.get(activeId);
        const title = current?.label && current.label !== "主题"
          ? `${current.label}：${current.title}` : current?.title || "检索结果";
        if (nodes.size <= 1 && (current || !nodes.size)) {
          nav.innerHTML = current ? `<h2 class="run-path-title">${esc(title)}</h2>` : "";
          return;
        }

        function branch(parent) {
          return (children.get(parent) || []).map(id => {
            const node = nodes.get(id);
            return `<li>
              <button type="button" class="run-path-item" data-run-id="${esc(id)}" ${id === activeId ? 'aria-current="page"' : ""}>
                <span class="run-path-text">${node.label ? `<span>${esc(node.label)}</span>` : ""}${esc(node.title)}${node.source ? ` <small>${esc(node.source)}</small>` : ""}</span>
                ${id === activeId ? "<small>当前</small>" : ""}
                ${node.count != null ? `<small>${esc(node.count)} 条</small>` : ""}
              </button>
              ${children.has(id) ? `<ol>${branch(id)}</ol>` : ""}
            </li>`;
          }).join("");
        }
        const previous = document.activeElement?.closest("#runSessionNavBar") ? document.activeElement : null;
        const expanded = nav.querySelector("#btnRunPath")?.getAttribute("aria-expanded") === "true";
        const chevron = '<svg class="ui-icon" aria-hidden="true"><use href="#ui-chevron-down"/></svg>';
        nav.innerHTML = `
          <nav aria-label="切换检索结果">
            <div class="run-path-bar">
              <h2 class="run-path-title">
                <button type="button" id="btnRunPath" aria-controls="runPathList" aria-expanded="${expanded}">
                  <span>${esc(title)}</span><span class="run-path-label">检索路径${chevron}</span>
                </button>
              </h2>
              <button type="button" id="btnNavBackRun" aria-label="后退" title="上一个查看的结果" ${state.navIndex > 0 ? "" : "disabled"}>${chevron}</button>
              <button type="button" id="btnNavForwardRun" aria-label="前进" title="下一个查看的结果" ${state.navIndex >= 0 && state.navIndex < state.navStack.length - 1 ? "" : "disabled"}>${chevron}</button>
            </div>
            <ol id="runPathList" aria-label="检索路径" ${expanded ? "" : "hidden"}>${branch(null)}</ol>
          </nav>`;

        const toggle = nav.querySelector("#btnRunPath");
        const list = nav.querySelector("#runPathList");
        const items = [...list.querySelectorAll(".run-path-item")];
        const setOpen = open => {
          toggle.setAttribute("aria-expanded", String(open));
          list.hidden = !open;
          if (!open) toggle.focus();
        };
        toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
        nav.querySelector("nav").addEventListener("keydown", e => {
          if (e.key === "Escape" && !list.hidden) {
            e.preventDefault();
            setOpen(false);
          } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            const index = items.indexOf(e.target);
            if (index < 0 && e.target !== toggle) return;
            e.preventDefault();
            setOpen(true);
            if (e.key === "Home") items[0]?.focus();
            else if (e.key === "End") items.at(-1)?.focus();
            else if (index < 0) (items.find(item => item.dataset.runId === activeId) || items[0])?.focus();
            else (items[index + (e.key === "ArrowDown" ? 1 : -1)] || toggle).focus();
          }
        });

        const navigateRun = async (id, targetIndex = null) => {
          if (state.busy || state.navSwitching || !id) return;
          if (id === activeId) return setOpen(false);
          state.navSwitching = true;
          try {
            await callTool("manage_runs", { operation: "load", runId: id }, "正在切换检索结果…");
            if (state.panelData?.activeRun?.runId === id) {
              if (targetIndex !== null) state.navIndex = targetIndex;
              nav.querySelector("#btnRunPath")?.setAttribute("aria-expanded", "false");
            }
          } finally {
            state.navSwitching = false;
            renderSessionNavBar(state.panelData);
          }
        };
        onAction(nav.querySelector("#btnNavBackRun"), "click", () => navigateRun(state.navStack[state.navIndex - 1], state.navIndex - 1));
        onAction(nav.querySelector("#btnNavForwardRun"), "click", () => navigateRun(state.navStack[state.navIndex + 1], state.navIndex + 1));
        items.forEach(item => onAction(item, "click", () => navigateRun(item.dataset.runId)));
        if (previous) {
          const target = previous.id ? document.getElementById(previous.id) :
            expanded && items.find(item => item.dataset.runId === previous.dataset.runId);
          const next = target && !target.disabled ? target : toggle;
          next.focus({ preventScroll: expanded });
          if (!expanded) next.scrollIntoView?.({ block: "nearest" });
        }
      }
