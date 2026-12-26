"""Map public provider records to the common paper schema."""
from __future__ import annotations
import html
from html.parser import HTMLParser
import re
from _core import ids, location, record


def plain_text(value):
    class TextParser(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts = []

        def handle_data(self, text):
            self.parts.append(text)

        def handle_starttag(self, tag, attrs):
            if tag in ("p", "br", "div", "jats:p", "jats:title"):
                self.parts.append(" ")

        def handle_endtag(self, tag):
            if tag in ("p", "div", "jats:p", "jats:title"):
                self.parts.append(" ")

    if not value:
        return None
    parser = TextParser()
    parser.feed(str(value))
    parser.close()
    return " ".join(html.unescape("".join(parser.parts)).split())


def normalize(source, data, relation=None):
    if source == "openalex":
        all_ids = data.get("ids") or {}
        raw_doi = data.get("doi") or all_ids.get("doi")
        arxiv_cands = []
        pmcid_cands = [all_ids["pmcid"]] if all_ids.get("pmcid") else []
        if all_ids.get("arxiv"):
            arxiv_cands.append(all_ids.get("arxiv"))
        if raw_doi:
            m_doi_arx = re.search(r"10\.48550/arxiv\.([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+/[0-9]{7}(?:v\d+)?)", str(raw_doi), re.I)
            if m_doi_arx:
                arxiv_cands.append(m_doi_arx.group(1))
        for loc in data.get("locations") or []:
            for u in (loc.get("pdf_url"), loc.get("landing_page_url")):
                if u:
                    m_loc_arx = re.search(r"arxiv\.org/(?:abs|pdf)/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?|[a-z-]+/[0-9]{7}(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?$", str(u), re.I)
                    if m_loc_arx:
                        arxiv_cands.append(m_loc_arx.group(1))
                    m_loc_pmc = re.search(r"(?:ncbi\.nlm\.nih\.gov/pmc/articles/|pmc\.ncbi\.nlm\.nih\.gov/articles/|europepmc\.org/articles?/(?:pmc/)?)(PMC\d+|\d{6,10})(?:[/?#]|$)", str(u), re.I)
                    if m_loc_pmc and ("pmc" in str(u).lower()):
                        pmcid_cands.append(m_loc_pmc.group(1))
        identifiers = ids(doi=raw_doi, openalex=data.get("id"),
                          pmid=all_ids.get("pmid"), pmcid=pmcid_cands or None,
                          arxiv=arxiv_cands or None)
        authors = []
        seen_author_ids = {}
        for entry in data.get("authorships") or []:
            author = entry.get("author") or {}
            a_name = author.get("display_name", "")
            a_ids = ids(openalex=author.get("id"), orcid=author.get("orcid"))
            a_insts = entry.get("institutions") or []
            a_raw_affs = entry.get("raw_affiliation_strings") or []
            stable_key = (
                ("oa:" + a_ids["openalex"][0]) if a_ids.get("openalex")
                else ("orcid:" + a_ids["orcid"][0]) if a_ids.get("orcid")
                else None
            )
            if stable_key and stable_key in seen_author_ids and authors[seen_author_ids[stable_key]]["name"] == a_name:
                prev = authors[seen_author_ids[stable_key]]
                for inst in a_insts:
                    if inst not in prev["affiliations"]:
                        prev["affiliations"].append(inst)
                for r_aff in a_raw_affs:
                    if r_aff not in prev["raw_affiliation_strings"]:
                        prev["raw_affiliation_strings"].append(r_aff)
                continue
            if stable_key:
                seen_author_ids[stable_key] = len(authors)
            authors.append({"name": a_name,
                            "identifiers": a_ids,
                            "affiliations": list(a_insts),
                            "raw_affiliation_strings": list(a_raw_affs)})
        abstract = None
        inverted = data.get("abstract_inverted_index")
        if isinstance(inverted, dict):
            words = [(pos, word) for word, positions in inverted.items() for pos in positions]
            abstract = " ".join(word for _, word in sorted(words))
        locations = []
        for loc in data.get("locations") or []:
            for url in dict.fromkeys([loc.get("pdf_url"), loc.get("landing_page_url")]):
                if url:
                    locations.append(location(url, source, loc.get("is_oa"), loc.get("license"),
                                              "provider_location", loc.get("version")))
        for arx_id in identifiers.get("arxiv", []):
            arx_pdf = f"https://arxiv.org/pdf/{arx_id}.pdf"
            if not any(loc.get("url") == arx_pdf for loc in locations):
                locations.append(location(arx_pdf, source, True, "arxiv", "arxiv_pdf", "submittedVersion"))
        p = record(source, data.get("id"), data.get("display_name") or data.get("title"),
                   data.get("publication_year"), identifiers, authors, abstract, data.get("type"), locations)
        if data.get("is_authors_truncated"):
            p["authors_truncated"] = True
        p["oa_status"] = data.get("open_access") or {}
        primary_loc = data.get("primary_location") or {}
        src_obj = (primary_loc.get("source") if isinstance(primary_loc, dict) else None) or {}
        oa_venue = (src_obj.get("display_name") if isinstance(src_obj, dict) else None) or (
            (data.get("host_venue") or {}).get("display_name") if isinstance(data.get("host_venue"), dict) else None
        )
        if oa_venue:
            clean_oa_venue = html.unescape(str(oa_venue)).strip()
            p["venue"] = clean_oa_venue
            p["journal"] = clean_oa_venue
        if isinstance(data.get("cited_by_count"), int):
            p["citation_count"] = data["cited_by_count"]
        if isinstance(data.get("referenced_works_count"), int):
            p["reference_count"] = data["referenced_works_count"]
        elif isinstance(data.get("referenced_works"), list):
            p["reference_count"] = len(data["referenced_works"])
        if data.get("publication_date"):
            p["publication_date"] = data["publication_date"]
        if isinstance(primary_loc, dict) and primary_loc.get("landing_page_url"):
            p["url"] = primary_loc["landing_page_url"]
        return p
    if source == "semantic-scholar":
        external = data.get("externalIds") or {}
        identifiers = ids(doi=external.get("DOI"), semantic_scholar=data.get("paperId"),
                          pmid=external.get("PubMed"), pmcid=external.get("PubMedCentral"),
                          arxiv=external.get("ArXiv"), corpus_id=data.get("corpusId") or external.get("CorpusId"))
        authors = [{"name": a.get("name", ""), "identifiers": ids(semantic_scholar=a.get("authorId"),
                    orcid=(a.get("externalIds") or {}).get("ORCID")),
                    "affiliations": a.get("affiliations") or []} for a in data.get("authors") or []]
        pdf = data.get("openAccessPdf") or {}
        pdf_url = pdf.get("url") or ""
        if not pdf_url and pdf.get("disclaimer"):
            disc_urls = [u.rstrip(".,;:)]>") for u in re.findall(r"https?://[^\s,)]+", str(pdf.get("disclaimer")))]
            non_upw = [u for u in disc_urls if "unpaywall.org" not in u and "doi.org" not in u]
            if non_upw:
                cand_u = non_upw[0]
                if "arxiv.org/abs/" in cand_u:
                    cand_u = cand_u.replace("/abs/", "/pdf/")
                    if not cand_u.endswith(".pdf"):
                        cand_u += ".pdf"
                if cand_u.endswith(".pdf") or "/pdf/" in cand_u:
                    pdf_url = cand_u
        locations = [location(pdf_url, source, data.get("isOpenAccess"), pdf.get("license"),
                              "openAccessPdf", pdf.get("status"))] if pdf_url else []
        for arx_id in identifiers.get("arxiv", []):
            arx_pdf = f"https://arxiv.org/pdf/{arx_id}.pdf"
            if not any(loc.get("url") == arx_pdf for loc in locations):
                locations.append(location(arx_pdf, source, True, "arxiv", "arxiv_pdf", "submittedVersion"))
        p = record(source, data.get("paperId"), data.get("title"), data.get("year"), identifiers,
                   authors, data.get("abstract"), ",".join(data.get("publicationTypes") or []) or None, locations,
                   [relation] if relation else [])
        p["oa_status"] = {"is_oa": data.get("isOpenAccess")}
        for field, remote in (("url", "url"), ("venue", "venue"), ("journal", "journal"),
                              ("citation_count", "citationCount"), ("reference_count", "referenceCount"),
                              ("publication_date", "publicationDate"), ("tldr", "tldr")):
            if remote in data:
                val = data[remote]
                if field in ("venue", "journal"):
                    if isinstance(val, str):
                        val = html.unescape(val).strip()
                    elif isinstance(val, dict) and isinstance(val.get("name"), str):
                        val = {**val, "name": html.unescape(val["name"]).strip()}
                p[field] = val
        return p
    titles = data.get("title") or []
    inst_re = re.compile(r"\b(?:university|institute|school of|department of|college of|laboratory|academy of|faculty of|ministry of|center for|centre for|hospital)\b", re.I)
    authors = []
    for a in data.get("author") or []:
        given_family = " ".join(filter(None, [a.get("given"), a.get("family")])).strip()
        org_name = (a.get("name") or "").strip()
        if not given_family and org_name and (inst_re.search(org_name) or len(org_name) > 60):
            continue
        final_name = given_family or org_name
        if final_name:
            authors.append({"name": final_name, "identifiers": ids(orcid=a.get("ORCID")), "affiliations": a.get("affiliation") or []})
    date = data.get("published") or data.get("issued") or data.get("published-online") or {}
    parts = date.get("date-parts") or [[]]
    year = parts[0][0] if parts and parts[0] else None
    pub_date = None
    if parts and isinstance(parts[0], list) and parts[0] and all(isinstance(x, int) for x in parts[0]):
        p0 = parts[0]
        if len(p0) >= 3:
            pub_date = f"{p0[0]:04d}-{p0[1]:02d}-{p0[2]:02d}"
        elif len(p0) == 2:
            pub_date = f"{p0[0]:04d}-{p0[1]:02d}"
        elif len(p0) == 1:
            pub_date = f"{p0[0]:04d}"
    relations = [{"type": kind, "provider": source, **relation} for kind, entries in (data.get("relation") or {}).items()
                 for relation in entries if isinstance(relation, dict)]
    # Crossref links and license URLs are metadata, not a positive OA assertion.
    locations = [location(link["URL"], source, None, None, "crossref_link")
                 for link in data.get("link") or [] if link.get("URL")]
    p = record(source, data.get("DOI"), plain_text(titles[0] if isinstance(titles, list) and titles else str(titles)),
               year, ids(doi=data.get("DOI")), authors, plain_text(data.get("abstract")), data.get("type"), locations, relations)
    p["licenses"] = data.get("license") or []
    if pub_date:
        p["publication_date"] = pub_date
    container = data.get("container-title") or []
    cr_venue = plain_text(container[0]) if isinstance(container, list) and container else None
    if cr_venue:
        p["venue"] = cr_venue
        p["journal"] = cr_venue
    if isinstance(data.get("is-referenced-by-count"), int):
        p["citation_count"] = data["is-referenced-by-count"]
    if isinstance(data.get("references-count"), int):
        p["reference_count"] = data["references-count"]
    if data.get("URL"):
        p["url"] = data["URL"]
    return p
