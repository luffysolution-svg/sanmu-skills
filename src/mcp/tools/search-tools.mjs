import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { ensureSaveDir } from "../config.mjs";
import { completeRun, getFullPanelState } from "../panel-state.mjs";
import { computePaperKey, pickCompatibleSources } from "../paper-identity.mjs";
import { makeRunId, replaceRunFile, runFileEntry, runSearchBundle, verifiedRunHash } from "../python-runner.mjs";
import { commitRunNavigation, resolveBestSeedForRelated } from "../runs.mjs";
import { RUNS_DIR } from "../runtime-context.mjs";
import { loadState, sanitizeLineageOrigin, updateStateTransaction } from "../state.mjs";
import { assertReadablePath, isWithin, makeSafeFileStem, readJsonSafe, resolveRunDir, uniqueDestination } from "../storage.mjs";

const SEARCH_TOOLS = [
  {
    name: "search_papers",
    description:
      "执行多源学术主题检索（支持 openalex、semantic-scholar、crossref 自由组合、年份范围过滤与单源候选预算 1..20），自动合并去重、核对 Zotero 本地库并同步到侧边栏面板。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        query: { type: "string", description: "英文学术检索词（建议保留化学式、反应名与核心术语）" },
        sources: {
          type: "array",
          items: { type: "string", enum: ["openalex", "semantic-scholar", "crossref"] },
          description: "选择的文献源列表，默认 ['openalex', 'semantic-scholar', 'crossref']"
        },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        yearFrom: { type: "integer", description: "起始年份（如 2022）" },
        yearTo: { type: "integer", description: "结束年份（如 2026）" },
        sort: {
          type: "string",
          enum: ["relevance", "cited", "date"],
          default: "relevance",
          description: "可选。上游召回排序方式：relevance（默认相关性）、cited（历史高被引优先）、date（最新发表优先）"
        }
      },
      required: ["query"]
    },
    execute: async (input) => {
      const runId = makeRunId("search");
      const outDir = join(RUNS_DIR, runId);
      const srcs =
        Array.isArray(input.sources) && input.sources.length
          ? input.sources.join(",")
          : "openalex,semantic-scholar,crossref";
      const args = [
        "search",
        String(input.query).trim(),
        "--sources",
        srcs,
        "--limit",
        String(input.limit || 10),
        "--out",
        outDir
      ];
      if (input.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (input.yearTo) args.push("--year-to", String(input.yearTo));
      if (input.sort && ["relevance", "cited", "date"].includes(input.sort) && input.sort !== "relevance") {
        args.push("--sort", input.sort);
      }

      await runSearchBundle(args, outDir, "Search failed", { ranks: true });
      return completeRun(runId);
    }
  },
  {
    name: "lookup_paper",
    description:
      "通过稳定标识符（DOI、openalex:W...、s2:...、pmid:...、pmcid:...、arxiv:...）精确核验单篇论文题录，支持可选期望标题核对（title_verified）。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        id: { type: "string", description: "论文稳定标识符，如 10.1002/adma.202313513 或 arxiv:2401.00001" },
        title: { type: "string", description: "可选。期望匹配的完整论文标题，用于核验是否张冠李戴" },
        sources: {
          type: "array",
          items: { type: "string", enum: ["openalex", "semantic-scholar", "crossref"] }
        },
        preserveActiveRun: {
          type: "boolean",
          description: "可选。设为 true 时保持当前主检索结果页不跳转，将本次结果作为子结果返回"
        }
      },
      required: ["id"]
    },
    execute: async (input) => {
      const cleanId = String(input.id).trim();
      const runId = makeRunId("lookup");
      const outDir = join(RUNS_DIR, runId);
      const srcs =
        Array.isArray(input.sources) && input.sources.length
          ? input.sources.join(",")
          : pickCompatibleSources(cleanId, true).join(",");
      const args = ["lookup", cleanId, "--sources", srcs, "--out", outDir];
      if (input.title && String(input.title).trim()) {
        args.push("--title", String(input.title).trim());
      }
      await runSearchBundle(args, outDir, "Lookup failed", { ranks: true });
      return completeRun(runId, { preserveActiveRun: input.preserveActiveRun });
    }
  },
  {
    name: "explore_related",
    description:
      "从种子论文出发扩展引文网络：支持查询参考文献（references，向前溯源）、施引文献（citations，向后追踪最新工作）或相似推荐（recommendations，横向拓展）。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        id: { type: "string", description: "种子论文标识符（如 DOI、openalex:W...、s2:...）" },
        relation: {
          type: "string",
          enum: ["references", "citations", "recommendations"],
          default: "references"
        },
        sources: {
          type: "array",
          items: { type: "string", enum: ["openalex", "semantic-scholar"] }
        },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        preserveActiveRun: {
          type: "boolean",
          description: "可选。设为 true 时在当前论文卡片内联展开关联文献，不顶掉当前主检索结果列表"
        },
        parentRunId: {
          type: "string",
          description: "可选。发起本次引文扩展的父批次 ID，用于持久化检索路径树"
        },
        originMeta: {
          type: "object",
          properties: {
            label: { type: "string" },
            title: { type: "string" },
            provider: { type: "string" }
          },
          additionalProperties: false
        }
      },
      required: ["id"]
    },
    execute: async (input) => {
      const state = loadState();
      const rawId = String(input.id).trim();
      const { resolvedId } = resolveBestSeedForRelated(rawId, state);
      const cleanId = resolvedId || rawId;
      const rel = input.relation || "references";
      const runId = makeRunId(`rel-${rel}`);
      const outDir = join(RUNS_DIR, runId);
      const srcs =
        Array.isArray(input.sources) && input.sources.length
          ? input.sources.join(",")
          : pickCompatibleSources(cleanId, false).join(",");
      const args = [
        "related",
        cleanId,
        "--relation",
        rel,
        "--sources",
        srcs,
        "--limit",
        String(input.limit || 10),
        "--out",
        outDir
      ];
      await runSearchBundle(args, outDir, "Related exploration failed", { ranks: true });
      const origin = input.parentRunId
        ? sanitizeLineageOrigin({ parentId: input.parentRunId, ...(input.originMeta || {}) })
        : null;
      return completeRun(runId, { preserveActiveRun: input.preserveActiveRun, origin });
    }
  },
  {
    name: "search_author",
    description:
      "学者消歧与作品追踪：支持 (1) 按姓名搜候选学者；(2) 通过 --from-paper 从种子论文直接锚定同名学者的稳定 ID；(3) 按已核准的 authorId 获取该学者的代表作。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        provider: {
          type: "string",
          enum: ["openalex", "semantic-scholar"],
          default: "openalex"
        },
        query: { type: "string", description: "学者姓名（可选，配合 fromPaper 时作为姓名过滤）" },
        authorId: { type: "string", description: "已核准的稳定学者 ID（如 OpenAlex 的 A... 或 S2 数字 ID）" },
        fromPaper: { type: "string", description: "种子论文 DOI 或稳定 ID，从该论文作者列表直接锚定学者 ID" },
        topic: {
          type: "string",
          description: "可选。课题关键词过滤（如 photocatalytic / single atom），用于同名学者消歧并筛选特定课题方向代表作"
        },
        sort: {
          type: "string",
          enum: ["cited", "date"],
          description: "可选。拉取学者代表作时的排序方式：cited（高被引优先）或 date（最新发表优先）"
        },
        yearFrom: { type: "integer" },
        yearTo: { type: "integer" },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        preserveActiveRun: {
          type: "boolean",
          description: "可选。设为 true 时在当前论文卡片内联展开学者代表作，不顶掉当前主检索结果列表"
        },
        parentRunId: {
          type: "string",
          description: "可选。发起本次学者追踪的父批次 ID，用于持久化检索路径树"
        },
        originMeta: {
          type: "object",
          properties: {
            label: { type: "string" },
            title: { type: "string" },
            provider: { type: "string" }
          },
          additionalProperties: false
        }
      },
      required: ["provider"]
    },
    execute: async (input) => {
      const runId = makeRunId("author");
      const outDir = join(RUNS_DIR, runId);
      const args = ["author"];
      const hasAuthorId = Boolean(input.authorId && String(input.authorId).trim());
      const hasFromPaper = Boolean(!hasAuthorId && input.fromPaper && String(input.fromPaper).trim());
      if (!hasAuthorId && input.query && String(input.query).trim()) {
        args.push(String(input.query).trim());
      }
      args.push("--provider", input.provider || "openalex", "--limit", String(input.limit || 10), "--out", outDir);
      if (hasAuthorId) {
        const cleanAid = String(input.authorId).trim().replace(/^https?:\/\/openalex\.org\//i, "");
        args.push("--author-id", cleanAid);
      } else if (hasFromPaper) {
        args.push("--from-paper", String(input.fromPaper).trim());
      }
      if (input.topic && String(input.topic).trim()) {
        args.push("--topic", String(input.topic).trim());
      }
      if (input.sort && ["cited", "date"].includes(input.sort)) {
        args.push("--sort", input.sort);
      }
      if (input.yearFrom && (hasAuthorId || hasFromPaper)) args.push("--year-from", String(input.yearFrom));
      if (input.yearTo && (hasAuthorId || hasFromPaper)) args.push("--year-to", String(input.yearTo));

      // Never retry a confirmed S2 author ID as an OpenAlex name search.
      await runSearchBundle(args, outDir, "Author query failed", { ranks: true });
      const origin = input.parentRunId
        ? sanitizeLineageOrigin({
            parentId: input.parentRunId,
            label: "学者",
            provider: input.provider || "openalex",
            ...(input.originMeta || {})
          })
        : null;
      const { text, structured } = await completeRun(runId, { preserveActiveRun: input.preserveActiveRun, origin });
      const targetBundle = structured.subRun || structured.activeRun;
      const candidates = targetBundle?.run?.author_candidates || [];
      return {
        text: text +
          (candidates.length
            ? `\n\n#### 学者候选列表（共 ${candidates.length} 人）：\n` +
              candidates
                .map(
                  (c, i) =>
                    `${i + 1}. **${c.name}** (\`${c.provider}:${c.author_id}\`) — 机构: ${(c.affiliations || []).join("; ") || "未注明"} | 作品数: ${c.works_count ?? "n/a"} | 被引: ${c.cited_by_count ?? "n/a"}`
                )
                .join("\n")
            : ""),
        structured
      };
    }
  },
  {
    name: "search_epmc",
    description:
      "调用 Europe PMC 公开接口检索论文、预印本、撤稿/勘误记录，或按需下载补充材料（SI PDF 及高清原图压缩包）到指定保存目录。无需 API Key。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        query: { type: "string", description: "检索词，或 DOI / PMID / PMCID" },
        id: { type: "string", description: "可选。显式指定 DOI、PMID 或 PMCID（如 PMC12710600）" },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        yearFrom: { type: "integer" },
        yearTo: { type: "integer" },
        sort: { type: "string", enum: ["relevance", "cited", "date"], default: "relevance" },
        hasSuppl: { type: "boolean", description: "仅筛选含有补充材料 (SI) 的论文" },
        openAccess: { type: "boolean", description: "仅筛选开放获取论文" },
        hasData: { type: "boolean", description: "仅筛选含关联数据集的论文" },
        preprints: { type: "boolean", description: "仅筛选预印本" },
        hasFulltext: { type: "boolean", description: "仅筛选 Europe PMC 收录全文的论文" },
        fetchMode: {
          type: "string",
          enum: ["none", "all", "xml", "suppl"],
          default: "none",
          description: "是否按需拉取补充材料包 (none/suppl/all/xml，默认 none)"
        },
        saveDir: {
          type: "string",
          description: "可选。当下载 SI 补充材料包时，同步保存到的目标文件夹路径（支持工作区相对路径或本地绝对路径）"
        },
        preserveActiveRun: {
          type: "boolean",
          description: "可选。设为 true 时保持当前主检索结果不跳转，仅在详情页按需抓取 SI 补充材料包"
        }
      }
    },
    execute: async (input) => {
      const runId = makeRunId("epmc");
      const outDir = join(RUNS_DIR, runId);
      const args = ["epmc"];
      if (input.query && String(input.query).trim()) args.push(String(input.query).trim());
      if (input.id && String(input.id).trim()) args.push("--id", String(input.id).trim());
      const fetchMode = input.fetchMode || "none";
      args.push(
        "--limit",
        String(input.limit || 10),
        "--sort",
        input.sort || "relevance",
        "--fetch",
        fetchMode,
        "--out",
        outDir
      );
      if (input.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (input.yearTo) args.push("--year-to", String(input.yearTo));
      if (input.hasSuppl) args.push("--has-suppl");
      if (input.openAccess) args.push("--open-access");
      if (input.hasData) args.push("--has-data");
      if (input.preprints) args.push("--preprints");
      if (input.hasFulltext) args.push("--has-fulltext");

      await runSearchBundle(args, outDir, "Europe PMC query failed", { ranks: true, timeoutMs: 240000 });

      // Only copy extracted SI supplementary files (never copy fulltext.xml into user's save directory)
      let exportedSaveDir = null;
      if (fetchMode !== "none") {
        const supplSrcDir = join(outDir, "supplementary");
        const hasSuppl = existsSync(supplSrcDir) && statSync(supplSrcDir).isDirectory();
        if (hasSuppl) {
          const baseSaveDir = ensureSaveDir(input.saveDir);
          const papers = readJsonSafe(join(outDir, "papers.json"), []);
          const firstPaper = papers[0] || {};
          const folderName = `${makeSafeFileStem(firstPaper.year, firstPaper.title, input.id || input.query || runId)}_EPMC`;
          exportedSaveDir = uniqueDestination(baseSaveDir, folderName);
          mkdirSync(exportedSaveDir, { recursive: true });
          const rootReal = realpathSync(supplSrcDir);
          const copySupplTree = (src, dst) => {
            if (!isWithin(rootReal, realpathSync(src))) throw new Error("补充材料中存在越界文件链接，已停止保存。");
            assertReadablePath(src);
            mkdirSync(dst, { recursive: true });
            for (const entry of readdirSync(src, { withFileTypes: true })) {
              const from = join(src, entry.name);
              const to = join(dst, entry.name);
              if (entry.isSymbolicLink()) throw new Error("补充材料中存在文件链接，已停止保存。");
              if (entry.isDirectory()) copySupplTree(from, to);
              else if (entry.isFile()) {
                assertReadablePath(from);
                copyFileSync(from, to, fsConstants.COPYFILE_EXCL);
              } else throw new Error("补充材料中存在不支持的文件类型，已停止保存。");
            }
          };
          copySupplTree(supplSrcDir, join(exportedSaveDir, "supplementary"));
          const copiedSupplFiles = [];
          const collectSupplFiles = (dir) => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
              const full = join(dir, entry.name);
              if (entry.isDirectory()) collectSupplFiles(full);
              else if (entry.isFile()) copiedSupplFiles.push(full);
            }
          };
          collectSupplFiles(join(exportedSaveDir, "supplementary"));
          const firstKey = firstPaper.paper_key || (firstPaper.title || firstPaper.identifiers ? computePaperKey(firstPaper) : null);
          updateStateTransaction((exportState) => {
            exportState.runExports = { ...(exportState.runExports || {}), [runId]: exportedSaveDir };
            if (firstKey) {
              const prevEv = exportState.evidenceMap[firstKey] || {};
              exportState.evidenceMap[firstKey] = {
                ...prevEv,
                epmc_saved_dir: join(exportedSaveDir, "supplementary"),
                epmc_suppl_files: copiedSupplFiles,
                updatedAt: new Date().toISOString()
              };
            }
          });
        }
      }

      const { text, structured } = await completeRun(runId, { preserveActiveRun: input.preserveActiveRun });
      return {
        text: text +
          (exportedSaveDir ? `\n\n✅ SI 补充材料包已自动保存至目录：\`${exportedSaveDir}\`` : ""),
        structured: { ...structured, exportedSaveDir }
      };
    }
  },
  {
    name: "search_exa",
    description:
      "使用 Exa 进行自然语言语义学术补搜（固定 category: publication），适合用一段话描述实验现象、反应机理或性能指标来寻找相关论文。需配置 EXA_API_KEY。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        query: { type: "string", description: "自然语言检索描述" },
        type: { type: "string", enum: ["auto", "lite"], default: "auto" },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 5 },
        yearFrom: { type: "integer" },
        yearTo: { type: "integer" },
        textChars: { type: "integer", minimum: 0, maximum: 10000, default: 3000 }
      },
      required: ["query"]
    },
    execute: async (input) => {
      const runId = makeRunId("exa");
      const outDir = join(RUNS_DIR, runId);
      const args = [
        "exa",
        String(input.query).trim(),
        "--type",
        input.type || "auto",
        "--limit",
        String(input.limit || 5),
        "--text-chars",
        String(input.textChars ?? 3000),
        "--out",
        outDir
      ];
      if (input.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (input.yearTo) args.push("--year-to", String(input.yearTo));

      await runSearchBundle(args, outDir, "Exa search failed", { ranks: true });
      return completeRun(runId);
    }
  },
  {
    name: "search_serper",
    description:
      "使用 Serper 接口执行 Google Scholar（学术）、Patents（专利）、Search（网页）或 Webpage（页面正文提取）补搜。需配置 SERPER_API_KEY。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        query: { type: "string", description: "检索词（webpage 模式下可为空并传 url）" },
        type: {
          type: "string",
          enum: [
            "scholar",
            "patents",
            "search",
            "webpage"
          ],
          default: "scholar"
        },
        url: { type: "string", description: "当 type 为 webpage 时的目标公开网页 URL" },
        params: {
          type: "object",
          description: "路由专用参数。支持共享 CLI 对当前学术/专利/网页 type 允许的参数。不要与 query/url/year/page 重复。",
          properties: {
            gl: { type: "string" }, hl: { type: "string" },
            sortBy: { type: "string", enum: ["mostRelevant", "newest", "highestRating", "lowestRating"] },
            topicId: { type: "string" }, nextPageToken: { type: "string" }
          }
        },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
        page: { type: "integer", minimum: 1, maximum: 100 },
        pages: { type: "integer", minimum: 1, maximum: 3, default: 1 },
        yearFrom: { type: "integer", description: "仅 scholar 模式支持" },
        yearTo: { type: "integer", description: "仅 scholar 模式支持" }
      }
    },
    execute: async (input) => {
      const mode = input.type || "scholar";
      const runId = makeRunId(`serper-${mode}`);
      const outDir = join(RUNS_DIR, runId);
      const args = ["serper"];
      if (input.query && String(input.query).trim()) args.push(String(input.query).trim());
      args.push(
        "--type",
        mode,
        "--limit",
        String(input.limit || 10),
        "--pages",
        String(input.pages || 1),
        "--out",
        outDir
      );
      if (input.url && String(input.url).trim()) args.push("--url", String(input.url).trim());
      if (input.params) args.push("--params", JSON.stringify(input.params));
      if (input.page) args.push("--page", String(input.page));
      if (mode === "scholar" && input.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (mode === "scholar" && input.yearTo) args.push("--year-to", String(input.yearTo));

      await runSearchBundle(args, outDir, "Serper search failed");
      return completeRun(runId);
    }
  },
  {
    name: "lookup_venue_rank",
    description:
      "调用 easyScholar 接口查询学术期刊或会议的等级分区（中科院升级版分区、TOP标记、JCR Q1-Q4、SCI 影响因子、5年IF、CCF A-C、EI、CSSCI、北大核心及中科院预警名单），或为当前检索批次自动补全期刊分区。需配置 EASYSCHOLAR_SECRET_KEY。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        venues: {
          type: "array",
          items: { type: "string" },
          description: "要查询的期刊或会议名称列表（如 ['Advanced Materials', 'ACS Catalysis', 'CVPR']）"
        },
        runId: {
          type: "string",
          description: "可选。传入历史批次 ID，自动为该批次内所有论文补全期刊等级与分区"
        },
        preserveActiveRun: {
          type: "boolean",
          description: "设为 true 时仅更新缓存和卡片分区徽章，不切换当前主检索结果视图"
        }
      }
    },
    execute: async (input) => {
      const initialState = loadState();
      const targetRun = input?.runId || (!input?.venues?.length ? initialState.lastRunId : null);
      const venuesList = Array.isArray(input?.venues)
        ? input.venues.map((v) => String(v || "").trim()).filter(Boolean)
        : [];
      if (!venuesList.length && !targetRun) {
        throw new Error("请提供至少一个期刊/会议名称（venues）或指定要补全分区的批次 ID（runId）。");
      }
      const runId = makeRunId("rank");
      const outDir = join(RUNS_DIR, runId);
      const args = ["rank", ...venuesList.slice(0, 20)];
      let sourceHash = null;
      if (targetRun) {
        const dir = resolveRunDir(targetRun);
        const path = join(dir, "papers.json");
        // A venues-only lookup with no papers has no writeback target.
        if (readJsonSafe(path, [])?.length) {
          const manifest = readJsonSafe(join(dir, "manifest.json"), null);
          sourceHash = verifiedRunHash(path, runFileEntry(manifest, "papers.json"));
        }
        args.push("--run", dir);
      }
      args.push("--out", outDir);
      await runSearchBundle(args, outDir, "easyScholar rank lookup failed", { timeoutMs: 90000 });

      // If targetRun was enriched, also update its papers.json in place so activeRun reflects the new venue_rank immediately
      if (targetRun) {
        const enrichedPapers = readJsonSafe(join(outDir, "papers.json"), []);
        if (Array.isArray(enrichedPapers) && enrichedPapers.length > 0) {
          replaceRunFile(resolveRunDir(targetRun), "papers.json", enrichedPapers, sourceHash);
        }
      }
      const preserve = input?.preserveActiveRun !== undefined ? Boolean(input.preserveActiveRun) : Boolean(targetRun);
      // Rank enrichment refreshes the target in place. It has no sub-run payload.
      commitRunNavigation(runId, preserve);
      const panelState = await getFullPanelState(preserve ? null : runId);
      const rankResults = readJsonSafe(join(outDir, "results.json"), []);
      const lines = ["### 🏆 easyScholar 期刊/会议等级查询结果："];
      for (const r of Array.isArray(rankResults) ? rankResults : []) {
        if (r?.found && r?.venue_rank) {
          lines.push(`- **${r.venue}**：${(r.venue_rank.badges || []).join(" · ")} — ${r.venue_rank.summary || ""}`);
        } else if (r?.venue) {
          lines.push(`- **${r.venue}**：未匹配到等级记录${r.error ? ` (${r.error})` : ""}`);
        }
      }
      if (targetRun) {
        lines.push(`- 已同步更新批次 \`${targetRun}\` 及本地期刊等级缓存。`);
      }
      return {
        text: lines.join("\n"),
        structured: { ...panelState, venueRanks: rankResults }
      };
    }
  }
];

export { SEARCH_TOOLS };
