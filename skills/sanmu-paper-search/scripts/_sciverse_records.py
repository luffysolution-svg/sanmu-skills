"""SciVerse metadata, semantic hits and Paper Schema records."""
from __future__ import annotations
import math
import re
from _core import (doi, ids, location, record, unique)
from _providers import plain_text


def _normalize_authors(raw_authors, raw_affiliations=None):
    authors = []
    seen_names = set()
    aff_map = {}
    if isinstance(raw_affiliations, list):
        for entry in raw_affiliations:
            if isinstance(entry, dict) and entry.get("name"):
                affs = [plain_text(x) for x in (entry.get("affiliations") or []) if plain_text(x)]
                if affs:
                    aff_map[str(entry["name"]).strip().casefold()] = affs
    for item in raw_authors or []:
        name = ""
        orcid_val = None
        affs = []
        if isinstance(item, str):
            name = plain_text(item) or ""
        elif isinstance(item, dict):
            name = plain_text(item.get("name") or item.get("display_name")) or ""
            orcid_val = item.get("orcid")
            if isinstance(item.get("affiliations"), list):
                affs = [plain_text(x) for x in item["affiliations"] if plain_text(x)]
        if not name:
            continue
        key = name.casefold()
        if key in seen_names:
            continue
        seen_names.add(key)
        if not affs and key in aff_map:
            affs = aff_map[key]
        authors.append({
            "name": name,
            "identifiers": ids(orcid=orcid_val),
            "affiliations": unique(affs),
        })
    return authors


def _extract_arxiv_id(doi_val, unique_id_val=None, schema_id_val=None):
    for candidate in (doi_val, unique_id_val, schema_id_val):
        text = str(candidate or "").strip()
        m_doi = re.search(r"10\.48550/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)", text, re.I)
        if m_doi:
            return m_doi.group(1)
        m_sid = re.match(r"^(\d{4}\.\d{4,5}(?:v\d+)?)-[0-9a-f]{8,}$", text, re.I)
        if m_sid:
            return m_sid.group(1)
    return None


def normalize_sciverse_meta_paper(item):
    if not isinstance(item, dict):
        return None
    title = plain_text(item.get("title")) or ""
    unique_id = str(item.get("unique_id") or "").strip()
    doc_id = str(item.get("doc_id") or "").strip()
    raw_doi = item.get("doi")
    if not raw_doi and unique_id.lower().startswith("paper:10."):
        raw_doi = unique_id.split(":", 1)[1]
    clean_doi = doi(raw_doi)
    arxiv_id = _extract_arxiv_id(clean_doi or raw_doi, unique_id)

    year = item.get("publication_published_year")
    if not isinstance(year, int):
        m_yr = re.match(r"^(\d{4})", str(item.get("publication_published_date") or ""))
        year = int(m_yr.group(1)) if m_yr else None

    authors = _normalize_authors(item.get("author"))
    abstract = plain_text(item.get("abstract"))
    venue = plain_text(item.get("publication_venue_name_unified"))

    oa_locs = []
    is_oa_raw = item.get("access_is_oa")
    is_oa = True if str(is_oa_raw).lower() == "true" or is_oa_raw is True else (False if str(is_oa_raw).lower() == "false" or is_oa_raw is False else None)
    lic = item.get("access_license")
    oa_url = str(item.get("access_oa_url") or "").strip()
    if oa_url.startswith(("http://", "https://")):
        oa_locs.append(location(oa_url, "sciverse", is_oa=True if is_oa is None else is_oa, license=lic, evidence=item.get("access_oa_status") or "oa_url"))
    for loc in item.get("locations") or []:
        if isinstance(loc, dict):
            u = str(loc.get("pdf_url") or loc.get("landing_page_url") or loc.get("url") or "").strip()
            if u.startswith(("http://", "https://")):
                oa_locs.append(location(u, "sciverse", is_oa=loc.get("is_oa", is_oa), license=loc.get("license") or lic, version=loc.get("version")))
        elif isinstance(loc, str) and loc.strip().startswith(("http://", "https://")):
            oa_locs.append(location(loc.strip(), "sciverse", is_oa=is_oa, license=lic))
    if arxiv_id:
        arx_clean = re.sub(r"\.pdf$", "", arxiv_id, flags=re.I)
        oa_locs.append(location(f"https://arxiv.org/pdf/{arx_clean}.pdf", "arxiv", is_oa=True, evidence="arxiv_id", version="submittedVersion"))

    paper_ids = ids(
        doi=clean_doi,
        arxiv=arxiv_id,
        sciverse=unique_id or None,
        sciverse_doc=doc_id or None,
    )
    kind = plain_text(item.get("type") or item.get("publication_venue_type") or item.get("metadata_type")) or "journal-article"
    p = record("sciverse", unique_id or doc_id or clean_doi or title[:48], title, year, paper_ids, authors, abstract, kind, unique(oa_locs))
    p["venue"] = venue
    p["journal"] = venue
    vol = plain_text(item.get("publication_venue_biblio_volume"))
    issue = plain_text(item.get("publication_venue_biblio_issue"))
    pages = plain_text(item.get("publication_venue_biblio_pages"))
    if venue or vol or pages:
        p["journal_info"] = {k: v for k, v in (("name", venue), ("volume", vol), ("issue", issue), ("pages", pages)) if v}
    pub_date = plain_text(item.get("publication_published_date"))
    if pub_date:
        p["publication_date"] = pub_date
    if isinstance(item.get("citation_count"), (int, float)):
        p["citation_count"] = int(item["citation_count"])
    if isinstance(item.get("reference_count"), (int, float)):
        p["reference_count"] = int(item["reference_count"])
    if isinstance(item.get("influential_citation_count"), (int, float)):
        p["influential_citation_count"] = int(item["influential_citation_count"])
    if isinstance(item.get("fwci"), (int, float)) and math.isfinite(float(item["fwci"])):
        p["fwci"] = round(float(item["fwci"]), 3)
    if isinstance(item.get("cited_by_percentile_year"), dict):
        p["citation_percentile"] = item["cited_by_percentile_year"]
    if isinstance(item.get("keywords"), list):
        kw = [plain_text(k) for k in item["keywords"] if plain_text(k)]
        if kw:
            p["keywords"] = unique(kw)
    if unique_id:
        p["sciverse_unique_id"] = unique_id
    if doc_id:
        p["sciverse_doc_id"] = doc_id
    if isinstance(item.get("is_content_accessible"), bool):
        p["is_content_accessible"] = item["is_content_accessible"]
    p["url"] = oa_url or (f"https://doi.org/{clean_doi}" if clean_doi else None)
    if arxiv_id and not p.get("pdfUrl"):
        arx_clean = re.sub(r"\.pdf$", "", arxiv_id, flags=re.I)
        p["pdfUrl"] = f"https://arxiv.org/pdf/{arx_clean}.pdf"
    elif oa_url and (oa_url.lower().endswith(".pdf") or "/pdf/" in oa_url.lower()):
        p["pdfUrl"] = oa_url
    return p


def normalize_sciverse_semantic_hit(hit):
    if not isinstance(hit, dict):
        return None
    title = plain_text(hit.get("title")) or ""
    doc_id = str(hit.get("doc_id") or "").strip()
    unique_id = str(hit.get("unique_id") or "").strip()
    raw_doi = hit.get("doi")
    if not raw_doi and unique_id.lower().startswith("paper:10."):
        raw_doi = unique_id.split(":", 1)[1]
    clean_doi = doi(raw_doi)
    year = hit.get("publication_published_year")
    if not isinstance(year, int):
        m_yr = re.match(r"^(\d{4})", str(hit.get("publication_published_date") or ""))
        year = int(m_yr.group(1)) if m_yr else None

    authors = _normalize_authors(hit.get("author"))
    abstract = plain_text(hit.get("abstract"))
    venue = plain_text(hit.get("publication_venue_name_unified"))
    chunk_text = plain_text(hit.get("chunk")) or ""
    score = hit.get("score")
    offset = hit.get("offset") if isinstance(hit.get("offset"), int) else 0
    page_no = hit.get("page_no") if isinstance(hit.get("page_no"), int) else None

    paper_ids = ids(
        doi=clean_doi,
        sciverse=unique_id or None,
        sciverse_doc=doc_id or None,
    )
    p = record("sciverse-semantic", doc_id or unique_id or hit.get("chunk_id") or title[:48], title, year, paper_ids, authors, abstract, "journal-article")
    p["venue"] = venue
    p["journal"] = venue
    pub_date = plain_text(hit.get("publication_published_date"))
    if pub_date:
        p["publication_date"] = pub_date
    if isinstance(hit.get("citation_count"), (int, float)):
        p["citation_count"] = int(hit["citation_count"])
    if isinstance(hit.get("influential_citation_count"), (int, float)):
        p["influential_citation_count"] = int(hit["influential_citation_count"])
    if doc_id:
        p["sciverse_doc_id"] = doc_id
        p["is_content_accessible"] = True
    if unique_id:
        p["sciverse_unique_id"] = unique_id
    if clean_doi:
        p["url"] = f"https://doi.org/{clean_doi}"
    chunk_entry = {
        "chunk_id": hit.get("chunk_id"),
        "doc_id": doc_id or None,
        "offset": offset,
        "page_no": page_no,
        "score": round(float(score), 4) if isinstance(score, (int, float)) and math.isfinite(float(score)) else None,
        "chunk": chunk_text,
        "recall_source": hit.get("recall_source") or hit.get("source"),
    }
    p["sciverse_chunks"] = [chunk_entry]
    if chunk_text:
        loc_tag = f"offset={offset}" + (f", p.{page_no}" if page_no is not None else "")
        p["tldr"] = f"[原文命中片段 {loc_tag}] {chunk_text[:320]}" + ("..." if len(chunk_text) > 320 else "")
        p["search_snippet"] = chunk_text
    return p


def normalize_sciverse_schema_paper(item):
    if not isinstance(item, dict):
        return None
    schema_id = str(item.get("schema_id") or "").strip()
    title = plain_text(item.get("title") or item.get("bibliographic_title")) or ""
    clean_doi = doi(item.get("doi"))
    arxiv_id = _extract_arxiv_id(clean_doi or item.get("doi"), schema_id_val=schema_id)
    year = item.get("year") if isinstance(item.get("year"), int) else (item.get("schema_year") if isinstance(item.get("schema_year"), int) else None)
    venue = plain_text(item.get("venue") or item.get("schema_venue"))
    authors = _normalize_authors(item.get("authors"), item.get("author_affiliations"))
    abstract = plain_text(item.get("abstract"))

    oa_locs = []
    access_obj = item.get("access") if isinstance(item.get("access"), dict) else {}
    oa_url = str(access_obj.get("oa_url") or "").strip()
    if oa_url.startswith(("http://", "https://")):
        oa_locs.append(location(oa_url, "sciverse-schema", is_oa=access_obj.get("is_oa", True), license=access_obj.get("license")))
    if arxiv_id:
        arx_clean = re.sub(r"\.pdf$", "", arxiv_id, flags=re.I)
        oa_locs.append(location(f"https://arxiv.org/pdf/{arx_clean}.pdf", "arxiv", is_oa=True, evidence="arxiv_id", version="submittedVersion"))

    paper_ids = ids(
        doi=clean_doi,
        arxiv=arxiv_id,
        sciverse_schema=schema_id or None,
    )
    p = record("sciverse-schema", schema_id or clean_doi or title[:48], title, year, paper_ids, authors, abstract, "conference-paper", unique(oa_locs))
    p["venue"] = venue
    p["journal"] = venue
    metrics = item.get("metrics") if isinstance(item.get("metrics"), dict) else {}
    if isinstance(metrics.get("citation_count"), (int, float)):
        p["citation_count"] = int(metrics["citation_count"])
    if isinstance(metrics.get("reference_count"), (int, float)):
        p["reference_count"] = int(metrics["reference_count"])
    if isinstance(metrics.get("fwci"), (int, float)) and math.isfinite(float(metrics["fwci"])):
        p["fwci"] = round(float(metrics["fwci"]), 3)
    if schema_id:
        p["sciverse_schema_id"] = schema_id
    schema_meta = {
        k: item.get(k)
        for k in (
            "schema_id",
            "document_thesis",
            "research_problem",
            "central_contribution",
            "headline_result",
            "argument_flow",
            "topics",
            "tasks",
            "has_code",
            "has_data",
            "has_supplementary_material",
        )
        if item.get(k) is not None and item.get(k) != "" and item.get(k) != []
    }
    if schema_meta:
        p["sciverse_schema"] = schema_meta
    tldr_parts = []
    if plain_text(item.get("central_contribution")):
        tldr_parts.append(f"核心贡献: {plain_text(item['central_contribution'])}")
    if plain_text(item.get("headline_result")):
        tldr_parts.append(f"主要结果: {plain_text(item['headline_result'])}")
    elif plain_text(item.get("research_problem")):
        tldr_parts.append(f"研究问题: {plain_text(item['research_problem'])}")
    if tldr_parts:
        p["tldr"] = " | ".join(tldr_parts)[:420]
    if arxiv_id:
        arx_clean = re.sub(r"\.pdf$", "", arxiv_id, flags=re.I)
        p["pdfUrl"] = f"https://arxiv.org/pdf/{arx_clean}.pdf"
        p["url"] = f"https://arxiv.org/abs/{arx_clean}"
    elif clean_doi:
        p["url"] = f"https://doi.org/{clean_doi}"
    return p


def _format_materials_markdown(materials_items, goal):
    lines = [f"# SciVerse Paper Schema 研究材料包 (goal: {goal})", ""]
    for idx, item in enumerate(materials_items or [], 1):
        if not isinstance(item, dict):
            continue
        sp = item.get("schema_paper") if isinstance(item.get("schema_paper"), dict) else {}
        sid = item.get("schema_id") or sp.get("schema_id") or f"paper-{idx}"
        title = plain_text(sp.get("title") or sp.get("bibliographic_title")) or sid
        yr = sp.get("year") or sp.get("schema_year") or "n.d."
        venue = plain_text(sp.get("venue") or sp.get("schema_venue")) or "n/a"
        lines.extend([
            f"## {idx}. {title} ({yr})",
            f"- **schema_id**: `{sid}` | **载体**: {venue} | **DOI**: `{sp.get('doi') or '无'}`",
        ])
        for label, field in (
            ("核心论点 (Thesis)", "document_thesis"),
            ("研究问题 (Problem)", "research_problem"),
            ("核心贡献 (Contribution)", "central_contribution"),
            ("主要结果 (Headline Result)", "headline_result"),
        ):
            val = plain_text(sp.get(field))
            if val:
                lines.append(f"- **{label}**: {val}")
        counts = item.get("counts") if isinstance(item.get("counts"), dict) else {}
        if counts:
            cnt_parts = [
                f"{k}: {v.get('returned', 0)}/{v.get('total', 0)}{' (truncated)' if v.get('truncated') else ''}"
                for k, v in counts.items()
                if isinstance(v, dict)
            ]
            if cnt_parts:
                lines.append(f"- **结构资源统计**: {' | '.join(cnt_parts)}")
        entities = item.get("entities") or []
        if entities:
            lines.extend(["", f"### 结构对象 Entities ({len(entities)})", ""])
            for ent in entities[:40]:
                if not isinstance(ent, dict):
                    continue
                etype = ent.get("entity_type") or "Entity"
                esub = f"/{ent['entity_subtype']}" if ent.get("entity_subtype") else ""
                ename = plain_text(ent.get("name") or ent.get("title") or ent.get("local_id")) or "Unnamed"
                etext = plain_text(ent.get("text")) or ""
                lines.append(f"- **[{etype}{esub}] {ename}** (`{ent.get('section') or 'n/a'}`): {etext[:260]}")
        relations = item.get("relations") or []
        if relations:
            lines.extend(["", f"### 论文内部逻辑关系 Relations ({len(relations)})", ""])
            for rel in relations[:30]:
                if not isinstance(rel, dict):
                    continue
                rtype = rel.get("relation_type") or "relates_to"
                src_e = rel.get("source_entity") if isinstance(rel.get("source_entity"), dict) else {}
                tgt_e = rel.get("target_entity") if isinstance(rel.get("target_entity"), dict) else {}
                src_name = plain_text(src_e.get("name") or src_e.get("title") or rel.get("source_local_id") or rel.get("source_entity_id")) or "?"
                tgt_name = plain_text(tgt_e.get("name") or tgt_e.get("title") or rel.get("target_local_id") or rel.get("target_entity_id")) or "?"
                lines.append(f"- `{src_name}` ➔ **{rtype}** ➔ `{tgt_name}`")
        evidence_list = item.get("evidence") or []
        if evidence_list:
            lines.extend(["", f"### 结构化证据 Evidence ({len(evidence_list)})", ""])
            for ev in evidence_list[:40]:
                if not isinstance(ev, dict):
                    continue
                groups = ",".join(ev.get("hot_groups") or ev.get("groups") or []) or "evidence"
                ekey = ev.get("key") or ev.get("path_bucket") or "value"
                eval_txt = plain_text(ev.get("value_text") if ev.get("value_text") is not None else str(ev.get("value_number") or ev.get("value_bool") or ""))
                if eval_txt:
                    lines.append(f"- **[{groups}] `{ekey}`**: {eval_txt[:280]}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"
