      // =========================================================================
      // 4. Rendering Functions
      // =========================================================================
      function updateExtChannelHint() {
        const val = document.getElementById("qExtChannel").value;
        const cs = state.panelData?.configStatus || {};
        const hintBox = document.getElementById("serperKeyHint");
        const hintText = document.getElementById("serperKeyHintText");
        const queryInput = document.getElementById("qExtQuery");
        const patentRow = document.getElementById("extPatentExtraRow");
        const svRow = document.getElementById("extSciverseExtraRow");
        if (patentRow) {
          patentRow.style.display = val === "ai4s:patents" ? "flex" : "none";
        }
        if (svRow) {
          const isSv = val.startsWith("sciverse:");
          svRow.style.display = isSv ? "flex" : "none";
          if (isSv) {
            const svMode = val.slice("sciverse:".length);
            document.getElementById("sciverseSemModeField").style.display = svMode === "semantic-search" ? "" : "none";
            document.getElementById("sciverseFreshnessField").style.display = svMode === "meta-search" ? "" : "none";
            document.getElementById("sciverseImpactField").style.display = svMode === "meta-search" ? "" : "none";
            document.getElementById("sciverseGoalField").style.display = svMode === "schema-materials" ? "" : "none";
          }
        }

        const provider = extendedProvider(val);
        if (!provider) {
          hintBox.classList.add("hidden");
          return;
        }
        const link = document.getElementById("btnGetExtKeyLink");
        link.dataset.url = provider.url;
        link.textContent = `获取 ${provider.label} Key ↗`;
        hintText.textContent = `${provider.label} 尚未配置密钥`;
        hintBox.classList.toggle("hidden", Boolean(cs[provider.key]?.configured));
        queryInput.placeholder = ({
          "sciverse:semantic-search": "输入中文或英文研究问题",
          "sciverse:meta-search": "关键词或布尔表达式（AND、OR、NOT）",
          "sciverse:schema-materials": "论文标题、DOI 或 schema_id",
          "sciverse:schema-evidence": "实验结论、指标或模型",
          "sciverse:schema-search": "研究主题或方法",
          "ai4s:s2-snippets": "正文概念或实验细节",
          "exa:auto": "用自然语言描述研究问题"
        })[val] || (val.endsWith(":patents") ? "专利名称或技术关键词" : "例如 single atom catalyst");
      }

      function extendedProvider(value) {
        return API_FIELDS.find(item => item.channel && value.startsWith(item.channel + ":"));
      }

      function configEditor(item) {
        const id = "cfg" + item.id;
        const credential = item.credential || "API Key";
        const label = item.isEmail ? "邮箱地址" : item.label + " " + credential;
        return `<details class="config-item" name="settings">
          <summary>
            <span class="config-label">${item.label}<small>${item.description}</small></span>
            <span id="badge${item.id}" class="config-state"></span>
            <svg class="ui-icon" aria-hidden="true"><use href="#ui-chevron-down"/></svg>
          </summary>
          <div class="config-editor">
            <div class="field">
              <label for="${id}">${label}</label>
              <div class="config-input-row">
                <input id="${id}" type="${item.isEmail ? "text" : "password"}" class="${item.isEmail ? "" : "api-secret-input"}"
                  placeholder="${item.isEmail ? "researcher@example.org" : "粘贴或输入密钥"}" autocomplete="off" spellcheck="false" />
                ${item.isEmail ? "" : `<button type="button" class="btn config-link api-vis-btn" data-target="${id}"
                  aria-controls="${id}" aria-pressed="false" title="仅预览在本页输入的密钥">预览</button>`}
              </div>
            </div>
            <div class="config-tools">
              <button type="button" class="btn config-link api-test-btn" data-channel="${item.key}">测试连接</button>
              <button type="button" class="btn config-link api-get-link-btn" data-target-input="${id}" data-url="${item.url}"
                title="${item.url}">${item.isEmail ? "查看邮箱用途" : "获取 " + credential} ↗</button>
              ${item.channel === "ai4s" ? `<button type="button" class="btn config-link" id="btnCheckAi4sCredits">查询剩余积分</button>` : ""}
              ${item.isEmail ? "" : `<button type="button" class="btn config-link api-clear-one-btn" data-field="${item.field}" data-target="${id}" data-label="${esc(item.label)}">清除密钥</button>`}
            </div>
          </div>
        </details>`;
      }

      // Build once. Refreshing host status must preserve focus and unsaved edits.
      document.getElementById("apiFields").innerHTML = CONFIG_GROUPS.map(group => `
        <section class="config-group">
          <h2>${group.title}</h2>
          <div class="config-list">${group.items.map(configEditor).join("")}</div>
        </section>`).join("");
      const configPanel = document.getElementById("configPanel");
      const saveConfigButton = document.getElementById("btnSaveConfig");
      const PALETTE_LABELS = { "warm-paper": "暖纸", graphite: "石墨", slate: "月白", pine: "松烟" };
      function paletteCacheKey(settings) {
        return settings?.workspaceRoot ? "sanmu_ui_palette:" + settings.workspaceRoot : "sanmu_ui_palette";
      }
      function applyUiPalette(choice, persist = true) {
        const key = Object.hasOwn(PALETTE_LABELS, choice) ? choice : "warm-paper";
        if (key === "warm-paper") delete document.documentElement.dataset.palette;
        else document.documentElement.dataset.palette = key;
        const label = document.getElementById("paletteStateLabel");
        if (label) {
          label.dataset.source = PALETTE_LABELS[key];
          label.textContent = PALETTE_LABELS[key];
        }
        document.querySelectorAll(".palette-chip").forEach((btn) => {
          btn.setAttribute("aria-pressed", String(btn.dataset.paletteChoice === key));
        });
        if (persist) {
          try { window.localStorage?.setItem(paletteCacheKey(state.panelData?.settings), key); } catch {}
        }
        drawLandscape();
      }
      document.querySelectorAll(".palette-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          applyUiPalette(btn.dataset.paletteChoice, true);
          saveAppearance({ uiPalette: btn.dataset.paletteChoice });
        });
      });
      try {
        const savedPalette = window.localStorage?.getItem("sanmu_ui_palette");
        if (savedPalette && Object.hasOwn(PALETTE_LABELS, savedPalette)) applyUiPalette(savedPalette, false);
      } catch {}
      const configFields = [
        ...API_FIELDS.map(item => ({ id: "cfg" + item.id, field: item.field, secret: item.isEmail ? null : item })),
        { id: "cfgZoteroUrl", field: "zoteroUrl", secret: null },
        { id: "globalSaveDirInput", field: "exportSubdir", secret: null },
        { id: "cfgDoc2mdSubdirInput", field: "doc2mdSubdir", secret: null }
      ].map(({ id, field, secret }) => {
        const input = document.getElementById(id);
        return { input, field, secret, saved: input.value, row: input.closest(".config-item") };
      });

      function syncConfigEdits() {
        const changed = new Set(configFields.filter(f => f.input.value !== f.saved).map(f => f.row));
        configPanel.querySelectorAll(".config-item").forEach(row => {
          const status = row.querySelector(".config-state");
          status.classList.toggle("changed", changed.has(row));
          status.textContent = changed.has(row) ? "待保存" : status.dataset.source || "";
        });
        saveConfigButton.classList.toggle("hidden", !changed.size);
        return changed.size;
      }

      configPanel.addEventListener("input", syncConfigEdits);
      configPanel.addEventListener("keydown", event => {
        if (event.isComposing || event.key !== "Enter" || event.target.tagName !== "INPUT") return;
        event.preventDefault();
        if (syncConfigEdits()) saveConfigButton.click();
      });
      configPanel.querySelectorAll(".config-item").forEach(row => {
        row.addEventListener("toggle", () => {
          if (row.open) {
            row.scrollIntoView?.({ block: "nearest" });
          } else {
            const input = row.querySelector(".api-secret-input");
            if (input) setApiInputVisibility(input, row.querySelector(".api-vis-btn"), false);
          }
        });
      });

      const cleanPastedSecretValue = cleanSecretInput;

      function setApiInputVisibility(inputEl, btnEl, showPlain) {
        if (!inputEl) return false;
        const nextType = showPlain ? "text" : "password";
        inputEl.type = nextType;
        inputEl.setAttribute("type", nextType);
        if (btnEl) {
          btnEl.classList.toggle("active", Boolean(showPlain));
          btnEl.textContent = showPlain ? "隐藏" : "预览";
          btnEl.setAttribute("aria-pressed", String(showPlain));
        }
        return Boolean(showPlain);
      }

      function toggleApiInputVisibility(targetId) {
        const inputEl = document.getElementById(targetId);
        if (!inputEl) return false;
        const btnEl = document.querySelector(`.api-vis-btn[data-target="${targetId}"]`);
        const curType = inputEl.getAttribute("type") || inputEl.type || "password";
        const showPlain = curType === "password";
        setApiInputVisibility(inputEl, btnEl, showPlain);
        return showPlain;
      }

      function resetAllApiInputsToMasked() {
        document.querySelectorAll(".api-secret-input").forEach((inputEl) => {
          const btnEl = document.querySelector(`.api-vis-btn[data-target="${inputEl.id}"]`);
          setApiInputVisibility(inputEl, btnEl, false);
        });
      }

      document.getElementById("qExtChannel").addEventListener("change", updateExtChannelHint);
      onAction(document.getElementById("btnGetExtKeyLink"), "click", async (e) => {
        const url = e.currentTarget?.dataset?.url;
        if (url) await openExternalUrl(url);
      });
      const mineru = API_FIELDS.find(item => item.channel === "mineru");
      onAction(document.getElementById("btnGetMineruTokenLink"), "click", () => openExternalUrl(mineru.url));

      let configReturn;
      const settingsButton = document.getElementById("btnToggleConfig");
      function setConfigOpen(open, focusId, trigger = settingsButton) {
        if (open) configReturn = { trigger, top: window.scrollY };
        const pendingBeforeClose = !open ? syncConfigEdits() : 0;
        configPanel.classList.toggle("hidden", !open);
        settingsButton.setAttribute("aria-expanded", String(open));
        if (open) {
          const target = document.getElementById(focusId || "btnCloseConfig");
          const row = target?.closest(".config-item");
          if (row) row.open = true;
          else window.scrollTo({ top: 0 });
          target?.focus({ preventScroll: true });
          row?.closest(".config-group")?.scrollIntoView?.({ block: "start" });
          row?.scrollIntoView?.({ block: "nearest" });
        } else {
          resetAllApiInputsToMasked();
          (configReturn?.trigger || settingsButton).focus({ preventScroll: true });
          window.scrollTo({ top: configReturn?.top || 0 });
          configReturn = null;
          if (pendingBeforeClose > 0) {
            showBanner(`有 ${pendingBeforeClose} 项设置更改尚未保存（草稿已保留，可重新打开设置保存）。`, "warn");
          }
        }
      }
      settingsButton.addEventListener("click", () => setConfigOpen(settingsButton.getAttribute("aria-expanded") !== "true"));
      document.getElementById("btnJumpConfigFromSerper").addEventListener("click", () => {
        const provider = extendedProvider(document.getElementById("qExtChannel").value);
        if (provider) setConfigOpen(true, "cfg" + provider.id, document.getElementById("btnJumpConfigFromSerper"));
      });

      function renderSettings(data) {
        const cs = data?.configStatus || {};
        const zOnline = Boolean(cs.zotero_local?.online);
        const configuredCount = API_FIELDS.filter(it => cs[it.key]?.configured).length;
        document.getElementById("pythonStatus").classList.toggle("hidden", cs.python_runtime?.configured !== false);
        document.getElementById("apiStatus").textContent = `已配置 ${configuredCount} / ${API_FIELDS.length} 项`;
        document.getElementById("zoteroStatus").dataset.source = zOnline ? "已连接" : "未连接";
        for (const item of API_FIELDS) {
          const status = cs[item.key] || {};
          const source = String(status.source).startsWith("ai4scholar ") ? "AI4Scholar" : CONFIG_SOURCES[status.source];
          document.getElementById("badge" + item.id).dataset.source = status.configured ? source || "已配置" : "未设置";
          if (!item.isEmail) {
            document.getElementById("cfg" + item.id).placeholder = status.configured
              ? `${status.masked || "••••••••"}，输入新值替换` : "粘贴或输入密钥";
          }
        }
        for (const field of configFields) {
          if (field.secret) continue;
          const value = data.settings?.[field.field];
          if (typeof value === "string" && field.input.value === field.saved) {
            field.saved = field.input.value = value;
          }
        }
        syncConfigEdits();

        const defSrcs = Array.isArray(data?.settings?.defaultSources) ? data.settings.defaultSources : null;
        const defLimit = Number(data?.settings?.defaultLimit) || 10;
        if (defSrcs) {
          document.querySelectorAll(".cfg-default-src").forEach((chk) => {
            chk.checked = defSrcs.includes(chk.value);
          });
        }
        const cfgDefLim = document.getElementById("cfgDefaultLimit");
        if (cfgDefLim && document.activeElement !== cfgDefLim) cfgDefLim.value = String(defLimit);
        const defState = document.getElementById("defaultSearchStateLabel");
        if (defState) {
          const cnt = defSrcs ? defSrcs.length : 3;
          defState.dataset.source = `${cnt} 源 · 每源 ${defLimit} 篇`;
          defState.textContent = defState.dataset.source;
        }

        const zColSelect = document.getElementById("globalZoteroColSelect");
        const globalUndoBtn = document.getElementById("btnGlobalUndoZotero");
        const cols = zOnline ? data?.settings?.zoteroCollections || [] : [];
        const prevVal = zColSelect.value;
        zColSelect.innerHTML = `<option value="">我的文库（根目录）</option>` +
          cols.map(c => `<option value="${esc(c.key)}">${esc(c.fullName || c.name)}</option>`).join("");
        if (cols.some(c => c.key === prevVal)) zColSelect.value = prevVal;
        zColSelect.disabled = !zOnline;
        if (globalUndoBtn) {
          if (zOnline && data?.lastZoteroImport?.itemKey) {
            globalUndoBtn.title = `撤销最近一次导入 Zotero 的文献：《${data.lastZoteroImport.title || data.lastZoteroImport.itemKey}》`;
            globalUndoBtn.classList.remove("hidden");
          } else {
            globalUndoBtn.classList.add("hidden");
          }
        }

        updateExtChannelHint();
      }

      function renderDoctorChecklistHtml(rows, rawData, showSetupBtn = false) {
        const listHtml = rows.map(([label, ok, detail]) => `
          <div class="doctor-row">
            <span><strong>${esc(label)}</strong> · ${esc(detail)}</span>
            <span class="${ok ? "doctor-ok" : "doctor-warn"}">${ok ? "正常" : "待处理"}</span>
          </div>`).join("");
        return `
          <div class="doctor-summary-list">${listHtml}</div>
          ${showSetupBtn ? `<div class="task-items"><button type="button" class="btn sm primary exec-btn" id="btnSetupDocRuntime">一键准备文档解析环境</button></div>` : ""}
          <details>
            <summary>查看完整自检 JSON</summary>
            <pre class="pre-viewer">${esc(JSON.stringify(rawData, null, 2))}</pre>
          </details>`;
      }
