"""Offline Chromium check of the real srcDoc workbench, with a synthetic RPC host."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
PANEL = ROOT / "assets/panel.html"
HOST = """<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>
<iframe sandbox="allow-scripts allow-downloads" title="Workbench"></iframe><script>
const frame = document.querySelector("iframe");
const papers = [
  "Single-atom nickel sites for visible-light photocatalytic hydrogen evolution",
  "Charge transfer at semiconductor interfaces for solar water splitting",
  "Photocatalytic water splitting with earth-abundant cocatalysts"
].map((title, i) => ({paper_key: 'sample-' + i, resolvable_seed_id: '10.1234/sample.' + i, title, year: 2025 - i,
  authors: [{name: "A. Lin"}, {name: "Y. Wang"}], venue: "Journal of Materials Chemistry A",
  abstract: i === 2 ? "perovskite semiconductor study. ".repeat(5) : "The study compares the effects of coordination environment and light intensity on hydrogen evolution."}));
const data = {
  configStatus: {zotero_local: {online: true}, openalex_api_key: {configured: true}},
  settings: {zoteroCollections: [{key: 'sample', fullName: 'Literature / Photocatalysis'}]},
  activeRun: {runId: 'example', papers, run: {humanSummary: {title: 'Photocatalytic water splitting'}}},
  recentRuns: [], basket: [papers[0]], graphData: {nodes: [], edges: []}
};
addEventListener("message", ({source, data: req}) => {
  if (source !== frame.contentWindow || req.id == null) return;
  const result = req.method === "ui/initialize" ? {hostContext: {theme: "light", styles: {variables: {
    "--color-background-primary": "#fff", "--color-background-secondary": "#fff", "--color-background-tertiary": "#fff"
  }}}} : {structuredContent: data};
  if (req.params?.name === "explore_related") {
    result.structuredContent = {...data, subRun: {runId: 'related', papers: [papers[0]]}};
  }
  source.postMessage({jsonrpc: "2.0", id: req.id, result}, "*");
});
</script>"""
MEASURE = """() => {
  const rect = selector => document.querySelector(selector).getBoundingClientRect();
  const edge = rect('#tab-search .search-layout, #tab-search .card');
  const nav = rect('.tabs');
  const rail = matchMedia('(min-width: 1024px)').matches;
  const controls = ['#qTopicSort', '#qSearchYearFrom', '#qSearchYearTo', '#qSearchLimit'];
  const buttons = [...document.querySelectorAll('.tab-btn, #searchModeBar button, #btnExecSearch')];
  return {
    overflow: document.documentElement.scrollWidth - innerWidth,
    margins: rail ? [nav.left, innerWidth - rect('#mainViewContainer').right] : [edge.left, innerWidth - edge.right],
    railGap: rail ? edge.left - nav.right : null,
    rowBottoms: controls.map(s => rect(s).bottom),
    heights: controls.map(s => rect(s).height),
    clipped: buttons.filter(b => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)
                    .map(b => b.textContent.trim()),
    queryHeights: ['#qSearch', '#btnExecSearch'].map(s => rect(s).height),
    surfaces: ['body', '.composer'].filter(s => document.querySelector(s)).map(s => getComputedStyle(document.querySelector(s)).backgroundColor),
    font: getComputedStyle(document.body).fontFamily,
    wrapped: buttons.filter(b => [...b.childNodes].some(n => {
      if (n.nodeType !== Node.TEXT_NODE || !n.textContent.trim()) return false;
      const range = document.createRange();
      range.selectNodeContents(n);
      return range.getClientRects().length > 1;
    })).map(b => b.textContent.trim()),
    navScroll: document.querySelector('.tabs').scrollWidth - document.querySelector('.tabs').clientWidth
  };
}"""


def check_views(frame, width):
    for action in ("[data-tab=search]", "[data-mode=serper]", "[data-mode=author]", "[data-mode=epmc]",
                   "[data-mode=ai4s-studio]", "[data-mode=search]", "[data-tab=results]", "[data-tab=graph]",
                   "[data-tab=basket]", "[data-tab=runs]", "[data-tab=doc2md]", "#btnToggleConfig", "#btnCloseConfig"):
        if action.startswith("[data-mode"):
            frame.locator("#modeToggle").click()
            menu = frame.locator("#searchModeBar")
            assert menu.evaluate("""el => {
                const box = el.getBoundingClientRect()
                return box.x >= 0 && box.right <= innerWidth && box.y >= 0 && box.bottom <= innerHeight
            }"""), (width, action)
        trigger = frame.locator(action).first
        trigger.click()
        if action.startswith("[data-"):
            assert trigger.get_attribute("aria-pressed") == "true", (width, action)
        overflow = frame.locator("body").evaluate("() => document.documentElement.scrollWidth - innerWidth")
        assert overflow == 0, (width, action, overflow)


def check_navigation(page, frame):
    page.set_viewport_size({"width": 390, "height": 660})
    trigger = frame.locator(".batch-paper").nth(2)
    trigger.focus()
    trigger.scroll_into_view_if_needed()
    top = trigger.evaluate("() => scrollY")
    assert top > 0
    page.keyboard.press("Enter")
    frame.locator("#btnBackToList").wait_for()
    assert frame.locator("#btnBackToList").evaluate("b => b === document.activeElement")
    frame.locator("#drwToggleBasket").click()
    # The response replaces both the list buttons and the detail content.
    frame.locator("#bannerText").filter(has_text="已加入收藏篮").wait_for()
    frame.locator('[data-reader="related"]').click()
    frame.locator(".drw-rel-btn").first.click()
    frame.locator("#drwSubPapersList .paper-title button").first.click()
    assert frame.locator("#detailTitle").text_content().startswith("Single-atom")
    assert frame.locator("#btnBackToList").evaluate("b => b === document.activeElement && scrollY === 0")
    page.keyboard.press("Escape")
    assert trigger.evaluate("b => b === document.activeElement")
    assert abs(trigger.evaluate("() => scrollY") - top) < 1
    frame.locator("#btnJumpFullResults").click()
    toolbar = frame.locator("#resultsFilterToolbar")
    assert toolbar.evaluate("n => n.getBoundingClientRect().top >= 0")
    abstract = frame.locator("#mainPapersList .snippet-wrap .snippet-box").nth(2)
    assert abstract.evaluate("n => n.scrollHeight <= n.clientHeight + 1")
    frame.locator("[data-tab=search]").click()
    for width in (720, 768):
        page.set_viewport_size({"width": width, "height": 900})
        count = frame.locator("#tabCountResults")
        initial = count.text_content()
        count.evaluate("n => n.textContent = '136'")
        sizes = frame.locator("body").evaluate(MEASURE)
        assert not sizes["wrapped"] and not sizes["clipped"], (width, sizes)
        count.evaluate("(n, value) => n.textContent = value", initial)


def check_theme(frame, dark):
    # Compare rendered text with its actual surface after a partial host theme update.
    frame.locator("body").evaluate("""body => Promise.allSettled(
        body.getAnimations({subtree:true}).filter(a => a instanceof CSSTransition).map(a => a.finished)
    )""")
    measured = frame.locator("body").evaluate("""body => {
        function luminance(rgb) {
            const linear = rgb.match(/[0-9.]+/g).slice(0,3).map(v => v / 255)
                .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
            return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
        }
        const bg = luminance(getComputedStyle(body).backgroundColor);
        const fg = [body, document.querySelector(".batch-paper")].map(e => luminance(getComputedStyle(e).color));
        return {dark: bg < fg[0], ratio: Math.min(...fg.map(v => (Math.max(v, bg) + .05) / (Math.min(v, bg) + .05)))};
    }""")
    assert measured["dark"] == dark and measured["ratio"] >= 4.5, measured


def check_interactions(page, frame, out):
    page.set_viewport_size({"width": 390, "height": 580})
    frame.locator("[data-tab=search]").click()
    query = frame.locator("#qSearch")
    frame.locator("#btnToggleConfig").click()
    page.keyboard.press("Escape")
    assert frame.locator("#btnToggleConfig").evaluate("b => b === document.activeElement")
    for mode in ("author", "search"):
        frame.locator("#modeToggle").press("Space")
        frame.locator(f"[data-mode={mode}]").press("Enter")
    assert query.evaluate("e => e === document.activeElement")
    toggle = frame.locator("#filterToggle")
    toggle.click()
    limit = frame.locator("#qSearchLimit")
    limit.fill("22")
    toggle.click()
    query.press("Enter")
    frame.locator("#bannerBox.error").wait_for()
    assert limit.evaluate("e => e === document.activeElement")
    assert limit.bounding_box()["y"] + limit.bounding_box()["height"] < frame.locator("#bannerBox").bounding_box()["y"]
    limit.fill("10")
    frame.locator("#btnDismissBanner").click()
    toggle.click()
    frame.locator("[data-tab=basket]").click()
    frame.locator("#basketManageToggle").click()
    frame.locator("#btnClearBasket").press("Enter")
    cancel = frame.locator("#confirmActionCancel")
    assert cancel.evaluate("b => b === document.activeElement")
    page.screenshot(path=out / "confirm-390.png", animations="disabled")
    page.keyboard.press("Escape")
    assert frame.locator("#btnClearBasket").evaluate("b => b === document.activeElement")
    frame.locator("[data-tab=search]").click()
    page.set_viewport_size({"width": 390, "height": 900})
    query.fill("学术研究")
    frame.locator("#btnSwitchExaForZh").click()
    target = frame.locator("#btnJumpConfigFromSerper")
    assert target.evaluate("b => b === document.activeElement")
    target.click()
    page.keyboard.press("Escape")
    assert target.evaluate("b => b === document.activeElement")
    frame.locator("#modeToggle").click()
    frame.locator("[data-mode=search]").click()
    query.fill("")
    page.evaluate("""frame.contentWindow.postMessage({jsonrpc:'2.0', method:'ui/notifications/tool-result',
        params:{structuredContent:{...data,activeRun:null,basket:[]}}}, '*')""")
    frame.locator("#btnJumpFullResults").wait_for(state="detached")
    query.blur()
    page.mouse.move(0, 0)
    for width in (390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        page.screenshot(path=out / f"empty-{width}.png", animations="disabled")
    page.emulate_media(reduced_motion="reduce")
    frame.locator("[data-tab=doc2md]").click()
    assert frame.locator("#tab-doc2md").evaluate("e => !e.getAnimations().length")
    assert not frame.locator(".tabs").evaluate("e => e.classList.contains('optical')")
    frame.locator("[data-tab=search]").click()
    page.emulate_media(reduced_motion="no-preference")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "dist/layout")
    parser.add_argument("--panel", type=Path, default=PANEL)
    parser.add_argument("--measure-only", action="store_true", help="Capture a pre-change baseline")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    errors = []
    metrics = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chromium", headless=True,
                                             args=["--disable-lcd-text", "--font-render-hinting=none"])
        page = browser.new_page(viewport={"width": 1440, "height": 900}, locale="zh-CN")

        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.route("**/*", lambda route: route.abort())
        page.set_content(HOST)
        page.locator("iframe").evaluate("(el, html) => el.srcdoc = html", args.panel.read_text(encoding="utf-8"))
        frame = page.frame_locator("iframe")
        frame.locator("#btnJumpFullResults").wait_for()
        # Chromium may isolate the sandboxed iframe in a separate renderer.
        try:
            cdp = page.context.new_cdp_session(page.frames[-1])
        except PlaywrightError:
            cdp = page.context.new_cdp_session(page)

        def transparency(value):
            cdp.send("Emulation.setEmulatedMedia", {"features": [
                {"name": "prefers-reduced-transparency", "value": value}
            ]})

        transparency("no-preference")
        frame.locator("#qSearch").fill("single atom nickel photocatalytic hydrogen evolution")
        page.mouse.move(0, 0)
        if frame.locator("#filterToggle").count():
            frame.locator("#filterToggle").click()
            frame.locator("#queryFilters").evaluate("e => Promise.all(e.getAnimations({subtree:true}).map(a=>a.finished))")
        for width in (1440, 1024, 1023, 960, 959, 768, 720, 719, 685, 480, 479, 390, 320):
            page.set_viewport_size({"width": width, "height": 900})
            metrics[width] = frame.locator("body").evaluate(MEASURE)
            if width in (1440, 768, 390):
                page.screenshot(path=args.out / f"filters-{width}.png", animations="disabled")
        if not args.measure_only:
            frame.locator("#filterToggle").click()
            for width in (1440, 768, 390):
                page.set_viewport_size({"width": width, "height": 900})
                frame.locator("#qSearch").focus()
                page.mouse.move(0, 0)
                page.screenshot(path=args.out / f"search-{width}.png", animations="disabled")
            page.set_viewport_size({"width": 1440, "height": 900})
            frame.locator("#btnJumpFullResults").press("Enter")
            frame.locator("#mainPapersList").wait_for()
            frame.locator("body").evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            page.screenshot(path=args.out / "results-1440.png", animations="disabled")
            page.set_viewport_size({"width": 390, "height": 900})
            frame.locator("body").evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
            page.screenshot(path=args.out / "results-390.png", animations="disabled")
            frame.locator("[data-tab=search]").press("Space")
            check_navigation(page, frame)
            page.set_viewport_size({"width": 1440, "height": 900})
            frame.locator("#qSearch").focus()
            page.evaluate("""frame.contentWindow.postMessage({jsonrpc:'2.0', method:'ui/notifications/host-context-changed',
                params:{theme:'dark'}}, '*')""")
            frame.locator('[data-theme="dark"]').wait_for()
            check_theme(frame, dark=True)
            page.screenshot(path=args.out / "search-dark-1440.png", animations="disabled")
            assert frame.locator(".tabs").evaluate("n => getComputedStyle(n).backdropFilter !== 'none'")
            transparency("reduce")
            assert frame.locator(".tabs").evaluate("n => getComputedStyle(n).backdropFilter === 'none'")
            page.screenshot(path=args.out / "reduced-1440.png", animations="disabled")
            for width in (320, 390, 720, 960, 1440):
                page.set_viewport_size({"width": width, "height": 900})
                check_views(frame, width)
            transparency("no-preference")
            page.evaluate("""frame.contentWindow.postMessage({jsonrpc:'2.0', method:'ui/notifications/host-context-changed',
                params:{theme:'light'}}, '*')""")
            frame.locator('[data-theme="light"]').wait_for()
            check_theme(frame, dark=False)
            check_interactions(page, frame, args.out)
        browser.close()
    print(json.dumps(metrics, ensure_ascii=False, indent=2))
    (args.out / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    assert not errors, errors
    if not args.measure_only:
        for width, row in metrics.items():
            left, right = row["margins"]
            assert abs(left - right) < 1 and left >= 12, (width, row)
            assert row["overflow"] == row["navScroll"] == 0 and not row["clipped"] and not row["wrapped"], (width, row)
            assert len(set(row["surfaces"])) == 2, (width, row)
            assert min(row["queryHeights"]) >= 44, (width, row)
            assert min(row["heights"]) >= 36, (width, row)
            assert "Times New Roman" not in row["font"], (width, row)
            if width >= 1024:
                assert row["railGap"] >= 32, (width, row)
            if width >= 720:
                assert max(row["rowBottoms"]) - min(row["rowBottoms"]) < 1, (width, row)


if __name__ == "__main__":
    main()
