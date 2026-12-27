// @ts-check
export const languages = {
  zh: {
    nav: ["检索", "结果", "图谱", "收藏", "历史", "解析", "设置"],
    help: "键盘快捷键", close: "关闭", search: "输入关键词、DOI 或论文编号",
    history: "跨批次查标题、DOI、作者、标签或批注", submit: "查找", clear: "清除",
    keys: ["聚焦检索", "下一篇 / 上一篇", "收藏或移出收藏", "打开论文详情", "关闭当前层", "快捷键帮助"]
  },
  en: {
    nav: ["Find", "Hits", "Map", "Saved", "Past", "PDF", "Prefs"],
    help: "Keyboard shortcuts", close: "Close", search: "Keywords, DOI or paper ID",
    history: "Search titles, DOIs, authors, tags or notes", submit: "Find", clear: "Clear",
    keys: ["Focus search", "Next / previous paper", "Toggle bookmark", "Open paper", "Close current layer", "Show shortcuts"],
    ids: {
      configTitle: "Settings",
      btnCloseConfig: "Back",
      btnSaveConfig: "Save changes",
      btnTestZoteroConn: "Test",
      btnGlobalUndoZotero: "Undo last import",
      btnPickGlobalSaveDir: "Browse",
      btnOpenSaveDir: "Open",
      btnPickDoc2mdSubdir: "Browse",
      configPathHelp: "Use a workspace-relative path or an absolute local path.",
      btnSaveDefaultSearchPrefs: "Save defaults",
      btnExportBackup: "Export backup",
      btnImportBackup: "Restore backup",
      btnCheckStorage: "Check cache",
      btnPruneRuns: "Prune old runs (keep 35)",
      btnRunDoctorInCfg: "Diagnostics",
      showShortcuts: "Shortcuts",
      copyDiagnostics: "Copy diagnostics",
      btnClearSavedKeys: "Clear saved keys",
      currentMode: "Topic Search",
      filterToggle: "Filters",
      btnAskAiTranslateSearch: "Translate & search",
      btnSwitchExaForZh: "Search Chinese via Exa",
      btnGetExtKeyLink: "Get key ↗",
      btnJumpConfigFromSerper: "Configure key",
      btnExecExtSearch: "Search",
      btnExecAuthor: "Find author & works",
      btnExecEpmc: "Search",
      btnPickStudioRefImage: "Pick image",
      btnExecStudio: "Run Studio",
      graphLegendToggle: "Legend",
      graphFilterState: "Filters",
      btnExportGraphSvg: "Export SVG",
      btnResetGraphZoom: "Reset",
      basketHeadingLabel: "Saved Papers",
      basketCiteToggle: "Cite",
      basketManageToggle: "Manage",
      btnCopyCitation: "Copy all",
      basketTagScopeLabel: "Active topic tag only",
      btnBatchSaveBasketToZotero: "Save to Zotero",
      btnSendBasketToChat: "Compare in chat",
      btnExportBasketBib: "Export .bib",
      btnExportBasketRis: "Export .ris",
      btnExportBasketCsv: "Export .csv",
      btnExportBasketMd: "Export .md",
      btnClearBasket: "Clear saved",
      runsManageToggle: "Manage",
      btnMergeSelectedRuns: "Merge",
      btnDiffSelectedRuns: "Diff two runs",
      btnDeleteSelectedRuns: "Delete selected",
      btnClearAllRuns: "Clear all history",
      parseHeading: "Document Parsing",
      btnPickDoc2mdBatchFiles: "Batch parse",
      btnDoc2mdDoctor: "Diagnostics",
      btnLoadZoteroPdfs: "Find PDFs",
      btnClearDoc2mdMeta: "Clear metadata",
      btnPickDoc2mdRawDir: "Browse",
      btnPickDoc2mdMainFile: "Browse file",
      btnPickDoc2mdSiFile: "Pick PDF",
      btnClearDoc2mdSiFile: "Remove",
      btnPickDoc2mdPptxFile: "Pick PPTX",
      btnPickDoc2mdChaptersJson: "Pick JSON",
      btnPickDoc2mdSaveDir: "Browse",
      btnOpenDoc2mdSaveDir: "Open",
      btnJumpConfigFromDoc2md: "Set Token",
      btnSwitchLocalFastEngine: "Use local engine",
      btnExecDoc2md: "Convert to Markdown",
      doc2mdHistoryHeading: "Parse History",
      btnRefreshDoc2mdJobs: "Refresh",
      btnClearDoc2mdJobs: "Clear finished",
      btnBackToList: "Back to list",
      confirmActionCancel: "Cancel"
    },
    placeholders: {
      qSearchYearFrom: "e.g. 2021",
      qSearchYearTo: "e.g. 2026",
      qExtQuery: "e.g. single atom NiO carbon nitride photocatalytic hydrogen",
      qExtYearFrom: "e.g. 2021",
      qExtYearTo: "e.g. 2026",
      qAuthorName: "e.g. Tian Xie",
      qAuthorTopic: "e.g. photocatalysis",
      qAuthorFromPaper: "Paper DOI",
      qAuthorId: "Optional, e.g. A5047449616",
      qAuthorYearFrom: "Optional",
      qEpmcQuery: "e.g. PMC12710600 or DOI",
      qStudioPrompt: "Describe the figure or paste text for citation matching",
      qStudioRefImage: "PNG or JPG URL / path",
      qStudioCiteField: "e.g. materials science",
      doc2mdZoteroQueryInput: "Title, author, year or DOI",
      doc2mdMainFileInput: "Paste local file path",
      doc2mdSiFileInput: "Supplementary PDF path",
      doc2mdSaveDirInput: "Workspace relative or absolute path",
      doc2mdFolderNameInput: "Auto-named from paper metadata"
    },
    selectors: [
      [".rail-name", "Sanmu Scholar"],
      [".wordmark h1", "Literature Search"],
      ["#tab-runs .shelf-heading h2", "Search History"],
      ['#searchModeBar [data-mode="search"]', "Topic Search"],
      ['#searchModeBar [data-mode="serper"]', "Extended Search"],
      ['#searchModeBar [data-mode="author"]', "Author Works"],
      ['#searchModeBar [data-mode="epmc"]', "Fulltext & SI"],
      ['#searchModeBar [data-mode="ai4s-studio"]', "Draw & Auto-Cite"],
      ['.graph-layout-btn[data-layout="force"]', "Network"],
      ['.graph-layout-btn[data-layout="timeline"]', "Timeline"],
      ['#doc2mdSourceBar [data-src="local"]', "Local file"],
      ['#doc2mdSourceBar [data-src="papers"]', "Downloaded"],
      ['.doc2md-quick-dir-chip[data-dir="__default__"]', "Default"],
      ['.doc2md-quick-dir-chip[data-dir="sanmu-library/papers"]', "Papers"],
      ['.doc2md-quick-dir-chip[data-dir="sanmu-library/slides"]', "Slides"],
      ['.doc2md-quick-dir-chip[data-dir="sanmu-library/books"]', "Books"],
      ['label[for="qTopicSort"]', "Sort by"],
      ['label[for="qSearchYearFrom"]', "Year from"],
      ['label[for="qSearchYearTo"]', "Year to"],
      ['label[for="qSearchLimit"]', "Per-source limit (1-20)"],
      ['label[for="qExtChannel"]', "Provider"],
      ['label[for="qExtQuery"]', "Query"],
      ['label[for="qExtYearFrom"]', "Year from"],
      ['label[for="qExtYearTo"]', "Year to"],
      ['label[for="qExtLimit"]', "Result limit"],
      ['label[for="qAuthorName"]', "Author name"],
      ['label[for="qAuthorProvider"]', "Provider"],
      ['label[for="qAuthorTopic"]', "Research topic"],
      ['label[for="qAuthorSort"]', "Sort works"],
      ['label[for="qAuthorLimit"]', "Max results"],
      ['label[for="qEpmcQuery"]', "Query, DOI, PMCID or PMID"],
      ['label[for="qEpmcSort"]', "Sort by"],
      ['label[for="qEpmcLimit"]', "Result limit"],
      ['label[for="qStudioToolMode"]', "AI4Scholar tool"],
      ['label[for="qStudioRefImage"]', "Reference image URL or local path"],
      ['label[for="doc2mdModeSelect"]', "Document type"],
      ['label[for="doc2mdEngineSelect"]', "Parser engine"],
      ['label[for="doc2mdLangSelect"]', "OCR language"],
      ['label[for="doc2mdReadingOrderSelect"]', "Reading order"],
      ['label[for="doc2mdSaveDirInput"]', "Save directory"],
      ['label[for="doc2mdFolderNameInput"]', "Subfolder name"],
      ['label[for="globalZoteroColSelect"]', "Import target collection"],
      ['label[for="cfgZoteroUrl"]', "Local Zotero URL"],
      ['label[for="globalSaveDirInput"]', "PDF & SI folder"],
      ['label[for="cfgDoc2mdSubdirInput"]', "Parsed Markdown folder"],
      ['label[for="cfgDefaultLimit"]', "Default per-source limit (1-20)"]
    ]
  }
};

const colors = ["var(--purple)", "var(--info)", "var(--success)", "var(--warning)", "var(--text-secondary)"];
export const groups = {
  year: ["2025 年起", "2020–2024", "2010–2019", "2010 年前", "年份未知"],
  quartile: ["Q1", "Q2", "Q3", "Q4", "分区未知"],
  saved: ["已收藏", "未收藏"]
};

/** @param {string} mode */
export function legend(mode) {
  const labels = mode === "year" ? groups.year : mode === "quartile" ? groups.quartile : mode === "saved" ? groups.saved : [];
  return labels.map((label, i) => ({ label, color: colors[i] }));
}

/** @param {string} mode @param {{inBasket?:boolean,year?:number,paper?:{year?:number,venue_rank?:{jcr?:string,badges?:string[]}}}} node */
export function groupIndex(mode, node) {
  if (mode === "saved") return node.inBasket ? 0 : 1;
  if (mode === "year") {
    const y = Number(node.year || node.paper?.year);
    return !Number.isFinite(y) || y <= 0 ? 4 : y >= 2025 ? 0 : y >= 2020 ? 1 : y >= 2010 ? 2 : 3;
  }
  if (mode !== "quartile") return -1;
  const rank = node.paper?.venue_rank;
  const match = /Q([1-4])\b/i.exec([rank?.jcr, ...(rank?.badges || [])].join(" "));
  return match ? Number(match[1]) - 1 : 4;
}

/** @param {KeyboardEvent} e */
export function command(e) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return "";
  const el = /** @type {HTMLElement|null} */ (e.target);
  if (el?.isContentEditable || el?.closest?.("input, textarea, select, [role=textbox]")) return "";
  if (e.shiftKey && e.key !== "?") return "";
  if (e.repeat && !["j", "k"].includes(e.key)) return "";
  return e.key;
}
