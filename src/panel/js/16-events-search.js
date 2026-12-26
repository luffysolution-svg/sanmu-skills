      // =========================================================================
      // 5. Event Listeners for Forms & Actions
      // =========================================================================
      document.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchTab(btn.dataset.tab);
          if (btn.dataset.tab === "graph" && state.panelData) {
            renderRelationshipGraph(state.panelData);
          }
        });
      });

      const modeToggle = document.getElementById("modeToggle");
      const modes = document.getElementById("searchModeBar");
      if (!modes.showPopover) {
        modes.classList.add("hidden");
        modeToggle.addEventListener("click", () => modes.classList.toggle("hidden"));
      }
      document.querySelectorAll("#searchModeBar .mode-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          switchSearchMode(chip.dataset.mode);
          if (modes.hidePopover) modes.hidePopover();
          else modes.classList.add("hidden");
          const target = chip.dataset.mode === "search" ? document.getElementById("qSearch")
            : document.getElementById(chip.getAttribute("aria-controls")).querySelector("input, select");
          target?.focus();
        });
      });

      document.getElementById("btnCloseConfig").addEventListener("click", () => {
        setConfigOpen(false);
      });

      document.querySelectorAll(".api-get-link-btn").forEach((btn) => {
        onAction(btn, "click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const url = btn.dataset?.url || btn.getAttribute("data-url");
          if (url) await openExternalUrl(url);
        });
      });

      document.querySelectorAll("#configPanel label[for]").forEach((lbl) => {
        lbl.addEventListener("click", (e) => {
          const targetId = lbl.getAttribute("for");
          const targetEl = targetId ? document.getElementById(targetId) : null;
          if (targetEl) {
            e.stopPropagation();
            targetEl.focus();
          }
        });
      });

      document.querySelectorAll(".api-vis-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const targetId = btn.dataset?.target || btn.getAttribute("data-target");
          if (targetId) toggleApiInputVisibility(targetId);
        });
      });

      SECRET_FIELDS.forEach(item => {
        const inp = document.getElementById("cfg" + item.id);
        inp.addEventListener("paste", (e) => {
          const pasted = e.clipboardData?.getData?.("text");
          if (typeof pasted === "string" && pasted) {
            e.preventDefault();
            inp.value = cleanPastedSecretValue(pasted, item.stripSpaces);
            syncConfigEdits();
          }
        });
        inp.addEventListener("change", () => {
          if (inp.value) {
            inp.value = cleanPastedSecretValue(inp.value, item.stripSpaces);
            syncConfigEdits();
          }
        });
      });

      onAction(saveConfigButton, "click", async ({ currentTarget }) => {
        /** @type {Record<string, string>} */
        const fields = {};
        for (const { input, field, saved, secret } of configFields) {
          if (input.value === saved) continue;
          input.value = secret ? cleanPastedSecretValue(input.value, secret.stripSpaces) : input.value.trim();
          if (input.value === saved) continue;
          // Empty credentials never delete stored keys. Clearing them needs explicit confirmation.
          if (!input.value && field !== "politeEmail") {
            input.value = saved;
            continue;
          }
          fields[field] = input.value;
        }
        resetAllApiInputsToMasked();
        if (!syncConfigEdits()) return;
        await callTool("save_config", fields, "正在保存设置…", currentTarget);
        for (const entry of configFields) {
          if (Object.hasOwn(fields, entry.field)) entry.saved = fields[entry.field];
        }
        if (fields.doc2mdSubdir) {
          document.getElementById("doc2mdSaveDirInput").value = fields.doc2mdSubdir;
          updateDoc2mdOutputPreview();
        }
        const editing = document.activeElement === currentTarget;
        const more = syncConfigEdits();
        if (editing && !more) document.getElementById("btnCloseConfig").focus({ preventScroll: true });
        showBanner(more ? "已保存，仍有新更改待保存" : "设置已保存", "success");
      });

      onAction(document.getElementById("btnClearSavedKeys"), "click", async ({ currentTarget }) => {
        if (!await confirmAction("清空面板密钥？", "将移除面板保存的所有密钥和当前输入的密钥。插件配置、系统环境变量与联系邮箱不受影响。", "清空密钥")) return;
        const secrets = configFields.filter(f => f.secret);
        const drafts = secrets.map(f => f.input.value);
        await callTool("save_config", { clearKeys: secrets.map(f => f.field) }, "正在清空面板密钥…", currentTarget);
        secrets.forEach((entry, i) => {
          entry.saved = "";
          if (entry.input.value === drafts[i]) entry.input.value = "";
        });
        resetAllApiInputsToMasked();
        syncConfigEdits();
        showBanner("已清空面板密钥", "success");
      });

      onAction(document.getElementById("btnCheckAi4sCredits"), "click", async (e) => {
        const res = await callTool(
          "search_ai4scholar",
          { mode: "credits", preserveActiveRun: true },
          "正在查询 AI4Scholar 账户积分余额...",
          e.currentTarget
        );
        const cb = res?.creditsBalance || res?.subRun?.run?.credits_balance;
        if (cb) {
          showBanner(
            `AI4Scholar 可用积分：${cb.total_available ?? 0}（永久积分: ${cb.permanent ?? 0}，当前Key已用: ${cb.key_credits_used ?? 0}）`,
            "success"
          );
        }
      });

      onAction(document.getElementById("btnRunDoctorInCfg"), "click", async ({ currentTarget }) => {
        const report = document.getElementById("configDoctorReport");
        report.textContent = "";
        const result = await callTool("doctor_status", {}, "正在检查运行环境…", currentTarget);
        const data = result?.doctorReport;
        if (!data) return;
        const python = data.doctor?.python_supported ? "Python 可用" : "请检查 Python";
        const zotero = data.zoteroOnline ? "Zotero 已连接" : "Zotero 未连接";
        report.innerHTML = `<details>
          <summary>${python}，${zotero}。查看自检报告</summary>
          <pre class="pre-viewer">${esc(JSON.stringify(data, null, 2))}</pre>
        </details>`;
        if (!configPanel.classList.contains("hidden")) report.scrollIntoView?.({ block: "nearest" });
      });

      // Mode 1: Smart Unified Search & Chinese Query Detection
      const qSearchInput = document.getElementById("qSearch");
      const zhQueryNotice = document.getElementById("zhQueryNotice");
      const updateZhQueryNotice = () => {
        const val = (qSearchInput?.value || "").trim();
        const hasZh = /[\u4e00-\u9fff]/.test(val) && !isDirectPaperIdentifier(val);
        zhQueryNotice?.classList.toggle("hidden", !hasZh);
      };
      qSearchInput?.addEventListener("input", updateZhQueryNotice);

      onAction(document.getElementById("btnAskAiTranslateSearch"), "click", async () => {
        const raw = (qSearchInput?.value || "").trim();
        if (!raw) return showBanner("请先输入检索主题", "warn");
        const sources = [...document.querySelectorAll(".src-chk:checked")].map((c) => c.value);
        const yearFrom = readYearInput("qSearchYearFrom");
        const yearTo = readYearInput("qSearchYearTo");
        const limit = readLimitInput("qSearchLimit");
        const prompt = `我想检索关于「${raw}」的学术文献。请将该中文检索需求转写为精准的英文学术检索式（保留化学分子式、催化剂/材料术语与核心反应名），并直接调用 sanmu-paper-search 的 search_papers 工具为我执行检索（sources: ${JSON.stringify(sources.length ? sources : ["openalex", "semantic-scholar", "crossref"])}${yearFrom ? `, yearFrom: ${yearFrom}` : ""}${yearTo ? `, yearTo: ${yearTo}` : ""}, limit: ${limit}）。`;
        await sendToChat(prompt, { chineseQuery: raw, sources, yearFrom, yearTo, limit });
      });

      onAction(document.getElementById("btnSwitchExaForZh"), "click", async (e) => {
        const raw = (qSearchInput?.value || "").trim();
        if (!raw) return showBanner("请先输入检索主题", "warn");
        const yearFrom = readYearInput("qSearchYearFrom");
        const limit = readLimitInput("qSearchLimit");
        switchSearchMode("serper");
        document.getElementById("qExtChannel").value = "exa:auto";
        document.getElementById("qExtQuery").value = raw;
        if (yearFrom) document.getElementById("qExtYearFrom").value = String(yearFrom);
        document.getElementById("qExtLimit").value = String(limit);
        updateExtChannelHint();
        if (state.panelData?.configStatus?.exa_api_key?.configured) {
          await callTool(
            "search_exa",
            { query: raw, type: "auto", yearFrom, limit },
            `正在使用 Exa AI 语义直接检索中文课题「${raw}」...`,
            e.currentTarget
          );
          switchTab("results");
        } else {
          focusInvalidField(document.getElementById("btnJumpConfigFromSerper"));
        }
      });

      const filterToggle = document.getElementById("filterToggle");
      filterToggle.addEventListener("click", () => {
        const open = filterToggle.getAttribute("aria-expanded") !== "true";
        filterToggle.setAttribute("aria-expanded", String(open));
        document.getElementById("queryFilters").classList.toggle("hidden", !open);
      });
      document.getElementById("queryFilters").addEventListener("input", () => {
        const modified = [...document.querySelectorAll("#queryFilters input, #queryFilters select")].some(el =>
          el.type === "checkbox" ? !el.checked : el.tagName === "SELECT" ? el.selectedIndex !== 0 : el.value !== el.defaultValue);
        filterToggle.classList.toggle("has-filters", modified);
        filterToggle.setAttribute("aria-label", modified ? "筛选条件已修改" : "筛选条件");
      });
      const btnExecSearch = document.getElementById("btnExecSearch");
      onAction(btnExecSearch, "click", async () => {
        const raw = document.getElementById("qSearch").value.trim().replace(/[\r\n]+/g, " ");
        if (!raw) {
          qSearchInput.focus();
          return showBanner("请输入关键词或论文编号", "error");
        }

        if (isDirectPaperIdentifier(raw)) {
          const cleanId = normalizeDirectId(raw);
          await callTool("lookup_paper", { id: cleanId }, `正在精确核验标识符 ${cleanId} ...`, btnExecSearch);
          switchTab("results");
          return;
        }

        const sources = [...document.querySelectorAll(".src-chk:checked")].map((c) => c.value);
        if (!sources.length) {
          focusInvalidField(document.querySelector(".src-chk"));
          return showBanner("请至少勾选一个文献源", "error");
        }
        const yearFrom = readYearInput("qSearchYearFrom");
        const yearTo = readYearInput("qSearchYearTo");
        if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
          focusInvalidField(document.getElementById("qSearchYearFrom"));
          return showBanner("起始年份不能晚于结束年份。", "error");
        }
        const limit = readLimitInput("qSearchLimit");
        const sort = (document.getElementById("qTopicSort")?.value || "relevance").trim();
        await callTool(
          "search_papers",
          {
            query: raw,
            sources,
            yearFrom,
            yearTo,
            limit,
            ...(sort && sort !== "relevance" ? { sort } : {})
          },
          `正在多源检索「${raw}」并去重查重...`,
          btnExecSearch
        );
        switchTab("results");
      });
      bindEnterKey(document.getElementById("qSearch"), btnExecSearch);
      bindEnterKey(document.getElementById("qSearchYearFrom"), btnExecSearch);
      bindEnterKey(document.getElementById("qSearchYearTo"), btnExecSearch);

      // Mode 2: Google Scholar / Patents / PubMed / Snippets (AI4Scholar & Serper) & Exa AI Search
      const btnExecExtSearch = document.getElementById("btnExecExtSearch");
      onAction(btnExecExtSearch, "click", async () => {
        const query = document.getElementById("qExtQuery").value.trim();
        if (!query) return showBanner("请输入检索关键词或描述", "error");
        const channel = document.getElementById("qExtChannel").value;
        const yearFrom = readYearInput("qExtYearFrom");
        const yearTo = document.getElementById("qExtYearTo") ? readYearInput("qExtYearTo") : undefined;
        if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
          return showBanner("起始年份不能晚于结束年份。", "error");
        }
        const limit = readLimitInput("qExtLimit");

        if (channel.startsWith("sciverse:")) {
          const svMode = channel.slice("sciverse:".length) || "semantic-search";
          const semanticMode = document.getElementById("qExtSciverseSemMode")?.value || "balanced";
          const freshnessBoost = document.getElementById("qExtSciverseFreshness")?.value || "NONE";
          const impactBoost = document.getElementById("qExtSciverseImpact")?.value || "NONE";
          const goal = document.getElementById("qExtSciverseGoal")?.value || "reproduction";
          await callTool(
            "search_sciverse",
            {
              mode: svMode,
              query,
              yearFrom,
              yearTo,
              limit,
              ...(svMode === "semantic-search" ? { semanticMode } : {}),
              ...(svMode === "meta-search" ? { freshnessBoost, impactBoost } : {}),
              ...(svMode === "schema-materials" ? { goal, saveDir: getChosenSaveDir() } : {})
            },
            `正在通过 SciVerse (${svMode}) 检索「${query}」...`,
            btnExecExtSearch
          );
        } else if (channel.startsWith("exa:")) {
          await callTool(
            "search_exa",
            { query, type: "auto", yearFrom, yearTo, limit },
            `正在使用 Exa AI 语义检索「${query}」...`,
            btnExecExtSearch
          );
        } else if (channel.startsWith("ai4s:")) {
          const ai4sMode = channel.slice("ai4s:".length) || "gs-search";
          const country = (document.getElementById("qExtPatentCountry")?.value || "").trim() || undefined;
          const patentStatus = (document.getElementById("qExtPatentStatus")?.value || "").trim() || undefined;
          const assignee = (document.getElementById("qExtPatentAssignee")?.value || "").trim() || undefined;
          await callTool(
            "search_ai4scholar",
            {
              mode: ai4sMode,
              query,
              yearFrom,
              yearTo,
              limit,
              ...(ai4sMode === "patents" ? { country, patentStatus, assignee } : {})
            },
            `正在通过 AI4Scholar (${ai4sMode}) 检索「${query}」...`,
            btnExecExtSearch
          );
        } else {
          const serperType = channel.split(":")[1] || "scholar";
          await callTool(
            "search_serper",
            { query, type: serperType, yearFrom, yearTo, limit },
            `正在通过 Google ${serperType === "patents" ? "Patents 检索专利" : "Scholar 检索学术文献"}「${query}」...`,
            btnExecExtSearch
          );
        }
        switchTab("results");
      });
      bindEnterKey(document.getElementById("qExtQuery"), btnExecExtSearch);
      bindEnterKey(document.getElementById("qExtYearFrom"), btnExecExtSearch);
      bindEnterKey(document.getElementById("qExtYearTo"), btnExecExtSearch);

      // Mode 5: AI4Scholar Scientific Drawing (Nano Draw) & Auto-Cite
      const qStudioToolMode = document.getElementById("qStudioToolMode");
      const updateStudioModeUi = () => {
        const val = qStudioToolMode?.value || "draw:smart";
        const isAutoCite = val === "auto-cite";
        document.getElementById("studioDrawOptionsRow")?.classList.toggle("hidden", isAutoCite);
        document.getElementById("studioImageInputWrap")?.classList.toggle("hidden", isAutoCite);
        document.getElementById("studioAutoCiteOptionsRow")?.classList.toggle("hidden", !isAutoCite);
        document.getElementById("qStudioPrompt").placeholder = isAutoCite ? "粘贴需要引用的原文" : val === "draw:vectorize" ? "补充希望保留的细节" : "描述图中要表达的内容";
        document.getElementById("btnExecStudio").textContent = ({
          "draw:vectorize": "转换图片", "draw:critic": "审阅图片", "draw:edit": "修改图片", "auto-cite": "匹配引用"
        })[val] || "生成配图";
        const lbl = document.getElementById("qStudioPromptLabel");
        if (lbl) {
          lbl.textContent = isAutoCite
            ? "待标注段落（100–10000 字符）"
            : val === "draw:vectorize"
              ? "转换说明（可选）"
              : "配图描述";
        }
      };
      qStudioToolMode?.addEventListener("change", updateStudioModeUi);

      const btnExecStudio = document.getElementById("btnExecStudio");
      onAction(btnExecStudio, "click", async () => {
        const rawMode = document.getElementById("qStudioToolMode")?.value || "draw:smart";
        const prompt = (document.getElementById("qStudioPrompt")?.value || "").trim();
        const saveDir = getChosenSaveDir();

        if (rawMode === "auto-cite") {
          if (prompt.length < 100 || prompt.length > 10000) {
            return showBanner("Auto-Cite 需要输入 100 至 10000 字符的学术文本段落。", "error");
          }
          const citationStyle = document.getElementById("qStudioCiteStyle")?.value || "gbt7714";
          const minCitations = readIntegerInput("qStudioMinCitations", "最少引用数", 8, 1, 50);
          const field = (document.getElementById("qStudioCiteField")?.value || "").trim() || undefined;
          await callTool(
            "ai4scholar_draw_and_cite",
            {
              mode: "auto-cite",
              prompt,
              citationStyle,
              minCitations,
              field,
              saveDir
            },
            "正在调用 AI4Scholar Auto-Cite 检索真实文献并自动插入引用标注（约需 20-60 秒）...",
            btnExecStudio
          );
        } else {
          const drawAction = rawMode.split(":")[1] || "smart";
          const refImg = (document.getElementById("qStudioRefImage")?.value || "").trim();
          const images = refImg ? refImg.split(/\s*[,;]\s*/).filter(Boolean) : [];
          if (!["critic", "vectorize"].includes(drawAction) && !prompt) {
            return showBanner("请输入科研配图的描述或修改指令。", "error");
          }
          if (["edit", "style", "compose", "iterate", "critic", "vectorize"].includes(drawAction) && !images.length) {
            return showBanner(`当前操作 (${drawAction}) 需要填写参考图片 URL 或本地文件路径。`, "error");
          }
          await callTool(
            "ai4scholar_draw_and_cite",
            {
              mode: "draw",
              drawAction,
              prompt: prompt || undefined,
              model: document.getElementById("qStudioModel")?.value || "flash",
              aspectRatio: document.getElementById("qStudioAspect")?.value || "16:9",
              imageSize: document.getElementById("qStudioSize")?.value || "2K",
              stylePreset: (document.getElementById("qStudioStylePreset")?.value || "").trim() || undefined,
              lang: "zh",
              images: images.length ? images : undefined,
              saveDir
            },
            `正在调用 AI4Scholar Nano Draw (${drawAction}) 生成科研图表并保存至 ${saveDir}（约需 20-60 秒）...`,
            btnExecStudio
          );
        }
        switchTab("results");
      });

      // Mode 3: Author Search
      const btnExecAuthor = document.getElementById("btnExecAuthor");
      onAction(btnExecAuthor, "click", async () => {
        const provider = document.getElementById("qAuthorProvider").value;
        const query = document.getElementById("qAuthorName").value.trim() || undefined;
        const fromPaper = normalizeDirectId(document.getElementById("qAuthorFromPaper").value) || undefined;
        const authorId = document.getElementById("qAuthorId").value.trim() || undefined;
        const topic = (document.getElementById("qAuthorTopic")?.value || "").trim() || undefined;
        const sort = (document.getElementById("qAuthorSort")?.value || "").trim() || undefined;
        const yearFrom = readYearInput("qAuthorYearFrom");
        const limit = readLimitInput("qAuthorLimit");
        if (!query && !fromPaper && !authorId) {
          return showBanner("请填写学者姓名、代表作 DOI 或学者 ID", "error");
        }
        await callTool(
          "search_author",
          {
            provider,
            query,
            fromPaper,
            authorId,
            yearFrom,
            limit,
            ...(topic ? { topic } : {}),
            ...(sort ? { sort } : {})
          },
          `正在检索学者 ${query || authorId || fromPaper}${topic ? ` (方向: ${topic})` : ""} ...`,
          btnExecAuthor
        );
        switchTab("results");
      });
      bindEnterKey(document.getElementById("qAuthorName"), btnExecAuthor);
      bindEnterKey(document.getElementById("qAuthorTopic"), btnExecAuthor);
      bindEnterKey(document.getElementById("qAuthorFromPaper"), btnExecAuthor);
      bindEnterKey(document.getElementById("qAuthorId"), btnExecAuthor);

      // Mode 4: Europe PMC
      const btnExecEpmc = document.getElementById("btnExecEpmc");
      onAction(btnExecEpmc, "click", async () => {
        const raw = document.getElementById("qEpmcQuery").value.trim();
        if (!raw) return showBanner("请输入检索词或 PMCID / DOI / PMID", "error");
        const directId = normalizeDirectId(raw);
        const isDirectId = /^(?:PMC\d+|(?:pmid|pmcid):\S+|10\.\d{4,9}\/\S+)$/i.test(directId);
        await callTool(
          "search_epmc",
          {
            query: isDirectId ? undefined : raw,
            id: isDirectId ? directId : undefined,
            sort: document.getElementById("qEpmcSort").value,
            hasSuppl: document.getElementById("qEpmcSuppl").checked,
            openAccess: document.getElementById("qEpmcOa").checked,
            preprints: document.getElementById("qEpmcPreprints").checked,
            hasFulltext: document.getElementById("qEpmcFulltext").checked,
            fetchMode: "none",
            limit: readLimitInput("qEpmcLimit")
          },
          `正在检索 Europe PMC「${raw}」...`,
          btnExecEpmc
        );
        switchTab("results");
      });
      bindEnterKey(document.getElementById("qEpmcQuery"), btnExecEpmc);

      // Basket & Citations Actions
      document.querySelectorAll(".cite-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.citeFormat = btn.dataset.cite;
          document.querySelectorAll(".cite-tab").forEach(b => {
            b.classList.toggle("active", b === btn);
            b.setAttribute("aria-pressed", String(b === btn));
          });
          updateCitationPreview();
        });
      });

      onAction(document.getElementById("btnCopyCitation"), "click", async (e) => {
        const previewEl = document.getElementById("citationPreviewBox");
        const hasLoadedPanel = state.panelData !== null;
        const rawText = hasLoadedPanel
          ? state.panelData?.citationsPreview?.[state.citeFormat] || ""
          : previewEl?.textContent || "";
        if (!rawText.trim()) {
          return showBanner("收藏篮为空，请先在检索结果中点击「收藏」添加文献后再复制参考文献。", "warn");
        }
        const btn = e.currentTarget;
        await copyTextToClipboard(rawText, previewEl);
        if (btn) {
          const orig = btn.innerHTML;
          btn.innerHTML = "已复制！";
          setTimeout(() => {
            btn.innerHTML = orig;
          }, 1800);
        }
        showBanner(`已复制 ${state.citeFormat.toUpperCase()} 格式参考文献到剪贴板！`, "success");
      });

      onAction(document.getElementById("btnBatchSaveBasketToZotero"), "click", async (e) => {
        const basket = state.panelData?.basket || [];
        if (!basket.length) return showBanner("收藏篮为空，请先在检索结果中点击「收藏」添加文献", "warn");
        const colKey = getChosenZoteroCol();
        let savedCnt = 0;
        let existCnt = 0;
        for (let i = 0; i < basket.length; i++) {
          const p = basket[i];
          const res = await callTool(
            "manage_basket",
            { action: "save_to_zotero", paper: p, collectionKey: colKey },
            `正在批量存入本机 Zotero (${i + 1}/${basket.length})：《${(p.title || "").slice(0, 24)}...》`,
            e.currentTarget
          );
          if (res?.zoteroSaveResult?.alreadyExists) existCnt++;
          else if (res?.zoteroSaveResult?.itemKey) savedCnt++;
        }
        showBanner(`收藏篮批量存入 Zotero 完成：新建 ${savedCnt} 篇${existCnt ? `，已存在跳过 ${existCnt} 篇` : ""}。`, "success");
      });

      onAction(document.getElementById("btnSendBasketToChat"), "click", async () => {
        const basket = state.panelData?.basket || [];
        if (!basket.length) return showBanner("收藏篮为空", "error");
        const listStr = basket
          .map((p, i) => `${i + 1}. ${p.title} (${p.year || "n.d."}) [${p.paper_key}] - 进度:${p.handoff_stage_label || p.handoff_stage}`)
          .join("\n");
        await sendToChat(
          `我在三木文献检索中收藏了以下 ${basket.length} 篇文献，请帮我做横向对比并规划精读与实验核对优先级：\n${listStr}`,
          basket
        );
      });

      onAction(document.getElementById("btnClearBasket"), "click", async ({ currentTarget }) => {
        const count = state.panelData?.basket?.length || 0;
        if (!count) return showBanner("收藏篮已为空。", "info");
        if (!await confirmAction("清空收藏篮？", `将移出全部 ${count} 篇文献，包括当前筛选外的文献。Zotero 条目会保留。`, "清空收藏篮")) return;
        await callTool("manage_basket", { action: "clear" }, "正在清空收藏篮…", currentTarget);
        showBanner("已清空收藏篮。", "success");
      });

      // History Cleanup, Merge & Diff
      onAction(document.getElementById("btnDeleteSelectedRuns"), "click", async ({ currentTarget }) => {
        const ids = [...state.selectedRuns];
        if (!ids.length) return;
        const single = ids.length === 1;
        const title = single ? "删除这条检索历史？" : `删除已选的 ${ids.length} 条检索历史？`;
        const subject = single ? `批次 ${ids[0]}` : "所选批次";
        if (!await confirmAction(title, `${subject} 及其目录内的文件会被永久删除。`, "删除")) return;
        await callTool("manage_runs", {
          operation: "delete", ...(single ? { runId: ids[0] } : { runIds: ids })
        }, "正在删除已选记录…", currentTarget);
        showBanner(`已删除 ${ids.length} 条历史记录`, "success");
      });

      onAction(document.getElementById("btnClearAllRuns"), "click", async ({ currentTarget }) => {
        if (!state.panelData?.recentRuns?.length) return showBanner("当前没有历史记录可清理", "info");
        if (!await confirmAction("清空全部检索历史？", "所有批次及其目录内的文件都会被永久删除，包括列表未显示的批次。收藏篮会保留。", "清空历史")) return;
        await callTool(
          "manage_runs",
          { operation: "clear_all" },
          "正在清空全部历史检索记录...",
          currentTarget
        );
        showBanner("已清空全部历史检索记录（收藏篮文献不受影响）", "success");
      });

      onAction(document.getElementById("btnMergeSelectedRuns"), "click", async (e) => {
        const ids = [...state.selectedRuns];
        if (ids.length < 1) return showBanner("请先在下方历史列表左侧打勾选择要合并的记录", "error");
        await callTool("manage_runs", { operation: "merge", runIds: ids }, "正在合并去重勾选的历史记录...", e.currentTarget);
        switchTab("results");
      });

      onAction(document.getElementById("btnDiffSelectedRuns"), "click", async (e) => {
        const ids = [...state.selectedRuns];
        if (ids.length !== 2) return showBanner("请恰好勾选 2 条历史记录进行对比", "error");
        const runMap = new Map((state.panelData?.recentRuns || []).map((r) => [r.runId, r]));
        const sortedIds = ids.sort((a, b) => runTime(runMap.get(a)) - runTime(runMap.get(b)));
        await callTool(
          "manage_runs",
          { operation: "diff", beforeRunId: sortedIds[0], afterRunId: sortedIds[1] },
          `正在对比两条检索记录（旧: ${sortedIds[0]} ➔ 新: ${sortedIds[1]}）...`,
          e.currentTarget
        );
        switchTab("results");
      });
