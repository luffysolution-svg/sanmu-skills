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

      document.querySelectorAll(".api-test-btn").forEach((btn) => {
        onAction(btn, "click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const ch = btn.dataset.channel;
          if (!ch) return;
          const res = await callTool("doctor_status", { testChannel: ch }, "正在测试接口连通性...", btn);
          const ct = res?.channelTest;
          if (ct) {
            showBanner(`${ct.detail} (${ct.latencyMs}ms)`, ct.ok ? "success" : "error");
          }
        });
      });

      document.querySelectorAll(".api-clear-one-btn").forEach((btn) => {
        onAction(btn, "click", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const field = btn.dataset.field;
          const targetId = btn.dataset.target;
          const label = btn.dataset.label || field;
          if (!field || !await confirmAction(`清除 ${label} 密钥？`, `将移除面板中保存的 ${label} 密钥，环境变量与宿主配置不受影响。`, "清除密钥")) return;
          await callTool("save_config", { clearKeys: [field] }, `正在清除 ${label} 密钥...`, btn);
          const entry = configFields.find((f) => f.field === field);
          if (entry) {
            entry.saved = "";
            entry.input.value = "";
          }
          if (targetId) {
            setApiInputVisibility(document.getElementById(targetId), document.querySelector(`.api-vis-btn[data-target="${targetId}"]`), false);
          }
          syncConfigEdits();
          showBanner(`已清除 ${label} 面板密钥`, "success");
        });
      });

      onAction(document.getElementById("btnTestZoteroConn"), "click", async (e) => {
        const res = await callTool("doctor_status", { testChannel: "zotero" }, "正在检测本机 Zotero 服务...", e.currentTarget);
        const ct = res?.channelTest;
        if (ct) showBanner(`${ct.detail} (${ct.latencyMs}ms)`, ct.ok ? "success" : "warn");
      });

      onAction(document.getElementById("btnPickGlobalSaveDir"), "click", async (e) => {
        const res = await callTool("pick_system_path", { mode: "folder", title: "选择 PDF 与补充材料默认保存目录", initialDir: getChosenSaveDir() }, "正在打开文件夹选择窗口...", e.currentTarget);
        if (res && !res.canceled && res.path) {
          const inp = document.getElementById("globalSaveDirInput");
          if (inp) { inp.value = res.path; syncConfigEdits(); }
        }
      });

      onAction(document.getElementById("btnPickDoc2mdSubdir"), "click", async (e) => {
        const res = await callTool("pick_system_path", { mode: "folder", title: "选择解析文档默认存放目录", initialDir: getChosenDoc2mdSaveDir() }, "正在打开文件夹选择窗口...", e.currentTarget);
        if (res && !res.canceled && res.path) {
          const inp = document.getElementById("cfgDoc2mdSubdirInput");
          if (inp) { inp.value = res.path; syncConfigEdits(); }
        }
      });

      onAction(document.getElementById("btnSaveDefaultSearchPrefs"), "click", async (e) => {
        const defaultSources = [...document.querySelectorAll(".cfg-default-src:checked")].map((c) => c.value);
        if (!defaultSources.length) return showBanner("请至少保留一个默认检索源。", "error");
        const defaultLimit = readIntegerInput("cfgDefaultLimit", "每源默认条数", 10, 1, 20);
        await callTool("save_config", { defaultSources, defaultLimit }, "正在保存默认检索偏好...", e.currentTarget);
        document.querySelectorAll(".src-chk").forEach((chk) => { chk.checked = defaultSources.includes(chk.value); });
        const qLim = document.getElementById("qSearchLimit");
        if (qLim) qLim.value = String(defaultLimit);
        showBanner("已保存默认检索偏好并同步到检索栏。", "success");
      });

      onAction(document.getElementById("btnExportBackup"), "click", async (e) => {
        const res = await callTool("manage_basket", { action: "export_backup", saveDir: getChosenSaveDir() }, "正在导出脱敏数据备份...", e.currentTarget);
        const bk = res?.backupResult;
        if (bk?.exportedPath) {
          showBanner(`已导出脱敏备份（收藏 ${bk.basketCount} 篇，阅读记录 ${bk.evidenceCount} 条，不含 API 密钥）`, "success", bk.exportedPath, "打开文件位置");
        }
      });

      onAction(document.getElementById("btnImportBackup"), "click", async (e) => {
        const pick = await callTool("pick_system_path", { mode: "file", filter: "json", title: "选择要恢复的脱敏备份 JSON 文件" }, "正在打开文件选择窗口...", e.currentTarget);
        if (!pick || pick.canceled || !pick.path) return;
        const res = await callTool("manage_basket", { action: "import_backup", backupPath: pick.path }, "正在合并恢复备份数据...", e.currentTarget);
        const rr = res?.restoreResult;
        if (rr) {
          showBanner(`备份恢复完成：新增收藏 ${rr.basketAdded} 篇，合并阅读记录 ${rr.evidenceMerged} 条。`, "success");
        }
      });

      const renderStorageSummary = (st) => {
        if (!st) return;
        const mb = (st.totalBytes / (1024 * 1024)).toFixed(2);
        const runsMb = (st.runsBytes / (1024 * 1024)).toFixed(2);
        const jobsMb = (st.doc2mdJobsBytes / (1024 * 1024)).toFixed(2);
        const el = document.getElementById("storageInfoSummary");
        if (el) el.textContent = `检索批次 ${st.runsCount} 条（${runsMb} MB） · 解析记录 ${st.doc2mdJobsCount} 条（${jobsMb} MB） · 总计约 ${mb} MB`;
        const lbl = document.getElementById("storageStateLabel");
        if (lbl) { lbl.dataset.source = `${mb} MB`; lbl.textContent = `${mb} MB`; }
      };

      onAction(document.getElementById("btnCheckStorage"), "click", async (e) => {
        const res = await callTool("manage_runs", { operation: "storage_info" }, "正在统计本地缓存占用...", e.currentTarget);
        renderStorageSummary(res?.storage);
      });

      onAction(document.getElementById("btnPruneRuns"), "click", async (e) => {
        if (!await confirmAction("清理较早的检索历史？", "将仅保留最近 35 条检索历史并删除更早的缓存目录，收藏篮与本地导出的 PDF/Markdown 文件完全不受影响。", "开始清理")) return;
        const res = await callTool("manage_runs", { operation: "prune", keepCount: 35 }, "正在清理旧历史缓存...", e.currentTarget);
        const pr = res?.pruneResult;
        if (pr) {
          renderStorageSummary(pr.storage);
          showBanner(`已清理 ${pr.deletedCount} 条旧历史，释放约 ${(pr.freedBytes / (1024 * 1024)).toFixed(2)} MB。`, "success");
        }
      });

      onAction(document.getElementById("btnPickStudioRefImage"), "click", async (e) => {
        const res = await callTool("pick_system_path", { mode: "file", filter: "image", title: "选择参考图片 (PNG / JPG / WEBP / SVG)" }, "正在打开图片选择窗口...", e.currentTarget);
        if (res && !res.canceled && res.path) {
          const inp = document.getElementById("qStudioRefImage");
          if (inp) inp.value = inp.value.trim() ? `${inp.value.trim()}, ${res.path}` : res.path;
        }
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

      const renderConfigDoctor = (data) => {
        const report = document.getElementById("configDoctorReport");
        if (!report || !data) return;
        const ch = data.channels || {};
        const configuredApis = API_FIELDS.filter((it) => ch[it.key]?.configured).length;
        const st = data.storage;
        const rows = [
          ["Python 运行环境", Boolean(data.doctor?.python_supported), data.doctor?.python_version || "未检测到 Python 3.10+"],
          ["KaTeX 公式校验", Boolean(ch.katex_validator?.configured), ch.katex_validator?.configured ? "已就绪" : "未安装（可一键准备）"],
          ["Zotero 本地服务", Boolean(data.zoteroOnline), data.zoteroOnline ? "在线" : "未检测到桌面端"],
          ["网络代理", true, ch.network_proxy?.configured ? ch.network_proxy.source : "直连（未配置系统代理）"],
          ["API 密钥通道", configuredApis > 0, `已配置 ${configuredApis} / ${API_FIELDS.length} 项`],
          ...(st ? [["本地缓存占用", true, `${st.runsCount} 条检索 · ${st.doc2mdJobsCount} 条解析 · ${(st.totalBytes / (1024 * 1024)).toFixed(2)} MB`]] : [])
        ];
        const needsSetup = !ch.katex_validator?.configured || !data.doctor?.python_supported;
        report.innerHTML = renderDoctorChecklistHtml(rows, data, needsSetup);
        onAction(report.querySelector("#btnSetupDocRuntime"), "click", async (ev) => {
          const setupRes = await callTool("doctor_status", { runSetup: true }, "正在自动准备本地文档解析运行环境...", ev.currentTarget);
          if (setupRes?.doctorReport) {
            renderConfigDoctor(setupRes.doctorReport);
            const sr = setupRes.doctorReport.setupResult;
            showBanner(sr?.detail || "环境准备完成", sr?.ok ? "success" : "warn");
          }
        });
      };

      onAction(document.getElementById("btnRunDoctorInCfg"), "click", async ({ currentTarget }) => {
        const report = document.getElementById("configDoctorReport");
        report.textContent = "";
        const result = await callTool("doctor_status", {}, "正在检查运行环境…", currentTarget);
        const data = result?.doctorReport;
        if (!data) return;
        renderConfigDoctor(data);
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
        const srcList = (sources.length ? sources : ["openalex", "semantic-scholar", "crossref"]).join(", ");
        const years = [yearFrom && `起始年份 ${yearFrom}`, yearTo && `截止年份 ${yearTo}`].filter(Boolean).join("、");
        const prompt = `请将中文检索主题「${raw}」转写为精准的英文学术检索式（保留化学式与核心术语），并调用 \`search_papers\` 执行检索（数据源：${srcList}${years ? `；${years}` : ""}；每源 ${limit} 篇）。`;
        await sendToChat(prompt);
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
        const isExaOrSerper = channel.startsWith("exa:") || channel.startsWith("serper:");
        const limit = readIntegerInput("qExtLimit", "返回条数", 10, 1, isExaOrSerper ? 20 : 50);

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
        const { papers: targets, tag } = getEffectiveBasketScope();
        if (!targets.length) return showBanner("当前范围内暂无收藏文献", "warn");
        const colKey = getChosenZoteroCol();
        const res = await callTool(
          "manage_basket",
          { action: "batch_save_to_zotero", ...(tag ? { tag } : {}), collectionKey: colKey },
          `正在批量存入 ${targets.length} 篇文献到本机 Zotero...`,
          e.currentTarget
        );
        const bz = res?.batchZoteroResult;
        if (bz) {
          showBanner(
            `收藏篮批量存入 Zotero 完成：新增 ${bz.savedCount} 篇${bz.existingCount ? `，已存在跳过 ${bz.existingCount} 篇` : ""}${bz.failedCount ? `，失败 ${bz.failedCount} 篇` : ""}。`,
            bz.failedCount ? "warn" : "success"
          );
        }
      });

      onAction(document.getElementById("btnSendBasketToChat"), "click", async () => {
        const { papers: targets } = getEffectiveBasketScope();
        if (!targets.length) return showBanner("当前范围内暂无收藏文献", "error");
        await sendToChat(buildBasketComparisonDraft(targets));
      });

      for (const [btnId, format] of [
        ["btnExportBasketBib", "bibtex"],
        ["btnExportBasketRis", "ris"],
        ["btnExportBasketCsv", "csv"],
        ["btnExportBasketMd", "markdown"]
      ]) {
        onAction(document.getElementById(btnId), "click", async (e) => {
          const { papers: targets, tag } = getEffectiveBasketScope();
          if (!targets.length) return showBanner("当前范围内暂无可导出的收藏文献", "warn");
          const res = await callTool(
            "manage_basket",
            { action: "export_files", format, ...(tag ? { tag } : {}), saveDir: getChosenSaveDir() },
            `正在导出 ${targets.length} 篇文献为 ${format.toUpperCase()}...`,
            e.currentTarget
          );
          if (res?.exportResult?.exportedPath) {
            showBanner(`已导出 ${res.exportResult.count} 篇文献至：${res.exportResult.exportedPath}`, "success", res.exportResult.exportedPath, "打开文件位置");
          }
        });
      }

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
