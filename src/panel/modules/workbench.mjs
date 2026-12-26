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
    keys: ["Focus search", "Next / previous paper", "Toggle bookmark", "Open paper", "Close current layer", "Show shortcuts"]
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
