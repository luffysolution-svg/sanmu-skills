import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { ensureSaveDir } from "../config.mjs";
import { completeRun } from "../panel-state.mjs";
import { computePaperKey } from "../paper-identity.mjs";
import { makeRunId, replaceRunFile, runSearchBundle } from "../python-runner.mjs";
import { findKnownPaperByAnyId } from "../runs.mjs";
import { RUNS_DIR, workspaceRoot } from "../runtime-context.mjs";
import { loadState, sanitizeLineageOrigin, updateStateTransaction } from "../state.mjs";
import { assertReadablePath, isAbsolutePath, makeSafeFileStem, readJsonSafe, uniqueDestination } from "../storage.mjs";

const EXTENDED_TOOLS = [
  {
    name: "search_ai4scholar",
    description:
      "使用 AI4Scholar 开放平台接口执行全源学术检索与引文分析：支持 Semantic Scholar（相关性搜索 s2-search、布尔批量搜索 s2-bulk、标题匹配 s2-match、详情 s2-detail、批量 s2-batch、施引 s2-citations、参考文献 s2-references、多正负样本推荐 s2-recommendations、500词全文片段搜索 s2-snippets、学者搜索 s2-authors、学者论文 s2-author-papers）、Google Scholar（学术检索 gs-search、标准引用格式 gs-cite、学者主页 gs-profiles / gs-author）、Google Patents（多维全球专利检索 patents）、PubMed（检索 pubmed-search、详情 pubmed-detail、批量 pubmed-batch、施引 pubmed-citations、相似文献 pubmed-related）及账户积分查询（credits）。需配置 AI4SCHOLAR_API_KEY。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: [
            "s2-search",
            "s2-bulk",
            "s2-match",
            "s2-detail",
            "s2-batch",
            "s2-citations",
            "s2-references",
            "s2-recommendations",
            "s2-snippets",
            "s2-authors",
            "s2-author-papers",
            "gs-search",
            "gs-cite",
            "gs-profiles",
            "gs-author",
            "patents",
            "pubmed-search",
            "pubmed-detail",
            "pubmed-batch",
            "pubmed-citations",
            "pubmed-related",
            "credits"
          ],
          default: "s2-search"
        },
        query: { type: "string", description: "检索关键词、学者姓名或论文标题" },
        id: { type: "string", description: "单篇论文 ID（DOI、PMID、S2 paperId、Google Scholar paperId/authorId）" },
        ids: {
          type: "array",
          items: { type: "string" },
          description: "批量查询或推荐正样本论文 ID 列表"
        },
        negativeIds: {
          type: "array",
          items: { type: "string" },
          description: "s2-recommendations 模式的负样本论文 ID 列表"
        },
        pool: { type: "string", enum: ["recent", "all-cs"], default: "recent" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        offset: { type: "integer", minimum: 0, default: 0 },
        page: { type: "integer", minimum: 1, maximum: 50, default: 1 },
        year: { type: "string", description: "S2 年份范围表达式，如 2023、2021-2026、2022-" },
        yearFrom: { type: "integer" },
        yearTo: { type: "integer" },
        minDate: { type: "string", description: "PubMed 最早日期 YYYY/MM/DD" },
        maxDate: { type: "string", description: "PubMed 最晚日期 YYYY/MM/DD" },
        sort: { type: "string", description: "排序方式（relevance, date, citationCount:desc, new, old）" },
        venue: { type: "string", description: "s2-snippets 期刊过滤" },
        reviewOnly: { type: "boolean", description: "gs-search 仅看综述论文" },
        sortByDate: { type: "boolean", description: "gs-search 按最新日期排序" },
        cites: { type: "string", description: "gs-search Cited-By 施引簇 ID" },
        language: { type: "string", description: "语言过滤（如 en, zh-CN, ENGLISH, CHINESE）" },
        patentStatus: { type: "string", enum: ["GRANT", "APPLICATION"], description: "专利状态（已授权 GRANT / 申请中 APPLICATION）" },
        patentType: { type: "string", enum: ["PATENT", "DESIGN"], description: "专利类型（发明专利 PATENT / 外观设计 DESIGN）" },
        country: { type: "string", description: "专利国家/地区代码，逗号分隔，如 CN,US,EP,WO,JP" },
        inventor: { type: "string", description: "专利发明人过滤" },
        assignee: { type: "string", description: "专利申请人/机构过滤" },
        preserveActiveRun: { type: "boolean" },
        parentRunId: {
          type: "string",
          description: "可选。发起本次扩展查询的父批次 ID，用于持久化检索路径树"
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
      }
    },
    execute: async (input) => {
      const mode = input?.mode || "s2-search";
      const runId = makeRunId(`ai4s-${mode}`);
      const outDir = join(RUNS_DIR, runId);
      const args = ["ai4scholar"];
      if (input?.query && String(input.query).trim()) args.push(String(input.query).trim());
      args.push("--mode", mode, "--limit", String(input?.limit || 10), "--out", outDir);
      if (input?.id && String(input.id).trim()) args.push("--id", String(input.id).trim());
      for (const item of input?.ids || []) {
        if (item && String(item).trim()) args.push("--ids", String(item).trim());
      }
      for (const neg of input?.negativeIds || []) {
        if (neg && String(neg).trim()) args.push("--negative-ids", String(neg).trim());
      }
      if (input?.pool) args.push("--pool", input.pool);
      if (input?.offset) args.push("--offset", String(input.offset));
      if (input?.page) args.push("--page", String(input.page));
      if (input?.year) args.push("--year", String(input.year).trim());
      if (input?.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (input?.yearTo) args.push("--year-to", String(input.yearTo));
      if (input?.minDate) args.push("--min-date", String(input.minDate).trim());
      if (input?.maxDate) args.push("--max-date", String(input.maxDate).trim());
      if (input?.sort) args.push("--sort", String(input.sort).trim());
      if (input?.venue) args.push("--venue", String(input.venue).trim());
      if (input?.reviewOnly) args.push("--review-only");
      if (input?.sortByDate) args.push("--sort-by-date");
      if (input?.cites) args.push("--cites", String(input.cites).trim());
      if (input?.language) args.push("--language", String(input.language).trim());
      if (input?.patentStatus) args.push("--patent-status", input.patentStatus);
      if (input?.patentType) args.push("--patent-type", input.patentType);
      if (input?.country) args.push("--country", String(input.country).trim());
      if (input?.inventor) args.push("--inventor", String(input.inventor).trim());
      if (input?.assignee) args.push("--assignee", String(input.assignee).trim());

      await runSearchBundle(args, outDir, `AI4Scholar (${mode}) failed`, { ranks: true });

      const origin = input?.parentRunId
        ? sanitizeLineageOrigin({ parentId: input.parentRunId, ...(input.originMeta || {}) })
        : null;
      const result = await completeRun(runId, { preserveActiveRun: input.preserveActiveRun || mode === "credits", origin });
      if (result.structured.subRun) {
        result.structured.creditsBalance = result.structured.subRun.run?.credits_balance || null;
      }
      return result;
    }
  },
  {
    name: "ai4scholar_draw_and_cite",
    description:
      "调用 AI4Scholar 科研绘图与矢量化（mode='draw'，支持 smart 智能优化提示词绘图、generate 直接文生图、style 科研风格迁移、edit 编辑修改、compose 多图合成、svg 矢量生成、vectorize 位图转矢量 PDF + 可编辑 PPTX、critic 专家审图）或自动引文标注（mode='auto-cite'，为 100-10000 字学术段落自动检索匹配真实文献并插入 [1] 引用标记与格式化参考文献）。生成的图片/PDF/PPTX 自动同步保存到用户的默认下载目录。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["draw", "auto-cite"],
          default: "draw"
        },
        drawAction: {
          type: "string",
          enum: ["smart", "generate", "edit", "style", "compose", "iterate", "critic", "svg", "vectorize"],
          default: "smart",
          description: "当 mode=draw 时的操作类型（smart 自动优化中文/英文提示词并绘图；vectorize 将位图转为 PDF 和可编辑 PPTX）"
        },
        prompt: {
          type: "string",
          description: "当 mode=draw 时的图片描述或修改指令；当 mode=auto-cite 时的待标注学术文本（100-10000字符）"
        },
        model: {
          type: "string",
          enum: ["flash", "flash31", "pro", "gptimage"],
          default: "flash"
        },
        aspectRatio: {
          type: "string",
          default: "16:9",
          description: "宽高比：16:9, 1:1, 4:3, 3:2, 3:4, 9:16"
        },
        imageSize: {
          type: "string",
          enum: ["512px", "1K", "2K", "4K"],
          default: "2K"
        },
        stylePreset: {
          type: "string",
          description: "style 模式风格预设：biorender, nature, schematic, textbook, threed, infograph, electron, sketch 等"
        },
        lang: {
          type: "string",
          enum: ["zh", "en"],
          default: "zh"
        },
        vectorizeMode: {
          type: "string",
          enum: ["fast", "standard", "premium"],
          default: "standard"
        },
        images: {
          type: "array",
          items: { type: "string" },
          description: "参考图片 URL 列表或本地图片文件路径列表（用于 edit / style / compose / critic / vectorize）"
        },
        citeMode: {
          type: "string",
          enum: ["auto", "manual"],
          default: "auto"
        },
        minCitations: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 10
        },
        citationStyle: {
          type: "string",
          default: "gbt7714",
          description: "参考文献格式：gbt7714, ieee, apa, nature, acs, vancouver 等"
        },
        field: { type: "string", description: "学科领域提示（如 catalysis, materials science, computer science）" },
        yearPreference: { type: "integer", description: "优先引用年份（如 2024）" },
        preferredVenues: { type: "string", description: "优先匹配期刊名，逗号分隔" },
        excludePreprints: { type: "boolean" },
        excludeConferences: { type: "boolean" },
        saveDir: { type: "string", description: "可选。生成的科研图片/矢量 PDF/PPTX 保存目录" }
      },
      required: ["mode"]
    },
    execute: async (input) => {
      const mode = input?.mode || "draw";
      const runId = makeRunId(mode === "draw" ? `draw-${input?.drawAction || "smart"}` : "autocite");
      const outDir = join(RUNS_DIR, runId);
      const args = ["ai4scholar"];
      if (input?.prompt && String(input.prompt).trim()) {
        args.push(String(input.prompt).trim());
      }
      args.push("--mode", mode, "--out", outDir);
      if (mode === "draw") {
        args.push(
          "--draw-action",
          input?.drawAction || "smart",
          "--model",
          input?.model || "flash",
          "--aspect-ratio",
          input?.aspectRatio || "16:9",
          "--image-size",
          input?.imageSize || "2K"
        );
        if (input?.stylePreset) args.push("--style-preset", String(input.stylePreset).trim());
        if (input?.lang) args.push("--lang", input.lang);
        if (input?.vectorizeMode) args.push("--vectorize-mode", input.vectorizeMode);
        for (const img of input?.images || []) {
          if (img && String(img).trim()) {
            const rawImg = String(img).trim();
            const resolvedImg =
              !rawImg.startsWith("http") && !rawImg.startsWith("data:") && !isAbsolutePath(rawImg)
                ? resolve(workspaceRoot(), rawImg)
                : rawImg;
            args.push("--image", resolvedImg);
          }
        }
      } else {
        args.push(
          "--cite-mode",
          input?.citeMode || "auto",
          "--min-citations",
          String(input?.minCitations || 10),
          "--citation-style",
          input?.citationStyle || "gbt7714"
        );
        if (input?.field) args.push("--field", String(input.field).trim());
        if (input?.yearPreference) args.push("--year-preference", String(input.yearPreference));
        if (input?.preferredVenues) args.push("--preferred-venues", String(input.preferredVenues).trim());
        if (input?.excludePreprints) args.push("--exclude-preprints");
        if (input?.excludeConferences) args.push("--exclude-conferences");
      }

      const runJson = await runSearchBundle(args, outDir, `AI4Scholar ${mode} failed`, { ranks: mode !== "draw", timeoutMs: 280000 });

      // Copy generated figure or auto-cite files (PNG, SVG, PDF, PPTX, MD, BIB) to user's saveDir
      const destDir = ensureSaveDir(input?.saveDir);
      const copiedPaths = {};
      const drawRes = runJson?.draw_result || {};
      const savedMap = { ...(drawRes?.savedFiles || {}) };
      if (mode === "auto-cite") {
        if (existsSync(join(outDir, "annotated_text.md"))) savedMap.annotated_md = "annotated_text.md";
        if (existsSync(join(outDir, "references.bib"))) savedMap.bibtex_file = "references.bib";
      }
      const stem = makeSafeFileStem(new Date().getFullYear(), input?.prompt || mode, runId, runId);
      for (const [k, relName] of Object.entries(savedMap)) {
        const srcPath = join(outDir, relName);
        if (existsSync(srcPath) && statSync(srcPath).isFile()) {
          const ext = extname(relName);
          const suffix = k === "pdf_file" ? "-vector" : k === "pptx_file" ? "-editable" : k === "annotated_md" ? "-autocite" : k === "bibtex_file" ? "-refs" : "";
          const dstPath = uniqueDestination(destDir, `${stem}${suffix}${ext}`, runId);
          copyFileSync(srcPath, dstPath, fsConstants.COPYFILE_EXCL);
          copiedPaths[k] = dstPath;
        }
      }
      if (Object.keys(copiedPaths).length > 0) {
        runJson.exported_save_dir = destDir;
        if (runJson.draw_result) {
          runJson.draw_result = {
            ...drawRes,
            exportedFiles: copiedPaths
          };
        }
        if (runJson.auto_cite_result) {
          runJson.auto_cite_result = {
            ...runJson.auto_cite_result,
            exportedFiles: copiedPaths
          };
        }
        replaceRunFile(outDir, "run.json", runJson);
      }

      const { text, structured } = await completeRun(runId, {
        updateState(state) {
          if (Object.keys(copiedPaths).length) state.runExports = { ...state.runExports, [runId]: destDir };
        }
      });
      return {
        text: text +
          (Object.keys(copiedPaths).length
            ? `\n\n已自动将生成文件保存至本地目录：\`${destDir}\`\n` +
              Object.entries(copiedPaths)
                .map(([k, p]) => `- ${k}: \`${p}\``)
                .join("\n")
            : ""),
        structured: {
          ...structured,
          drawResult: structured.activeRun?.run?.draw_result || null,
          autoCiteResult: structured.activeRun?.run?.auto_cite_result || null
        }
      };
    }
  },
  {
    name: "search_sciverse",
    description:
      "调用 SciVerse 开放平台接口执行学术文献与结构化证据检索：支持结构化文献/学者/期刊检索 (meta-search，含布尔检索、新鲜度/影响力/语言软加权与 FWCI)、自然语言全文语义片段检索 (semantic-search，Agentic RAG 返回原文匹配段落与页码/偏移)、按 Unicode 码点偏移读取论文原文 Markdown 并一键提取下载高清原图 (content / resource)、引文关系分页与批量题录补全 (relations)、字段目录自省 (catalog)，以及 Paper Schema 结构化论文搜索 (schema-search)、复现/方法/综述研究材料包构建 (schema-materials)、结构对象检索 (schema-entities)、跨论文公式/表格/核心结论证据检索 (schema-evidence)、引文图谱扩展 (schema-citations) 与单篇正文检索定位 (schema-in-paper)。需配置 SCIVERSE_API_KEY (或 SCIVERSE_API_TOKEN)。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: [
            "meta-search",
            "semantic-search",
            "content",
            "resource",
            "relations",
            "catalog",
            "schema-search",
            "schema-materials",
            "schema-entities",
            "schema-evidence",
            "schema-citations",
            "schema-in-paper"
          ],
          default: "meta-search",
          description: "SciVerse 操作模式"
        },
        collection: {
          type: "string",
          enum: ["papers", "authors", "sources"],
          default: "papers",
          description: "meta-search / catalog 的实体集合：papers（论文）、authors（学者）、sources（来源期刊）"
        },
        query: {
          type: "string",
          description: "检索词、布尔检索式、自然语言问题（semantic-search）、单篇正文检索词（schema-in-paper）或论文标题/DOI"
        },
        id: {
          type: "string",
          description: "论文 DOI、SciVerse unique_id (如 paper:10.1038/...)、doc_id 或 schema_id"
        },
        docId: {
          type: "string",
          description: "SciVerse 64位全文哈希 doc_id（用于 content 读取原文或 semantic-search 限定单篇）"
        },
        docIds: {
          type: "array",
          items: { type: "string" },
          description: "semantic-search 硬范围过滤的 doc_id 数组（最多 1000 个）"
        },
        schemaId: {
          type: "string",
          description: "Paper Schema 论文主键 schema_id（用于 schema-materials / schema-entities / schema-evidence / schema-citations / schema-in-paper）"
        },
        schemaIds: {
          type: "array",
          items: { type: "string" },
          description: "schema-materials 批量构建研究材料包的多个 schema_id（1..20）"
        },
        titleContains: { type: "string", description: "meta-search 标题包含词" },
        abstractContains: { type: "string", description: "meta-search 摘要包含词" },
        authors: { type: "array", items: { type: "string" }, description: "作者姓名过滤列表" },
        journals: { type: "array", items: { type: "string" }, description: "期刊/会议规范名过滤列表" },
        subjects: { type: "array", items: { type: "string" }, description: "学科分类过滤列表" },
        yearFrom: { type: "integer", description: "起始发表年份" },
        yearTo: { type: "integer", description: "结束发表年份" },
        sort: {
          type: "string",
          description: "排序字段：cited（被引）、date（年份降序）、year_asc（年份升序）、fwci（领域加权影响力）、influential（高影响力被引）、references（参考文献数）、h_index（学者/期刊 h-index）"
        },
        freshnessBoost: {
          type: "string",
          enum: ["NONE", "MILD", "STRONG"],
          default: "NONE",
          description: "meta-search 模糊检索新鲜度软加权（MILD=近10年，STRONG=近3年）"
        },
        impactBoost: {
          type: "string",
          enum: ["NONE", "MILD", "STRONG"],
          default: "NONE",
          description: "meta-search 模糊检索高被引软加权（MILD / STRONG）"
        },
        languageAffinity: {
          type: "string",
          enum: ["NONE", "MILD", "STRONG"],
          default: "NONE",
          description: "meta-search 语言亲和软加权（NONE / MILD / STRONG）"
        },
        oaOnly: { type: "boolean", description: "仅筛选开放获取 (OA) 论文" },
        language: { type: "string", description: "语言过滤代码（如 en, zh）" },
        semanticMode: {
          type: "string",
          enum: ["fast", "balanced", "quality"],
          default: "balanced",
          description: "semantic-search 检索深度：fast（关键词）、balanced（混合检索）、quality（多路改写+混合）"
        },
        sourceTypes: {
          type: "array",
          items: { type: "string", enum: ["pdf", "web"] },
          description: "semantic-search 来源类型过滤"
        },
        offset: {
          type: "integer",
          minimum: 0,
          default: 0,
          description: "content 模式读取原文的起始 Unicode 码点偏移（可直接传入 semantic-search 返回的 offset）"
        },
        chars: {
          type: "integer",
          minimum: 200,
          maximum: 65536,
          default: 6000,
          description: "content 模式单次读取的 Unicode 字符数上限（默认 6000）"
        },
        downloadFigures: {
          type: "boolean",
          default: true,
          description: "content 模式下是否自动解析并下载正文 Markdown 中引用的论文原图（/resource）到保存目录"
        },
        fileName: {
          type: "string",
          description: "resource 模式下要下载的论文图表相对路径（来自 content Markdown 的 ![alt](file_name)）"
        },
        relation: {
          type: "string",
          enum: ["REFERENCES", "CITATIONS", "RELATED_WORKS", "references", "citations", "recommendations"],
          default: "REFERENCES",
          description: "relations 模式的关系类型：REFERENCES（参考文献）、CITATIONS（施引文献）、RELATED_WORKS（相关工作）"
        },
        goal: {
          type: "string",
          enum: ["overview", "survey", "benchmark", "method", "reproduction"],
          default: "reproduction",
          description: "schema-materials 模式的研究目标（overview / survey / benchmark / method / reproduction）"
        },
        hasCode: { type: "boolean", description: "schema-search 仅看含开源代码的论文" },
        hasData: { type: "boolean", description: "schema-search 仅看含数据集的论文" },
        entityTypes: {
          type: "array",
          items: { type: "string" },
          description: "schema-entities 筛选的 Entity 类型（如 Problem, Contribution, Component, ExperimentSetup, Measure, Finding, Resource）"
        },
        evidenceGroups: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "citation_signal",
              "comparison_detail",
              "core_claim_result",
              "evidence_score",
              "formula",
              "reference_core",
              "reference_semantics",
              "resource",
              "schema_unit",
              "table_evidence"
            ]
          },
          description: "schema-evidence 筛选的证据类别"
        },
        direction: {
          type: "string",
          enum: ["outbound", "inbound"],
          default: "outbound",
          description: "schema-citations 引文图谱扩展方向"
        },
        depth: { type: "integer", minimum: 1, maximum: 3, default: 1, description: "schema-citations 引文图谱扩展深度 (1..3)" },
        sectionHint: { type: "string", description: "schema-in-paper 优先章节提示（如 method, experiment）" },
        sampleValues: { type: "boolean", description: "catalog 模式是否返回枚举字段样本值" },
        fieldStats: { type: "boolean", description: "catalog 模式是否返回字段统计" },
        page: { type: "integer", minimum: 1, maximum: 200, default: 1 },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 10 },
        title: { type: "string", description: "可选。关联论文标题，用于生成易读的导出文件夹名" },
        year: { type: ["integer", "string"], description: "可选。关联论文发表年份，用于生成易读的导出文件夹名" },
        paperKey: { type: "string", description: "可选。关联的论文键值，用于将提取的原文切片、原图或材料包绑定到该卡片" },
        saveDir: { type: "string", description: "可选。提取的原文切片、高清图表或复现材料包同步保存目录" },
        preserveActiveRun: {
          type: "boolean",
          description: "设为 true 时保持当前主检索结果列表不跳转，将本次结果作为 subRun 返回（适合在详情页内联读取原文或提取复现材料包）"
        }
      }
    },
    execute: async (input) => {
      const mode = input?.mode || "meta-search";
      const runId = makeRunId(`sciverse-${mode}`);
      const outDir = join(RUNS_DIR, runId);
      const args = ["sciverse"];
      if (input?.query && String(input.query).trim()) {
        args.push(String(input.query).trim());
      }
      args.push("--mode", mode, "--limit", String(input?.limit || 10), "--out", outDir);
      if (input?.collection) args.push("--collection", input.collection);
      if (input?.id && String(input.id).trim()) args.push("--id", String(input.id).trim());
      if (input?.docId && String(input.docId).trim()) args.push("--doc-id", String(input.docId).trim());
      for (const d of input?.docIds || []) {
        if (d && String(d).trim()) args.push("--doc-ids", String(d).trim());
      }
      if (input?.schemaId && String(input.schemaId).trim()) args.push("--schema-id", String(input.schemaId).trim());
      for (const sid of input?.schemaIds || []) {
        if (sid && String(sid).trim()) args.push("--schema-ids", String(sid).trim());
      }
      if (input?.titleContains) args.push("--title-contains", String(input.titleContains).trim());
      if (input?.abstractContains) args.push("--abstract-contains", String(input.abstractContains).trim());
      for (const a of input?.authors || []) {
        if (a && String(a).trim()) args.push("--author", String(a).trim());
      }
      for (const j of input?.journals || []) {
        if (j && String(j).trim()) args.push("--journal", String(j).trim());
      }
      for (const s of input?.subjects || []) {
        if (s && String(s).trim()) args.push("--subject", String(s).trim());
      }
      if (input?.yearFrom) args.push("--year-from", String(input.yearFrom));
      if (input?.yearTo) args.push("--year-to", String(input.yearTo));
      if (input?.sort) args.push("--sort", String(input.sort).trim());
      if (input?.freshnessBoost && input.freshnessBoost !== "NONE") args.push("--freshness-boost", input.freshnessBoost);
      if (input?.impactBoost && input.impactBoost !== "NONE") args.push("--impact-boost", input.impactBoost);
      if (input?.languageAffinity && input.languageAffinity !== "NONE") args.push("--language-affinity", input.languageAffinity);
      if (input?.oaOnly) args.push("--oa-only");
      if (input?.language) args.push("--language", String(input.language).trim());
      if (input?.semanticMode) args.push("--semantic-mode", input.semanticMode);
      for (const st of input?.sourceTypes || []) {
        if (st === "pdf" || st === "web") args.push("--source-type", st);
      }
      if (input?.offset !== undefined && input?.offset !== null) args.push("--offset", String(input.offset));
      if (input?.chars !== undefined && input?.chars !== null) args.push("--chars", String(input.chars));
      if (mode === "content" && input?.downloadFigures !== false) args.push("--download-figures");
      if (input?.fileName && String(input.fileName).trim()) args.push("--file-name", String(input.fileName).trim());
      if (input?.relation) args.push("--relation", input.relation);
      if (input?.goal) args.push("--goal", input.goal);
      if (input?.hasCode) args.push("--has-code");
      if (input?.hasData) args.push("--has-data");
      for (const et of input?.entityTypes || []) {
        if (et && String(et).trim()) args.push("--entity-type", String(et).trim());
      }
      for (const eg of input?.evidenceGroups || []) {
        if (eg && String(eg).trim()) args.push("--evidence-group", String(eg).trim());
      }
      if (input?.direction) args.push("--direction", input.direction);
      if (input?.depth) args.push("--depth", String(input.depth));
      if (input?.sectionHint) args.push("--section-hint", String(input.sectionHint).trim());
      if (input?.sampleValues) args.push("--sample-values");
      if (input?.fieldStats) args.push("--field-stats");
      if (input?.page) args.push("--page", String(input.page));

      const runJson = await runSearchBundle(args, outDir, `SciVerse (${mode}) failed`, { ranks: true });

      // Sync downloaded fulltext excerpt, figures, or schema_materials.md to user's saveDir when applicable
      let exportedSaveDir = null;
      let exportedExcerptPath = null;
      let exportedMaterialsPath = null;
      const exportedFigureFiles = [];
      if (["content", "resource", "schema-materials"].includes(mode)) {
        const hasExcerpt = existsSync(join(outDir, "fulltext_excerpt.md"));
        const hasMaterials = existsSync(join(outDir, "schema_materials.md"));
        const figSrcDir = join(outDir, "figures");
        const hasFigs = existsSync(figSrcDir) && statSync(figSrcDir).isDirectory();
        if (hasExcerpt || hasMaterials || hasFigs) {
          const baseSaveDir = ensureSaveDir(input?.saveDir);
          const papers = readJsonSafe(join(outDir, "papers.json"), []);
          const knownP = input?.paperKey ? findKnownPaperByAnyId(input.paperKey, loadState()) : null;
          const firstPaper = papers[0] || knownP || {};
          const folderYear = input?.year || firstPaper.year;
          const folderTitle = input?.title || firstPaper.title || input?.query || input?.id || input?.schemaId || (input?.docId ? String(input.docId).slice(0, 16) : runId);
          const folderName = `${makeSafeFileStem(folderYear, folderTitle, runId)}_SciVerse`;
          exportedSaveDir = uniqueDestination(baseSaveDir, folderName);
          mkdirSync(exportedSaveDir, { recursive: true });
          if (hasExcerpt) {
            exportedExcerptPath = join(exportedSaveDir, "fulltext_excerpt.md");
            copyFileSync(join(outDir, "fulltext_excerpt.md"), exportedExcerptPath, fsConstants.COPYFILE_EXCL);
          }
          if (hasMaterials) {
            exportedMaterialsPath = join(exportedSaveDir, "schema_materials.md");
            copyFileSync(join(outDir, "schema_materials.md"), exportedMaterialsPath, fsConstants.COPYFILE_EXCL);
          }
          if (hasFigs) {
            const dstFigDir = join(exportedSaveDir, "figures");
            mkdirSync(dstFigDir, { recursive: true });
            for (const entry of readdirSync(figSrcDir, { withFileTypes: true })) {
              if (entry.isFile() && !entry.isSymbolicLink()) {
                const srcF = join(figSrcDir, entry.name);
                const dstF = join(dstFigDir, entry.name);
                assertReadablePath(srcF);
                copyFileSync(srcF, dstF, fsConstants.COPYFILE_EXCL);
                exportedFigureFiles.push(dstF);
              }
            }
          }

          runJson.exported_save_dir = exportedSaveDir;
          if (runJson.sciverse_content) {
            runJson.sciverse_content.exported_excerpt_path = exportedExcerptPath;
            if (Array.isArray(runJson.sciverse_content.downloaded_figures)) {
              runJson.sciverse_content.downloaded_figures = runJson.sciverse_content.downloaded_figures.map((df) => ({
                ...df,
                saved_path: df.local_path ? join(exportedSaveDir, df.local_path) : null
              }));
            }
          }
          if (runJson.sciverse_materials) {
            runJson.sciverse_materials.exported_materials_path = exportedMaterialsPath;
          }
          replaceRunFile(outDir, "run.json", runJson);

          const targetKey =
            input?.paperKey ||
            firstPaper.paper_key ||
            (firstPaper.title || firstPaper.identifiers ? computePaperKey(firstPaper) : null);
          updateStateTransaction((exportState) => {
            exportState.runExports = { ...(exportState.runExports || {}), [runId]: exportedSaveDir };
            if (targetKey) {
              const prevEv = exportState.evidenceMap[targetKey] || {};
              exportState.evidenceMap[targetKey] = {
                ...prevEv,
                sciverse_saved_dir: exportedSaveDir,
                ...(exportedFigureFiles.length ? { sciverse_figure_files: exportedFigureFiles } : {}),
                ...(exportedExcerptPath ? { sciverse_excerpt_path: exportedExcerptPath } : {}),
                ...(exportedMaterialsPath ? { sciverse_materials_path: exportedMaterialsPath } : {}),
                updatedAt: new Date().toISOString()
              };
            }
          });
        }
      }

      const { text, structured } = await completeRun(runId, { preserveActiveRun: input.preserveActiveRun });
      const targetBundle = structured.subRun || structured.activeRun;
      const sciverseContent = targetBundle?.run?.sciverse_content || null;
      return {
        text: text +
          (exportedSaveDir ? `\n\nSciVerse 原文切片/原图/结构化材料包已自动保存至目录：\`${exportedSaveDir}\`` : ""),
        structured: {
          ...structured,
          ...(exportedSaveDir ? { exportedSaveDir } : {}),
          sciverseContent,
          sciverseMaterials: targetBundle?.run?.sciverse_materials || null
        }
      };
    }
  }
];

export { EXTENDED_TOOLS };
