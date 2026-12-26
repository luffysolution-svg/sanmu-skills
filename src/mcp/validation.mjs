import { validateZoteroUrl } from "./config.mjs";
import { CHANNEL_BY_FIELD } from "../shared/contracts.mjs";

function validateInput(schema, value, path = "arguments") {
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const matches = (type) => type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
    : type === "array" ? Array.isArray(value) : type === "integer" ? Number.isInteger(value)
    : typeof value === type;
  if (types.length && !types.some(matches)) throw new Error(`${path} 类型错误（需要 ${types.join("/")}）。`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${path} 不在允许的选项中。`);
  if (typeof value === "number" && ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum))) {
    throw new Error(`${path} 超出允许范围。`);
  }
  if (typeof value === "string" && (value.includes("\0") || value.length > 2_000_000)) throw new Error(`${path} 包含无效字符或过长。`);
  if (Array.isArray(value)) {
    if (value.length > 500) throw new Error(`${path} 数组过长。`);
    value.forEach((item, idx) => { if (schema.items) validateInput(schema.items, item, `${path}[${idx}]`); });
  } else if (value && typeof value === "object") {
    for (const key of schema.required || []) if (value[key] === undefined) throw new Error(`${path}.${key} 为必填参数。`);
    for (const [key, val] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error(`${path} 包含无效键名。`);
      if (schema.properties?.[key]) validateInput(schema.properties[key], val, `${path}.${key}`);
      else if (schema.additionalProperties === false) throw new Error(`${path}.${key} 是未知参数。`);
    }
  }
}

function validateToolInput(name, input) {
  const requiredText = (key) => { if (typeof input[key] !== "string" || !input[key].trim()) throw new Error(`${key} 不能为空。`); };
  for (const key of ["yearFrom", "yearTo"]) if (input[key] !== undefined && (input[key] < 1000 || input[key] > 9999)) throw new Error(`${key} 必须在1000至9999之间。`);
  if (input.yearFrom !== undefined && input.yearTo !== undefined && input.yearFrom > input.yearTo) throw new Error("起始年份不能晚于结束年份。");
  for (const key of ["sources", "defaultSources"]) if (input[key] && !input[key].length) throw new Error(`${key} 至少选择一个来源。`);
  if (["search_papers", "search_exa"].includes(name)) requiredText("query");
  if (["lookup_paper", "explore_related"].includes(name)) requiredText("id");
  if (name === "search_author" && ![input.query, input.authorId, input.fromPaper].some((v) => v?.trim())) throw new Error("请提供学者姓名、authorId 或 fromPaper。");
  if (name === "search_epmc" && ![input.query, input.id].some((v) => v?.trim())) throw new Error("请提供 Europe PMC 检索词或标识符。");
  if (name === "search_serper") {
    const mode = input.type || "scholar";
    if (mode === "webpage") {
      if (!input.url && !input.params?.url) throw new Error("webpage 需要 url。");
    } else if (!(input.query?.trim() || input.params?.q || (mode === "scholar" && (input.params?.cites || input.params?.cluster)))) {
      requiredText("query");
    }
  }
  if (name === "manage_runs" && input.operation === "search") requiredText("query");
  if (name === "save_config") {
    if (input.zoteroUrl?.trim()) validateZoteroUrl(input.zoteroUrl.trim());
    if (input.clearKeys?.some((key) => !CHANNEL_BY_FIELD.has(key))) throw new Error("clearKeys 只允许清空 API Key 或联系邮箱。");
    if (input.defaultSources?.some((source) => !["openalex", "semantic-scholar", "crossref"].includes(source))) throw new Error("defaultSources 含无效来源。");
  }
  if (name === "manage_basket") {
    if (input.readingNote !== undefined && (input.action !== "update_evidence" || input.readingNote.length > 4000)) {
      throw new Error("精读笔记仅支持 update_evidence，最多 4000 字。");
    }
    const isBatchAdd = input.action === "add" && Array.isArray(input.papers) && input.papers.length > 0;
    if (!isBatchAdd && ["add", "save_to_zotero", "enrich_abstract"].includes(input.action) && (!input.paper || typeof input.paper.title !== "string" || !input.paper.title.trim())) throw new Error("请提供有标题的论文数据。");
    if (["remove", "update_evidence", "set_note_tags"].includes(input.action)) {
      const key = String(input.paperKey || input.paper?.paper_key || "").trim();
      if (!key) throw new Error("paperKey 不能为空。");
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("paperKey 无效。");
    }
    for (const key of ["paperKey", "zoteroItemKey", "collectionKey"]) if (["__proto__", "prototype", "constructor"].includes(input[key])) throw new Error(`${key} 无效。`);
    if (["zoteroItemKey", "collectionKey"].some((key) => input[key] && !/^[23456789A-Z]{8}$/.test(input[key]))) throw new Error("Zotero 条目或分类 Key 格式无效。");
    for (const paper of [...(input.paper ? [input.paper] : []), ...(input.papers || [])]) {
      if (input.action === "add" && (typeof paper.title !== "string" || !paper.title.trim())) throw new Error("请提供有标题的论文数据。");
      if (["__proto__", "prototype", "constructor"].includes(paper.paper_key)) throw new Error("paper_key 无效。");
      for (const key of ["authors", "oa_locations", "provenance", "relations"]) if (paper[key] !== undefined && !Array.isArray(paper[key])) throw new Error(`paper.${key} 必须为数组。`);
      if (paper.identifiers) for (const ids of Object.values(paper.identifiers)) if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw new Error("paper.identifiers 必须使用字符串数组。");
    }
  }
  if (name === "read_run_file") requiredText("relativePath");
  if (name === "copy_clipboard") requiredText("text");
  if (name === "search_ai4scholar") {
    const m = input.mode || "s2-search";
    if (["s2-search", "s2-bulk", "s2-match", "s2-snippets", "s2-authors", "gs-search", "gs-profiles", "patents", "pubmed-search"].includes(m)) {
      if (!input.query?.trim() && !(m === "gs-search" && input.cites?.trim())) {
        requiredText("query");
      }
    } else if (["s2-detail", "s2-citations", "s2-references", "s2-author-papers", "gs-cite", "gs-author", "pubmed-detail", "pubmed-citations", "pubmed-related"].includes(m)) {
      if (!input.id?.trim() && !input.query?.trim()) {
        throw new Error(`模式 ${m} 需要提供 id 或 query 参数。`);
      }
    }
  }
  if (name === "ai4scholar_draw_and_cite") {
    const m = input.mode || "draw";
    if (m === "auto-cite") {
      requiredText("prompt");
      if (input.prompt.trim().length < 100 || input.prompt.trim().length > 10000) {
        throw new Error("Auto-Cite 待标注学术文本长度需在 100 至 10000 字符之间。");
      }
    } else {
      const act = input.drawAction || "smart";
      if (!["critic", "vectorize"].includes(act)) {
        requiredText("prompt");
      }
      if (["edit", "style", "compose", "iterate", "critic", "vectorize"].includes(act) && (!Array.isArray(input.images) || !input.images.some((x) => String(x || "").trim()))) {
        throw new Error(`绘图操作 ${act} 需要至少提供一张参考图片（images）。`);
      }
    }
  }
  if (name === "search_sciverse") {
    const m = input.mode || "meta-search";
    if (m === "semantic-search") {
      requiredText("query");
    } else if (m === "content") {
      if (![input.docId, input.id, input.query].some((v) => v?.trim())) {
        throw new Error("SciVerse content 模式需要提供 docId、id 或 query 参数。");
      }
    } else if (m === "resource") {
      if (![input.fileName, input.query].some((v) => v?.trim())) {
        throw new Error("SciVerse resource 模式需要提供 fileName 参数。");
      }
    } else if (m === "relations") {
      if (![input.id, input.query].some((v) => v?.trim())) {
        throw new Error("SciVerse relations 模式需要提供 id (unique_id / DOI) 或 query 参数。");
      }
    } else if (["schema-materials", "schema-citations", "schema-in-paper"].includes(m)) {
      if (![input.schemaId, input.id, input.query].some((v) => v?.trim()) && !(Array.isArray(input.schemaIds) && input.schemaIds.length > 0)) {
        throw new Error(`SciVerse ${m} 模式需要提供 schemaId、id 或 query 参数。`);
      }
    }
  }
  if (name === "list_zotero_pdf_items" && input.collectionKey && !/^[23456789A-Z]{8}$/.test(String(input.collectionKey).trim())) {
    throw new Error("Zotero 分类 Key 格式无效。");
  }
  if (name === "run_doc2md") {
    const mode = input.mode || "research";
    const engine = input.ocrEngine || "mineru";
    if (engine === "existing_raw") {
      requiredText("existingRawDir");
    } else if (mode === "slides") {
      if (!input.pdfPath?.trim() && !input.pptxPath?.trim()) {
        throw new Error("课件解析模式需要提供 pdfPath 或 pptxPath。");
      }
    } else {
      requiredText("pdfPath");
    }
  }
  if (name === "manage_doc2md") {
    const act = input.action || "status";
    if (["excerpt", "resume", "rebuild", "delete"].includes(act)) {
      requiredText("jobId");
    }
    if (["validate", "preview"].includes(act) && !input.jobId?.trim() && !input.outDir?.trim()) {
      throw new Error(`操作 ${act} 需要提供 jobId 或 outDir。`);
    }
  }
}

export { validateInput, validateToolInput };
