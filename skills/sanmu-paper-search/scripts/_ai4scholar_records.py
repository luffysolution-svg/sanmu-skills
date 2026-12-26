"""Normalize AI4Scholar records from different providers."""
from __future__ import annotations
import re
from _core import (doi, ids, location, record)
from _providers import (plain_text)


def normalize_pubmed_item(item, relation=None):
    if not isinstance(item, dict):
        return None
    pmid = str(item.get("pmid") or "").strip()
    title = plain_text(item.get("title")) or ""
    if not pmid and not title:
        return None
    raw_authors = item.get("authors") or []
    authors = []
    for a in raw_authors:
        if isinstance(a, str) and a.strip():
            authors.append({"name": a.strip(), "identifiers": {}, "affiliations": []})
        elif isinstance(a, dict):
            name = (a.get("name") or f"{a.get('foreName', '')} {a.get('lastName', '')}").strip()
            if not name:
                continue
            affs = []
            if a.get("affiliation"):
                affs = [str(a["affiliation"]).strip()]
            elif isinstance(a.get("affiliations"), list):
                affs = [str(x).strip() for x in a["affiliations"] if str(x).strip()]
            authors.append({"name": name, "identifiers": {}, "affiliations": affs})

    journal_field = item.get("journal")
    if isinstance(journal_field, dict):
        venue = plain_text(journal_field.get("title") or journal_field.get("name"))
        pub_date = str(item.get("pubDate") or journal_field.get("pubDate") or "").strip() or None
    else:
        venue = plain_text(journal_field)
        pub_date = str(item.get("pubDate") or "").strip() or None

    year = item.get("year")
    if not isinstance(year, int):
        m_yr = re.search(r"\b(19|20)\d{2}\b", str(pub_date or ""))
        year = int(m_yr.group(0)) if m_yr else None

    raw_doi = item.get("doi")
    pmcid = item.get("pmcid") or item.get("pmc")
    identifiers = ids(doi=raw_doi, pmid=pmid, pmcid=pmcid)
    url = str(item.get("url") or (f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/" if pmid else "")).strip() or None
    pdf_url = str(item.get("pdfUrl") or "").strip() or None
    oa_locs = []
    if pdf_url:
        oa_locs.append(location(pdf_url, "pubmed", True, None, "pubmed_pdf", None))
    elif pmcid:
        clean_pmc = str(pmcid).upper()
        if not clean_pmc.startswith("PMC"):
            clean_pmc = "PMC" + clean_pmc
        epmc_pdf = f"https://europepmc.org/backend/ptpmcrender.fcgi?accid={clean_pmc}&blobtype=pdf"
        oa_locs.append(location(epmc_pdf, "europepmc", True, None, "pmcid_pdf", "publishedVersion"))
        pdf_url = epmc_pdf

    p = record(
        "pubmed",
        pmid or raw_doi or title,
        title,
        year,
        identifiers,
        authors,
        plain_text(item.get("abstract")),
        "journal-article",
        oa_locs,
        [relation] if relation else [],
    )
    p["url"] = url
    p["venue"] = venue
    p["journal"] = venue
    p["publication_date"] = pub_date
    p["citation_count"] = item.get("citationCount") if isinstance(item.get("citationCount"), int) else None
    p["reference_count"] = None
    p["tldr"] = None
    if pdf_url:
        p["pdfUrl"] = pdf_url
    if isinstance(item.get("meshTerms"), list) and item["meshTerms"]:
        p["mesh_terms"] = [str(m) for m in item["meshTerms"] if m]
    if isinstance(item.get("keywords"), list) and item["keywords"]:
        p["keywords"] = [str(k) for k in item["keywords"] if k]
    return p


def normalize_gs_item(item):
    if not isinstance(item, dict):
        return None
    title = plain_text(item.get("title")) or ""
    if not title:
        return None
    pub_info = " ".join(str(item.get("publicationInfo") or "").replace("\u00a0", " ").split())
    parts = [seg.strip() for seg in re.split(r"\s+-\s+", pub_info) if seg.strip()]
    author_seg = parts[0] if parts else ""
    venue_seg = parts[1] if len(parts) > 1 else ""
    publisher_seg = parts[2] if len(parts) > 2 else ""
    authors = []
    if author_seg and not author_seg.startswith("http"):
        for raw_a in author_seg.replace("…", "").replace("...", "").split(","):
            clean_a = raw_a.strip()
            if clean_a:
                authors.append({"name": clean_a, "identifiers": {}, "affiliations": []})
    venue = re.sub(r",?\s*\b(19|20)\d{2}\b\s*$", "", venue_seg).strip() or None
    if venue and re.fullmatch(r"(?:19|20)\d{2}", venue):
        venue = publisher_seg or None
    year = item.get("year")
    if not isinstance(year, int):
        m_yr = re.search(r"\b(19|20)\d{2}\b", pub_info)
        year = int(m_yr.group(0)) if m_yr else None

    link = str(item.get("link") or item.get("url") or "").strip()
    pdf_url = str(item.get("pdfUrl") or "").strip() or None
    raw_doi = doi(item.get("doi"))
    if not raw_doi and link:
        m_d = re.search(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+", link)
        if m_d:
            raw_doi = doi(m_d.group(0))
    snippet_dois = []
    for m_sd in re.finditer(r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+", str(item.get("snippet") or "")):
        cand_doi = doi(m_sd.group(0))
        if cand_doi and cand_doi != raw_doi and cand_doi not in snippet_dois:
            snippet_dois.append(cand_doi)
    identifiers = ids(doi=raw_doi)
    oa_locs = [location(pdf_url, "google-scholar", True, None, "gs_pdf_link", None)] if pdf_url else []
    gs_id = str(item.get("id") or link or title)
    p = record(
        "google-scholar",
        gs_id,
        title,
        year,
        identifiers,
        authors,
        None,
        "journal-article",
        oa_locs,
    )
    p["url"] = link or None
    p["venue"] = venue or "Google Scholar"
    p["journal"] = venue or "Google Scholar"
    p["publication_date"] = str(year) if year else None
    p["citation_count"] = item.get("citedBy") if isinstance(item.get("citedBy"), int) else None
    p["reference_count"] = None
    p["tldr"] = None
    p["search_snippet"] = plain_text(item.get("snippet")) or ""
    if snippet_dois:
        p["candidate_dois"] = snippet_dois
    if pdf_url:
        p["pdfUrl"] = pdf_url
    if item.get("id"):
        p["gs_id"] = str(item["id"])
    inline = item.get("inlineLinks") if isinstance(item.get("inlineLinks"), dict) else {}
    if inline.get("citedByCitesId"):
        p["cites_id"] = str(inline["citedByCitesId"])
    return p


def normalize_patent_item(item):
    if not isinstance(item, dict):
        return None
    title = plain_text(item.get("title")) or ""
    pub_num = str(item.get("publicationNumber") or item.get("patentId") or "").strip()
    if not title and not pub_num:
        return None
    inventor_str = str(item.get("inventor") or "").strip()
    assignee_str = str(item.get("assignee") or "").strip()
    authors = []
    if inventor_str:
        for inv in re.split(r"[,;]", inventor_str):
            if inv.strip():
                authors.append({
                    "name": inv.strip(),
                    "identifiers": {},
                    "affiliations": [assignee_str] if assignee_str else [],
                })
    pub_date = str(item.get("publicationDate") or item.get("grantDate") or item.get("filingDate") or "").strip()
    m_yr = re.search(r"\b(18|19|20)\d{2}\b", pub_date)
    year = int(m_yr.group(0)) if m_yr else None
    pdf_url = str(item.get("pdfUrl") or "").strip() or None
    detail_link = str(item.get("detailLink") or item.get("link") or "").strip()
    if not detail_link and pub_num:
        clean_num = pub_num.replace("patent/", "").split("/")[0]
        detail_link = f"https://patents.google.com/patent/{clean_num}/en"
    oa_locs = [location(pdf_url, "google-patents", True, "publicdomain", "patent_pdf", "publishedVersion")] if pdf_url else []
    identifiers = {"patent": [pub_num]} if pub_num else {}
    venue = f"Patent {pub_num}" + (f" ({assignee_str})" if assignee_str else "")
    p = record(
        "google-patents",
        pub_num or title,
        title or pub_num,
        year,
        identifiers,
        authors,
        plain_text(item.get("snippet")),
        "patent",
        oa_locs,
    )
    p["url"] = detail_link or pdf_url
    p["venue"] = venue
    p["journal"] = venue
    p["publication_date"] = pub_date or None
    p["citation_count"] = None
    p["reference_count"] = None
    p["tldr"] = None
    if pdf_url:
        p["pdfUrl"] = pdf_url
    p["patent_info"] = {
        "patentId": item.get("patentId"),
        "publicationNumber": pub_num,
        "inventor": inventor_str,
        "assignee": assignee_str,
        "filingDate": item.get("filingDate"),
        "publicationDate": item.get("publicationDate"),
        "grantDate": item.get("grantDate"),
        "priorityDate": item.get("priorityDate"),
        "countryStatus": item.get("countryStatus"),
        "thumbnailUrl": item.get("thumbnailUrl"),
    }
    return p
