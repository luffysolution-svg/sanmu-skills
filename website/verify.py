"""Check published routes, fragments, language pairs and local assets without a network."""

from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
import json
import xml.etree.ElementTree as ET
from build import SITE, OUT, LANGUAGES, PAGES


class Page(HTMLParser):
    def __init__(self, url):
        super().__init__()
        self.ids = set()
        self.links = []
        self.alternates = {}
        self.canonical = None
        self.feed((OUT / url.removeprefix(SITE) / "index.html").read_text("utf8"))

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            assert a["id"] not in self.ids, a["id"]
            self.ids.add(a["id"])
        if a.get("rel") == "canonical":
            self.canonical = a["href"]
        if a.get("rel") == "alternate":
            self.alternates[a["hreflang"]] = a["href"]
        if tag == "img":
            assert "alt" in a
        for key in ("href", "src"):
            if a.get(key):
                self.links.append(a[key])


expected = {
    SITE + path + (slug + "/" if slug else "") for path in LANGUAGES.values() for slug in ("", *PAGES)
}
urls = [n.text for n in ET.parse(OUT / "sitemap.xml").findall(".//{*}loc")]
assert len(urls) == len(expected) and set(urls) == expected
pages = {url: Page(url) for url in urls}
for url, page in pages.items():
    assert page.canonical == url
    assert set(page.alternates) == {"zh-CN", "en", "x-default"}
    for alt in page.alternates.values():
        assert pages[alt].alternates == page.alternates
    if url in [SITE, SITE + "en/"]:
        index = OUT / url.removeprefix(SITE) / "search.json"
        page.links.extend(r["url"] for r in json.loads(index.read_text("utf8")))
    for link in page.links:
        target = urljoin(url, link)
        if urlsplit(target).netloc != urlsplit(SITE).netloc:
            continue
        assert target.startswith(SITE), (url, link)
        path, _, anchor = target.partition("#")
        if path in pages:
            assert not anchor or anchor in pages[path].ids, (url, link)
        else:
            assert (OUT / path.removeprefix(SITE)).is_file(), (url, target)
print("Verified local links, anchors, sitemap, search results and alternate URLs")
