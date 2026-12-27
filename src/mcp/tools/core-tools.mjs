import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { ensureSaveDir, savePanelConfig } from "../config.mjs";
import { inspectRunsStorage, pruneOldRuns, testSingleChannelConnectivity } from "../export-utils.mjs";
import { searchHistory } from "../history-index.mjs";
import { completeRun, getFullPanelState } from "../panel-state.mjs";
import { makeRunId, pythonFailure, runPython, runSearchBundle } from "../python-runner.mjs";
import { summarizeRunForModel } from "../runs.mjs";
import { PAPER_SEARCH_PY, RUNS_DIR, ensureBrowserPanel, prepareDocumentRuntime, resolveEnvPath, workspaceRoot } from "../runtime-context.mjs";
import { loadState, pruneRunLineage, recordMainRunNavigation, updateStateTransaction } from "../state.mjs";
import { assertReadablePath, copyTextToSystemClipboard, isAbsolutePath, isWithin, openFileInSystem, readJsonSafe, readSafeImageDataUri, resolveInlineMarkdownImages, resolveRunDir, resolveWorkspacePath, revealFileInSystem } from "../storage.mjs";
import { invalidateZoteroProbeCache, probeLocalZotero } from "../zotero.mjs";
import { CHANNEL_BY_FIELD } from "../../shared/contracts.mjs";

const CORE_TOOLS = [
  {
    name: "open_panel",
    description:
      "打开「三木文献检索 (Sanmu Paper Search)」工作台，查看检索、关系图谱、收藏篮、API 配置和文档解析。支持原生侧栏；终端宿主返回本机浏览器工作台链接。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        runId: {
          type: "string",
          description: "可选。指定要在面板中打开展示的历史运行批次 ID。"
        }
      }
    },
    execute: async (input) => {
      const panelState = await getFullPanelState(input?.runId);
      const nativeHarness = process.env.SANMU_HOST === "dsh";
      const portableHost = resolveEnvPath(process.env.SANMU_HOST) && !["zcode", "dsh"].includes(process.env.SANMU_HOST);
      const panel = portableHost && process.env.SANMU_PANEL_WORKER !== "1" ? await ensureBrowserPanel() : null;
      return {
        text: panel
          ? `三木科研工作台已就绪，请在本机浏览器打开：${panel.url}\n${panelState.activeRun ? summarizeRunForModel(panelState.activeRun) : "可使用完整检索、关系图谱、收藏篮、API 配置和文档解析功能。"}`
          : panelState.activeRun
            ? summarizeRunForModel(panelState.activeRun)
            : nativeHarness ? "三木文献检索已就绪。点击当前对话标题栏的「三木文献检索」，或从右侧栏的添加页打开工作台。"
              : "三木文献检索工作台已就绪。可选择文献源、配置 API 或直接发起检索。",
        structured: { ...panelState, ...(nativeHarness ? { nativePanel: { kind: "sanmu-paper-search", title: "三木文献检索" } } : {}), ...(panel ? { panelUrl: panel.url } : {}) }
      };
    }
  },
  {
    name: "doctor_status",
    description:
      "运行三木文献检索环境与 API 凭证自检（doctor），支持检查全部通道、按 testChannel 实测单个 API 连通性，或通过 runSetup 自动准备本地文档解析运行环境，不泄露密钥值。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        testChannel: {
          type: "string",
          description: "可选。实测单个 API 通道连通性（如 openalex_api_key / sciverse_api_key / ai4scholar_api_key / easyscholar_secret_key / exa_api_key / serper_api_key / mineru_api_token / polite_email / semantic_scholar_api_key / zotero）"
        },
        runSetup: {
          type: "boolean",
          description: "可选。设为 true 时尝试自动准备本地文档解析 Python/KaTeX 运行环境并返回更新后的自检状态"
        }
      }
    },
    execute: async (input = {}) => {
      if (input?.testChannel) {
        const testResult = await testSingleChannelConnectivity(input.testChannel);
        return {
          text: `${testResult.channel} 连通测试${testResult.ok ? "通过" : "失败"}（${testResult.latencyMs}ms）：${testResult.detail}`,
          structured: { channelTest: testResult }
        };
      }
      let setupResult = null;
      if (input?.runSetup) {
        try {
          await prepareDocumentRuntime();
          setupResult = { ok: true, detail: "本地文档解析运行环境已就绪。" };
        } catch (err) {
          setupResult = { ok: false, detail: err?.message || String(err) };
        }
      }
      const pyRes = await runPython(PAPER_SEARCH_PY, ["doctor"]);
      if (pyRes.exitCode !== 0 || pyRes.parsed?.status === "failed") throw new Error(pythonFailure(pyRes, "Python 环境自检失败"));
      const zoteroProbe = await probeLocalZotero([]);
      const panelState = await getFullPanelState();
      const storage = inspectRunsStorage();
      const summary = {
        doctor: pyRes.parsed,
        channels: panelState.configStatus,
        zoteroOnline: zoteroProbe.zoteroOnline,
        settings: panelState.settings,
        storage,
        ...(setupResult ? { setupResult } : {})
      };
      return {
        text: `环境自检完成：Python 支持=${Boolean(pyRes.parsed?.python_supported)}，Zotero 本地在线=${zoteroProbe.zoteroOnline}。\n凭证通道状态：${JSON.stringify(panelState.configStatus, null, 2)}`,
        structured: { ...panelState, doctorReport: summary }
      };
    }
  },
  {
    name: "copy_clipboard",
    description: "将文本写入本机系统剪贴板（供面板 UI 在沙箱受限环境下直接复制参考文献、DOI 或文件内容）。",
    visibility: ["app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        text: { type: "string", description: "要复制到系统剪贴板的文本内容" }
      },
      required: ["text"]
    },
    execute: async (input) => {
      const ok = copyTextToSystemClipboard(input?.text || "");
      if (!ok) {
        throw new Error("系统剪贴板写入失败，请手动选中文本按 Ctrl+C 复制。");
      }
      return {
        text: "已复制到系统剪贴板。",
        structured: { copied: true }
      };
    }
  },
  {
    name: "save_config",
    description:
      "按工作区保存外观偏好，或在插件私有数据区保存或更新 API 凭证（OpenAlex、Semantic Scholar、Exa、Serper、Polite Pool 邮箱）及默认保存/导出路径配置，保存后无需重启立即生效。",
    visibility: ["app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        ...Object.fromEntries(Array.from(CHANNEL_BY_FIELD.keys(), field => [field, { type: "string" }])),
        uiPalette: { type: "string", enum: ["warm-paper", "graphite", "slate", "pine"] },
        uiLanguage: { type: "string", enum: ["zh", "en"] },
        zoteroUrl: { type: "string" },
        exportSubdir: { type: "string" },
        doc2mdSubdir: { type: "string" },
        defaultSources: { type: "array", items: { type: "string" } },
        defaultLimit: { type: "integer", minimum: 1, maximum: 20 },
        clearKeys: { type: "array", items: { type: "string" } }
      }
    },
    execute: async (input) => {
      savePanelConfig(input || {});
      if (Object.keys(input).length && Object.keys(input).every(key => ["uiPalette", "uiLanguage"].includes(key))) {
        return { text: "外观偏好已保存。", structured: { appearance: input } };
      }
      invalidateZoteroProbeCache();
      const panelState = await getFullPanelState();
      return {
        text: "配置已更新并立即生效。",
        structured: panelState
      };
    }
  },
  {
    name: "manage_runs",
    description:
      "管理与操作历史检索批次：支持按标题、DOI、作者、标签或批注跨全部本地批次查找（search），切换查看指定批次（load）、删除指定历史记录（delete）、一键清空全部历史记录（clear_all）、多批次合并去重（merge）、前后批次增量对比（diff）、查看存储占用（storage_info）和清理旧批次（prune）。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["search", "load", "delete", "clear_all", "merge", "diff", "storage_info", "prune"],
          default: "load"
        },
        query: { type: "string", description: "search 时必填，空格分隔多个关键词" },
        offset: { type: "integer", minimum: 0 },
        runId: { type: "string", description: "当 operation=load / delete 时的批次 ID" },
        runIds: {
          type: "array",
          items: { type: "string" },
          description: "当 operation=merge 或批量 delete 时传入多个批次 ID"
        },
        beforeRunId: { type: "string", description: "当 operation=diff 时的旧批次 ID" },
        afterRunId: { type: "string", description: "当 operation=diff 时的新批次 ID" },
        zoteroJsonPath: { type: "string", description: "可选。merge 时附带的本地 Zotero 导出 JSON 路径" },
        keepCount: {
          type: "integer",
          minimum: 0,
          maximum: 500,
          default: 35,
          description: "当 operation=prune 时保留最近多少条历史批次（默认 35，收藏篮与本地导出文件不受影响）"
        }
      },
      required: ["operation"]
    },
    execute: async (input) => {
      const op = input.operation || "load";
      if (op === "storage_info") {
        const storage = inspectRunsStorage();
        const mb = (storage.totalBytes / (1024 * 1024)).toFixed(2);
        return {
          text: `本地缓存占用：共 ${storage.runsCount} 条检索批次 + ${storage.doc2mdJobsCount} 条解析任务，总计约 ${mb} MB。`,
          structured: { storage }
        };
      }
      if (op === "prune") {
        const result = pruneOldRuns(input.keepCount);
        const panelState = await getFullPanelState();
        const freedMb = (result.freedBytes / (1024 * 1024)).toFixed(2);
        return {
          text: `已清理 ${result.deletedCount} 条较早的检索历史（释放约 ${freedMb} MB，保留最近 ${result.remainingRuns} 条；收藏篮与导出文件不受影响）。`,
          structured: { ...panelState, pruneResult: result }
        };
      }
      if (op === "search") {
        const history = searchHistory(input.query, input.offset);
        return { text: "本地历史匹配 " + history.total + " 篇。", structured: { history } };
      }
      if (op === "load") {
        if (input.runId) {
          resolveRunDir(input.runId);
          updateStateTransaction((state) => {
            recordMainRunNavigation(state, input.runId);
          });
        } else {
          loadState();
        }
        const panelState = await getFullPanelState(input.runId);
        return {
          text: panelState.activeRun ? summarizeRunForModel(panelState.activeRun) : "未找到指定批次。",
          structured: panelState
        };
      }
      if (op === "delete") {
        const targets = [...new Set([
          ...(input.runId ? [input.runId] : []),
          ...(Array.isArray(input.runIds) ? input.runIds : [])
        ])];
        if (!targets.length) throw new Error("请指定要删除的批次 ID。");
        const directories = targets.map((id) => resolveRunDir(id, false));
        let deletedCount = 0;
        for (const dir of directories) {
          if (existsSync(dir)) {
            rmSync(dir, { recursive: true, force: true });
            deletedCount++;
          }
        }
        updateStateTransaction((state) => {
          state.runNavHistory = (state.runNavHistory || []).filter((id) => !targets.includes(id));
          pruneRunLineage(state, targets);
          if (state.runExports && typeof state.runExports === "object") {
            for (const id of targets) delete state.runExports[id];
          }
          if (state.lastRunId && targets.includes(state.lastRunId)) {
            state.lastRunId = state.runNavHistory.at(-1) ?? null;
          }
        });
        const panelState = await getFullPanelState();
        return {
          text: `已删除 ${deletedCount} 条历史记录。`,
          structured: { ...panelState, deletedCount }
        };
      }
      if (op === "clear_all") {
        let deletedCount = 0;
        if (existsSync(RUNS_DIR)) {
          for (const entry of readdirSync(RUNS_DIR, { withFileTypes: true })) {
            if (entry.isDirectory()) {
              rmSync(join(RUNS_DIR, entry.name), { recursive: true, force: true });
              deletedCount++;
            }
          }
        }
        updateStateTransaction((state) => {
          state.lastRunId = null;
          state.runNavHistory = [];
          state.runLineage = {};
          state.runExports = {};
        });
        const panelState = await getFullPanelState();
        return {
          text: `已清空全部 ${deletedCount} 条搜索历史记录（收藏篮中的文献已保留）。`,
          structured: { ...panelState, deletedCount }
        };
      }
      if (op === "merge") {
        const ids = [...new Set(input.runIds || [])].map((id) => resolveRunDir(id));
        if (ids.length < 1) throw new Error("请至少选择一条记录进行合并");
        const runId = makeRunId("merged");
        const outDir = join(RUNS_DIR, runId);
        const args = ["merge", ...ids, "--out", outDir];
        if (input.zoteroJsonPath) args.push("--zotero", resolveWorkspacePath(input.zoteroJsonPath));
        await runSearchBundle(args, outDir, "Merge failed");
        return completeRun(runId);
      }
      if (op === "diff") {
        if (!input.beforeRunId || !input.afterRunId) {
          throw new Error("请选择两条历史记录进行对比");
        }
        const runId = makeRunId("diff");
        const outDir = join(RUNS_DIR, runId);
        const args = [
          "diff",
          resolveRunDir(input.beforeRunId),
          resolveRunDir(input.afterRunId),
          "--out",
          outDir
        ];
        await runSearchBundle(args, outDir, "Diff failed");
        return completeRun(runId);
      }
      throw new Error(`Unsupported operation: ${op}`);
    }
  },
  {
    name: "read_run_file",
    description:
      "读取或在本机默认程序/资源管理器中打开指定文件或保存目录。文本默认每次读取 12000 字符；长文件按返回的 nextOffset 继续读取，避免整篇内容占满上下文。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        runId: { type: "string" },
        relativePath: { type: "string", description: "批次目录内的相对路径，或已保存的本地文件/文件夹路径" },
        offset: { type: "integer", minimum: 0, default: 0, description: "文本起始字符偏移；续读使用上次返回的 nextOffset" },
        maxChars: { type: "integer", minimum: 1, maximum: 120000, default: 12000, description: "本次最多读取的字符数，默认 12000" },
        openInSystem: {
          type: "boolean",
          description: "是否直接用本机系统默认阅读器/资源管理器打开该文件或目录"
        },
        revealInFolder: {
          type: "boolean",
          description: "是否在本机文件管理器中打开所在文件夹并选中该文件"
        }
      },
      required: ["relativePath"]
    },
    execute: async (input) => {
      let target;
      const rawRel = String(input.relativePath || "").trim();
      if (input.runId === "__custom_dir__") {
        target = ensureSaveDir(rawRel);
      } else if (isAbsolutePath(rawRel)) {
        target = resolve(rawRel);
      } else if (input.runId && input.runId !== "local") {
        const runDir = resolveRunDir(input.runId);
        target = rawRel === "." ? runDir : resolve(runDir, rawRel);
        if (!isWithin(runDir, target) || (existsSync(target) && !isWithin(realpathSync(runDir), realpathSync(target)))) {
          throw new Error("文件路径不能越出指定批次目录。");
        }
      } else {
        target = resolve(workspaceRoot(), rawRel);
        if (!isWithin(workspaceRoot(), target)) throw new Error("相对文件路径不能越出工作区；请提供明确的本地绝对路径。");
      }

      assertReadablePath(target);
      if (!existsSync(target)) {
        throw new Error(`未找到目标文件或目录: ${target}`);
      }
      if (input.revealInFolder) {
        const revealed = revealFileInSystem(target);
        return {
          text: revealed ? `已在文件管理器中定位：\`${target}\`` : `无法自动打开文件夹，路径：\`${target}\``,
          structured: {
            runId: input.runId,
            relativePath: input.relativePath,
            fullPath: target,
            revealedInFolder: revealed
          }
        };
      }
      if (input.openInSystem) {
        const opened = openFileInSystem(target);
        return {
          text: opened ? `已在本机打开：\`${target}\`` : `无法自动打开，路径：\`${target}\``,
          structured: {
            runId: input.runId,
            relativePath: input.relativePath,
            fullPath: target,
            openedInSystem: opened
          }
        };
      }
      const st = statSync(target);
      if (st.isDirectory()) {
        const entries = readdirSync(target);
        return {
          text: `文件夹 \`${target}\`（共 ${entries.length} 项）`,
          structured: {
            runId: input.runId,
            relativePath: input.relativePath,
            fullPath: target,
            size: 0,
            isText: true,
            content: `目录路径: ${target}\n包含文件:\n${entries.map((e) => `- ${e}`).join("\n")}`
          }
        };
      }
      const ext = extname(target).toLowerCase();
      const isText = [".json", ".md", ".xml", ".txt", ".csv", ".html", ".bib", ".ris"].includes(ext);
      const isMarkdown = ext === ".md";
      const isImage = [".png", ".jpg", ".jpeg", ".gif", ".webp"].includes(ext);
      let content = "";
      let truncated = false;
      const offset = input.offset ?? 0;
      let totalChars = 0;
      let nextOffset = null;
      let inlineImages = null;
      let imageDataUri = null;
      if (isText) {
        const raw = readFileSync(target, "utf8");
        totalChars = raw.length;
        content = raw.slice(offset, offset + (input.maxChars ?? 12000));
        truncated = offset + content.length < totalChars;
        if (truncated) nextOffset = offset + content.length;
        if (isMarkdown) {
          const baseDir = dirname(target);
          const aliasMap = {};
          const runMeta = readJsonSafe(join(baseDir, "run.json"), null);
          const svFigs = runMeta?.sciverse_content?.downloaded_figures;
          if (Array.isArray(svFigs)) {
            for (const df of svFigs) {
              const p = df.saved_path && existsSync(df.saved_path) ? df.saved_path : df.local_path ? resolve(baseDir, df.local_path) : null;
              if (p) {
                if (df.file_name) aliasMap[df.file_name] = p;
                if (df.local_path) aliasMap[df.local_path] = p;
              }
            }
          }
          const figDir = join(baseDir, "figures");
          if (existsSync(figDir) && statSync(figDir).isDirectory()) {
            try {
              const figFiles = readdirSync(figDir).filter((f) => /\.(?:png|jpe?g|gif|webp)$/i.test(f));
              for (const m of content.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
                const ref = m[1].trim();
                if (aliasMap[ref] || /^(?:https?:|data:)/i.test(ref)) continue;
                const refStem = basename(ref, extname(ref)).replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
                const hit = refStem ? figFiles.find((fn) => fn.includes(refStem)) : null;
                if (hit) aliasMap[ref] = join(figDir, hit);
              }
            } catch {}
          }
          const resolvedImgs = resolveInlineMarkdownImages(content, baseDir, { allowedRoots: [baseDir], aliasMap });
          if (Object.keys(resolvedImgs).length > 0) inlineImages = resolvedImgs;
        }
      } else if (isImage) {
        imageDataUri = readSafeImageDataUri(target, [dirname(target)], 4 * 1024 * 1024);
        content = `[图片: ${basename(target)}, 大小=${st.size.toLocaleString()} 字节]\n本地保存路径: ${target}`;
      } else {
        content = `[文件: ${basename(target)}, 大小=${st.size.toLocaleString()} 字节]\n本地保存路径: ${target}\n可点击上方「打开文件位置」在文件夹中查看此文件。`;
      }
      return {
        text: (truncated || offset > 0 ? `文本范围 ${Math.min(offset, totalChars)}–${Math.min(offset + content.length, totalChars)} / ${totalChars} 字符；${truncated ? `续读请传 offset=${nextOffset}` : "已读至末尾"}。\n\n` : "") + content,
        structured: {
          runId: input.runId,
          relativePath: input.relativePath,
          fullPath: target,
          size: st.size,
          isText,
          isMarkdown,
          truncated,
          offset,
          totalChars,
          nextOffset,
          content,
          ...(inlineImages ? { inlineImages } : {}),
          ...(imageDataUri ? { imageDataUri } : {})
        }
      };
    }
  }
];

export { CORE_TOOLS };
