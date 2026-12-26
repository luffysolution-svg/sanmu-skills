import { basename, join } from "node:path";
import { computePaperKey, normalizeGraphNodeId } from "./paper-identity.mjs";
import { createEnrichContext, enrichPapersList } from "./papers-enrichment.mjs";
import { RUNS_DIR } from "./runtime-context.mjs";
import { readJsonSafe } from "./storage.mjs";

function buildRelationshipGraph(activeBundle, recentRuns, basket, state, zoteroMatches = {}, sharedCtx = null) {
  const ctx = sharedCtx || createEnrichContext(state);
  const nodeMap = new Map();
  const aliasToNodeId = new Map();
  const nodeSourcesMap = new Map();
  const edges = [];
  const edgeKeys = new Set();

  const recordNodeSource = (nodeId, sourceKey) => {
    if (!nodeId || !sourceKey) return;
    if (!nodeSourcesMap.has(nodeId)) nodeSourcesMap.set(nodeId, new Set());
    nodeSourcesMap.get(nodeId).add(String(sourceKey));
  };

  const registerAliases = (nodeId, paper) => {
    aliasToNodeId.set(nodeId, nodeId);
    const ids = paper?.identifiers || {};
    for (const d of ids.doi || []) aliasToNodeId.set(`doi:${String(d).toLowerCase()}`, nodeId);
    for (const oa of ids.openalex || []) {
      const clean = String(oa).replace(/^https?:\/\/openalex\.org\//i, "").toUpperCase();
      aliasToNodeId.set(`openalex:${clean}`, nodeId);
    }
    for (const s2 of ids.semantic_scholar || []) {
      aliasToNodeId.set(`s2:${String(s2).toLowerCase()}`, nodeId);
    }
    if (paper?.resolvable_seed_id) {
      aliasToNodeId.set(normalizeGraphNodeId(paper.resolvable_seed_id), nodeId);
    }
  };

  const upsertPaperNode = (paper, role = "search_hit", priority = 1, sourceTag = "") => {
    if (!paper) return null;
    const rawKey = paper.paper_key || computePaperKey(paper);
    if (paper.handoff_stage === "excluded" || state?.evidenceMap?.[rawKey]?.stage === "excluded") {
      return null;
    }
    const normKey = normalizeGraphNodeId(rawKey);
    const existingId =
      aliasToNodeId.get(normKey) ||
      (paper.identifiers?.doi?.[0] ? aliasToNodeId.get(`doi:${String(paper.identifiers.doi[0]).toLowerCase()}`) : null) ||
      normKey;

    const firstAuthor = paper.authors?.[0]?.name || "Unknown";
    const shortAuthor = firstAuthor.split(/\s+/).pop() || firstAuthor.slice(0, 8);
    const shortLabel = `${shortAuthor}${paper.year ? ` (${paper.year})` : ""}`;
    const normalizedPaper = { ...paper, paper_key: rawKey };

    if (nodeMap.has(existingId)) {
      const existing = nodeMap.get(existingId);
      if (priority > existing.priority) {
        existing.role = role;
        existing.priority = priority;
      }
      const existingIsStub =
        !existing.paper?.title ||
        String(existing.paper.title).startsWith("种子文献 (") ||
        existing.firstAuthor === "Seed Paper" ||
        existing.firstAuthor === "Unknown";
      const incomingIsReal =
        Boolean(normalizedPaper.title && !String(normalizedPaper.title).startsWith("种子文献 ("));

      if (existingIsStub && incomingIsReal) {
        existing.title = normalizedPaper.title;
        existing.shortLabel = shortLabel;
        existing.year = normalizedPaper.year || existing.year;
        existing.journal = normalizedPaper.journal || normalizedPaper.venue || existing.journal;
        existing.firstAuthor = firstAuthor;
        existing.citationCount = normalizedPaper.citation_count ?? existing.citationCount;
        existing.paper = {
          ...existing.paper,
          ...normalizedPaper,
          in_basket: Boolean(existing.inBasket || normalizedPaper.in_basket),
          zotero_match: normalizedPaper.zotero_match || existing.paper?.zotero_match || null,
          local_pdf_path: normalizedPaper.local_pdf_path || existing.paper?.local_pdf_path || null
        };
      } else {
        existing.paper = {
          ...normalizedPaper,
          ...existing.paper,
          paper_key: existing.paper?.paper_key || rawKey,
          abstract: existing.paper?.abstract || normalizedPaper.abstract || null,
          abstract_available: Boolean(existing.paper?.abstract || normalizedPaper.abstract),
          tldr: existing.paper?.tldr || normalizedPaper.tldr || null,
          journal: existing.paper?.journal || normalizedPaper.journal || "",
          venue: existing.paper?.venue || normalizedPaper.venue || "",
          authors: existing.paper?.authors?.length ? existing.paper.authors : normalizedPaper.authors || [],
          clickable_links: existing.paper?.clickable_links?.length ? existing.paper.clickable_links : normalizedPaper.clickable_links || [],
          candidate_pdf_urls: existing.paper?.candidate_pdf_urls?.length ? existing.paper.candidate_pdf_urls : normalizedPaper.candidate_pdf_urls || [],
          primary_pdf_url: existing.paper?.primary_pdf_url || normalizedPaper.primary_pdf_url || null,
          oa_locations: existing.paper?.oa_locations?.length ? existing.paper.oa_locations : normalizedPaper.oa_locations || [],
          in_basket: Boolean(existing.inBasket || normalizedPaper.in_basket),
          zotero_match: existing.paper?.zotero_match || normalizedPaper.zotero_match || null,
          local_pdf_path: existing.paper?.local_pdf_path || normalizedPaper.local_pdf_path || null
        };
      }
      if (normalizedPaper.in_basket) existing.inBasket = true;
      if (normalizedPaper.zotero_match?.matched) existing.inZotero = true;
      if (normalizedPaper.local_pdf_path) existing.hasPdf = true;
      registerAliases(existingId, existing.paper);
      if (sourceTag) recordNodeSource(existingId, sourceTag);
      return existingId;
    }

    if (nodeMap.size >= 80) return null;

    const node = {
      id: existingId,
      paperKey: rawKey,
      seedId: normalizedPaper.resolvable_seed_id || normalizedPaper.identifiers?.doi?.[0] || "",
      title: normalizedPaper.title || existingId,
      shortLabel,
      year: normalizedPaper.year || null,
      journal: normalizedPaper.journal || normalizedPaper.venue || "",
      firstAuthor,
      citationCount: normalizedPaper.citation_count ?? 0,
      role,
      priority,
      inBasket: Boolean(normalizedPaper.in_basket),
      inZotero: Boolean(normalizedPaper.zotero_match?.matched || zoteroMatches[rawKey]?.matched),
      hasPdf: Boolean(normalizedPaper.local_pdf_path),
      paper: normalizedPaper
    };
    nodeMap.set(existingId, node);
    registerAliases(existingId, normalizedPaper);
    if (sourceTag) recordNodeSource(existingId, sourceTag);
    return existingId;
  };

  const addEdge = (source, target, type, label = "") => {
    if (!source || !target || source === target) return;
    if (!nodeMap.has(source) || !nodeMap.has(target)) return;
    const directedKey = type === "cites" ? `${source}->${target}:${type}` : [source, target].sort().join("<->") + `:${type}`;
    if (edgeKeys.has(directedKey)) return;
    edgeKeys.add(directedKey);
    edges.push({ source, target, type, label });
  };

  // Pre-scan recent lookup/search runs and basket to build a lookup table of known seed papers
  const knownSeedPapers = new Map();
  for (const bp of basket || []) {
    const k = normalizeGraphNodeId(bp.paper_key || computePaperKey(bp));
    knownSeedPapers.set(k, bp);
    if (bp.identifiers?.doi?.[0]) knownSeedPapers.set(`doi:${String(bp.identifiers.doi[0]).toLowerCase()}`, bp);
  }
  for (const rMeta of (recentRuns || []).slice(0, 15)) {
    const rPapers = readJsonSafe(join(RUNS_DIR, basename(rMeta.runId), "papers.json"), []);
    if (Array.isArray(rPapers)) {
      const enriched = enrichPapersList(rPapers.slice(0, 15), state, zoteroMatches, null, ctx);
      for (const ep of enriched) {
        const k = normalizeGraphNodeId(ep.paper_key);
        if (!knownSeedPapers.has(k)) knownSeedPapers.set(k, ep);
        for (const d of ep.identifiers?.doi || []) {
          const dk = `doi:${String(d).toLowerCase()}`;
          if (!knownSeedPapers.has(dk)) knownSeedPapers.set(dk, ep);
        }
      }
    }
  }

  let centerNodeId = null;

  // 1. Populate from activeBundle
  if (activeBundle) {
    const cmd = activeBundle.run?.command || activeBundle.run?.action || "search";
    const q = activeBundle.run?.query || {};
    const activeRunTag = `run:${activeBundle.runId || "active"}`;
    const activePapers =
      activeBundle.papers?.length > 0
        ? activeBundle.papers
        : (activeBundle.results || []).map((r) => r.candidate_paper).filter(Boolean);

    if (cmd === "related" && q.id) {
      const normSeed = normalizeGraphNodeId(q.id);
      const knownSeed =
        knownSeedPapers.get(normSeed) ||
        knownSeedPapers.get(`doi:${String(q.id).toLowerCase()}`) || {
          title: `种子文献 (${q.id})`,
          year: null,
          identifiers: q.id.startsWith("10.") ? { doi: [q.id.toLowerCase()] } : {},
          authors: [{ name: "Seed Paper" }],
          resolvable_seed_id: q.id,
          paper_key: normSeed
        };
      centerNodeId = upsertPaperNode(knownSeed, "seed", 10, `seed:${normSeed}`);
    }

    for (const p of activePapers) {
      const allRels = (p.relations || []).filter((r) => r && ["references", "citations", "recommendations"].includes(r.type));
      const rel = allRels[0] || null;
      const role =
        rel?.type === "references"
          ? "reference"
          : rel?.type === "citations"
            ? "citation"
            : rel?.type === "recommendations"
              ? "recommendation"
              : cmd === "lookup"
                ? "seed"
                : "search_hit";
      const prio = role === "seed" ? 10 : rel ? 5 : 2;
      const nid = upsertPaperNode(p, role, prio, activeRunTag);
      if (!centerNodeId && role === "seed") centerNodeId = nid;

      for (const rItem of allRels) {
        if (!nid || !rItem?.seed) continue;
        const seedNorm = normalizeGraphNodeId(rItem.seed);
        let seedNodeId = aliasToNodeId.get(seedNorm);
        if (!seedNodeId) {
          seedNodeId = upsertPaperNode(
            knownSeedPapers.get(seedNorm) || {
              title: `种子文献 (${rItem.seed})`,
              year: null,
              identifiers: String(rItem.seed).startsWith("10.") ? { doi: [String(rItem.seed).toLowerCase()] } : {},
              authors: [{ name: "Seed Paper" }],
              resolvable_seed_id: rItem.seed,
              paper_key: seedNorm
            },
            "seed",
            9,
            `seed:${seedNorm}`
          );
        }
        if (seedNodeId) {
          recordNodeSource(nid, `seed:${seedNodeId}`);
          if (rItem.type === "references") {
            addEdge(seedNodeId, nid, "cites", "引用参考文献");
          } else if (rItem.type === "citations") {
            addEdge(nid, seedNodeId, "cites", "施引");
          } else if (rItem.type === "recommendations") {
            addEdge(seedNodeId, nid, "similar", "相似推荐");
          }
        }
      }
    }
  }

  // 2. Also include other related runs that share the same seed (or multi-hop seeds / bridge papers) so references + citations + recommendations appear together!
  const relatedRuns = (recentRuns || [])
    .slice(0, 15)
    .filter((rMeta) => rMeta.runId !== activeBundle?.runId && rMeta.action === "related" && rMeta.query?.id);
  const integratedRunIds = new Set();
  for (let pass = 0; pass < 3; pass++) {
    let addedInPass = false;
    for (const rMeta of relatedRuns) {
      if (integratedRunIds.has(rMeta.runId)) continue;
      const qId = rMeta.query.id;
      const normSeed = normalizeGraphNodeId(qId);
      const matchedSeedNodeId = aliasToNodeId.get(normSeed);
      const rPapersRaw = readJsonSafe(join(RUNS_DIR, basename(rMeta.runId), "papers.json"), []);
      const sharesBridgePaper =
        !matchedSeedNodeId &&
        nodeMap.size > 0 &&
        Array.isArray(rPapersRaw) &&
        rPapersRaw.slice(0, 12).some((rp) => {
          const pk = normalizeGraphNodeId(rp?.paper_key || computePaperKey(rp));
          const doiKey = rp?.identifiers?.doi?.[0] ? `doi:${String(rp.identifiers.doi[0]).toLowerCase()}` : "";
          return (pk && aliasToNodeId.has(pk)) || (doiKey && aliasToNodeId.has(doiKey));
        });
      if (!matchedSeedNodeId && !sharesBridgePaper && nodeMap.size > 0) continue;

      integratedRunIds.add(rMeta.runId);
      addedInPass = true;
      const seedNid =
        matchedSeedNodeId ||
        upsertPaperNode(
          knownSeedPapers.get(normSeed) || {
            title: `种子文献 (${qId})`,
            year: null,
            identifiers: qId.startsWith("10.") ? { doi: [qId.toLowerCase()] } : {},
            authors: [{ name: "Seed Paper" }],
            resolvable_seed_id: qId,
            paper_key: normSeed
          },
          "seed",
          9,
          `seed:${normSeed}`
        );
      if (!centerNodeId) centerNodeId = seedNid;

      const rPapers = enrichPapersList((Array.isArray(rPapersRaw) ? rPapersRaw : []).slice(0, 12), state, zoteroMatches, null, ctx);
      for (const p of rPapers) {
        const relType = rMeta.query?.relation || "references";
        const role =
          relType === "references"
            ? "reference"
            : relType === "citations"
              ? "citation"
              : "recommendation";
        const nid = upsertPaperNode(p, role, 4, `run:${rMeta.runId}`);
        if (nid && seedNid) {
          recordNodeSource(nid, `seed:${seedNid}`);
          if (relType === "references") addEdge(seedNid, nid, "cites", "引用参考文献");
          else if (relType === "citations") addEdge(nid, seedNid, "cites", "施引");
          else addEdge(seedNid, nid, "similar", "相似推荐");
        }
      }
    }
    if (!addedInPass) break;
  }

  // 3. Include basket items if space remains
  for (const bp of basket || []) {
    upsertPaperNode(bp, "basket", 3, "basket");
  }

  // 4. Compute Co-Author Edges across all nodes in the graph!
  const authorToNodes = new Map();
  for (const node of nodeMap.values()) {
    for (const a of node.paper?.authors || []) {
      const oaId = a.identifiers?.openalex?.[0];
      const s2Id = a.identifiers?.semantic_scholar?.[0];
      const orc = a.identifiers?.orcid?.[0];
      const cleanName = String(a.name || "").trim();
      if (!cleanName || cleanName === "Unknown" || cleanName === "Seed Paper") continue;
      const authorKey = oaId
        ? `oa:${oaId}`
        : orc
          ? `orcid:${orc}`
          : s2Id
            ? `s2:${s2Id}`
            : cleanName.length >= 5
              ? `name:${cleanName.toLowerCase()}`
              : null;
      if (!authorKey) continue;
      if (!authorToNodes.has(authorKey)) {
        authorToNodes.set(authorKey, { name: cleanName, nodeIds: new Set() });
      }
      authorToNodes.get(authorKey).nodeIds.add(node.id);
    }
  }

  for (const { name, nodeIds } of authorToNodes.values()) {
    const arr = [...nodeIds];
    if (arr.length < 2 || arr.length > 10) continue;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        addEdge(arr[i], arr[j], "coauthor", `共同作者: ${name}`);
      }
    }
  }

  // 5. Compute topological intelligence metrics: inDegree, outDegree, connectedSourcesCount, isBridgeNode, isCoCitedHub
  const inDegreeMap = new Map();
  const outDegreeMap = new Map();
  const neighborSetMap = new Map();
  const connectedSeedsMap = new Map();
  for (const nid of nodeMap.keys()) {
    inDegreeMap.set(nid, 0);
    outDegreeMap.set(nid, 0);
    neighborSetMap.set(nid, new Set());
    connectedSeedsMap.set(nid, new Set());
  }
  for (const e of edges) {
    neighborSetMap.get(e.source)?.add(e.target);
    neighborSetMap.get(e.target)?.add(e.source);
    const sNode = nodeMap.get(e.source);
    const tNode = nodeMap.get(e.target);
    if (sNode?.role === "seed") connectedSeedsMap.get(e.target)?.add(e.source);
    if (tNode?.role === "seed") connectedSeedsMap.get(e.source)?.add(e.target);
    if (e.type === "cites") {
      outDegreeMap.set(e.source, (outDegreeMap.get(e.source) || 0) + 1);
      inDegreeMap.set(e.target, (inDegreeMap.get(e.target) || 0) + 1);
    }
  }

  const activePaperKeys = new Set([
    ...((activeBundle?.papers || []).map((p) => p.paper_key)),
    ...((basket || []).map((p) => p.paper_key))
  ]);
  const slimGraphPaper = (p) => {
    if (!p || typeof p !== "object") return p;
    const { versions, conflicts, provenance, relations, comment_corrections, ...rest } = p;
    const isAlreadyInActiveOrBasket = activePaperKeys.has(p.paper_key);
    return {
      ...rest,
      ...(isAlreadyInActiveOrBasket && typeof rest.abstract === "string" && rest.abstract.length > 360
        ? { abstract: rest.abstract.slice(0, 360) + "..." }
        : {})
    };
  };
  const nodes = [...nodeMap.values()].map((n) => {
    const inDegree = inDegreeMap.get(n.id) || 0;
    const outDegree = outDegreeMap.get(n.id) || 0;
    const totalDegree = neighborSetMap.get(n.id)?.size || 0;
    const seedConns = connectedSeedsMap.get(n.id)?.size || 0;
    const rawSources = nodeSourcesMap.get(n.id)?.size || 0;
    const connectedSourcesCount = seedConns > 0 ? seedConns : rawSources;
    const isCoCitedHub = inDegree >= 2;
    const isBridgeNode = Boolean(
      n.role !== "seed" &&
        (seedConns >= 2 || (connectedSourcesCount >= 2 && totalDegree >= 2) || (inDegree >= 1 && outDegree >= 1 && totalDegree >= 3))
    );
    return {
      ...n,
      inDegree,
      outDegree,
      totalDegree,
      connectedSourcesCount,
      isBridgeNode,
      isCoCitedHub,
      paper: slimGraphPaper(n.paper)
    };
  });
  return {
    centerNodeId: centerNodeId || nodes[0]?.id || null,
    nodes,
    edges,
    counts: {
      nodes: nodes.length,
      citesEdges: edges.filter((e) => e.type === "cites").length,
      similarEdges: edges.filter((e) => e.type === "similar").length,
      coauthorEdges: edges.filter((e) => e.type === "coauthor").length,
      bridgeNodes: nodes.filter((n) => n.isBridgeNode).length,
      coCitedHubs: nodes.filter((n) => n.isCoCitedHub).length
    }
  };
}

export { buildRelationshipGraph };
