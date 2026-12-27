"""Run locally after build.py. Optional argument points at the deployed site."""

import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urljoin
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(base, out):
    out.mkdir(parents=True, exist_ok=True)
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium")
        page = browser.new_page(reduced_motion="reduce")
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("response", lambda r: errors.append((r.status, r.url)) if r.status >= 400 else None)
        for prefix, lang in [("", "zh"), ("en/", "en")]:
            for name in ("", "install/", "search/", "convert/", "read/", "zotero/"):
                url = urljoin(base, prefix + name)
                response = page.goto(url, wait_until="load")
                assert response.ok, (url, response.status)
                assert page.locator("h1").count() == 1
                assert page.locator("[hreflang]").count() >= 3
                assert (
                    page.locator("link[rel=canonical]")
                    .get_attribute("href")
                    .endswith("/sanmu-skills/" + prefix + name)
                )
                assert page.evaluate(
                    "JSON.parse(document.querySelector('[type=\"application/ld+json\"]').text).description.length > 20"
                )
                for width in (320, 390, 685, 768, 1023, 1024, 1440):
                    page.set_viewport_size({"width": width, "height": 900})
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (url, width)
                    if name in ("", "install/") and width in (390, 768, 1440):
                        page.screenshot(path=out / f"{lang}-{name.strip('/') or 'home'}-{width}.png")
            page.goto(urljoin(base, prefix))
            page.locator(".steps a").nth(3).click()
            assert page.locator("#screen").get_attribute("src").endswith("network.png")
            page.locator("#play").click()
            page.wait_for_function('document.querySelector("#viewer img").naturalWidth > 0')
            page.keyboard.press("Escape")
            page.keyboard.press("/")
            page.locator("#q").fill("DOI")
            page.locator("#hits a").first.click()
            assert "#" in page.url, page.url
            page.locator("#theme").click()
            page.screenshot(path=out / f"{lang}-dark.png")
            page.locator("#theme").click()
            page.set_viewport_size({"width": 390, "height": 844})
            page.locator("#menu").click()
            page.locator("#nav a").nth(1).click()
            page.locator(".copy").first.click()
            page.wait_for_function(
                "['Copied','已复制','Selected','已选中'].includes(document.querySelector('.copy').textContent)"
            )
            page.locator(".language").click()
            assert page.url.endswith("install/") and ("/en/" in page.url) == (lang == "zh")
        browser.close()
    assert not errors, errors
    print("12 pages × 7 widths, language, tour, search, theme, mobile navigation and copy checked.")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        check(sys.argv[1], DIST / "pages-live")
    else:
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(DIST / "pages"))) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                check(f"http://127.0.0.1:{server.server_port}/sanmu-skills/", DIST / "pages-check")
            finally:
                server.shutdown()
