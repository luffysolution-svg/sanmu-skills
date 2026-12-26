import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { computePaperKey } from "./paper-identity.mjs";
import { RUNS_DIR } from "./runtime-context.mjs";
import { loadState } from "./state.mjs";
import { fileStatSignature, isWithin, readJsonSafe, resolveRunDir } from "./storage.mjs";

// Only cache compact records. Join annotations from current state at query time.
const batches = new Map();
function fold(value) {
  return String(value).normalize("NFKC").toLowerCase();
}

function indexBatch(id) {
  const root = realpathSync(resolveRunDir(id));
  const path = join(root, "papers.json");
  if (!existsSync(path) || !isWithin(root, realpathSync(path))) return [];
  const sig = fileStatSignature(path);
  if (batches.get(id)?.sig === sig) return batches.get(id).rows;
  const papers = readJsonSafe(path, []);
  if (!Array.isArray(papers)) return [];
  const rows = [];
  for (const paper of papers) {
    if (!paper?.title || typeof paper.title !== "string") continue;
    const key = paper.paper_key || computePaperKey(paper);
    const authors = Array.isArray(paper.authors) ? paper.authors.map(a => a?.name || "").join(" ") : "";
    const doi = paper.identifiers?.doi?.[0] || "";
    rows.push({ key, title: paper.title, year: paper.year, runId: id,
      terms: fold([paper.title, authors, doi, paper.year].join(" ")),
      tags: paper.user_tags, note: paper.user_note });
  }
  batches.set(id, { sig, rows });
  return rows;
}

function searchHistory(query, offset = 0) {
  if (!query?.trim() || query.length > 256) throw new Error("请输入 1 至 256 字的检索词。");
  const words = fold(query).trim().split(/\s+/);
  const evidence = loadState().evidenceMap || {};
  const ids = new Set(existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith(".")).map(e => e.name).sort().reverse() : []);
  for (const id of batches.keys()) if (!ids.has(id)) batches.delete(id);
  const matches = new Map();
  for (const id of ids) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id)) continue;
    let rows;
    try { rows = indexBatch(id); } catch { continue; } // Another host may remove a batch.
    for (const row of rows) {
      if (matches.has(row.key)) continue;
      const ev = evidence[row.key] || {};
      const tags = ev.user_tags ?? row.tags;
      const note = ev.user_note ?? row.note;
      const text = row.terms + " " + fold([tags, note, ev.readingNote].join(" "));
      if (words.every(word => text.includes(word))) {
        const { title, key, year, runId } = row;
        matches.set(key, { title, key, year, runId, tags: Array.isArray(tags) ? tags : [], note: String(note || "").slice(0, 120) });
      }
    }
  }
  return { total: matches.size, offset, items: [...matches.values()].slice(offset, offset + 30) };
}

export { searchHistory };
