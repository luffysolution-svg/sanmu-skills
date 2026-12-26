"""Offline acceptance of a populated sidebar. Use only synthetic bibliographic and configuration data."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

from check_layout import HOST, PANEL, ROOT


RICH = """
const lead = papers[0];
const file = "https://example.org/primary.pdf";
Object.assign(lead, {
  index: 1, year: 2024, venue: "Nature Communications",
  title: "Designing carbon dot nanoreactors for alcohol oxidation coupled with hydrogen evolution",
  citation_count: 101, reference_count: 91, identifiers: {doi: ["10.1234/sample.0"]},
  authors: ["Qitao Chen", "Baodong Ma", "Yanhong Li", "Yunjie Zhou", "Hui Huang",
    "E. King", "T. Chen", "Morgan Yu", "Lin Zhou", "J. Qi"].map((name, i) =>
      ({name, affiliations:["Institute of Molecular Science"], identifiers:{openalex:["A" + (i+1)]}})),
  abstract: "The selective oxidation of alcohols and the production of hydrogen can take place in the same reactor. " +
    "We examine how the distance between active sites changes the transfer of charge across a carbon interface. " +
    "Optical measurements and isotope tracing distinguish reactions at the particle surface from those in solution. " +
    "Under visible light, the two pathways are coupled through the movement of electrons. " +
    "These observations suggest a design principle for the simultaneous formation of useful oxidation products and hydrogen.",
  provenance: [{provider:"OpenAlex"}],
  venue_rank: {badges:["🏆 综合性期刊1区 TOP", "JCR Q1", "IF 18.1"], cas_up:"综合性期刊1区", cas_top:"综合性期刊TOP",
    if:18.1, if_str:"18.1", if5_str:"18.9", jcr:"Q1", jci:"3.47", esi:"多学科", is_top_tier:true},
  primary_pdf_url: file,
  clickable_links: [{label:"DOI",url:"https://doi.org/10.1234/sample.0"}, {label:"OpenAlex",url:"https://example.org/article"},
    {label:"Nature",url:file,kind:"pdf"}, {label:"PMC",url:"https://example.org/2.pdf",isDirectPdf:true}],
  oa_locations:[{provider:"Nature",url:file}, {provider:"DOAJ",url:"https://example.org/open"}]
});
Object.assign(papers[1], {year:2023, citation_count:62, index:2, authors:lead.authors.slice(2,5), abstract:"Our results show how metal sites affect charge transfer at the interface between the light absorber and the catalyst. Changing the support shifts the onset of hydrogen evolution and improves stability."});
papers[2].index = 3;
papers[2].abstract = "A comparison of cobalt and nickel cocatalysts for water splitting in neutral solutions.";
data.activeRun.run.humanSummary = {title:"CdS photocatalytic hydrogen evolution", subtitle:"OpenAlex / Crossref"};
data.activeRun.run.source_status = {OpenAlex:{status:"ok",fetched:3}, Crossref:{status:"ok",fetched:2}};
data.recentRuns = data.runNavHistory = [
  {runId:"older", humanTitle:"检索：Photocatalysis under visible light", count:12},
  {runId:"example", humanTitle:data.activeRun.run.humanSummary.title, count:3}
];
for (const k of ["sciverse_api_key","easyscholar_secret_key","ai4scholar_api_key","serper_api_key","exa_api_key"])
  data.configStatus[k]={configured:true, source:k === "exa_api_key" ? "panel" : "systemEnv"};
"""


WAIT_FOR_REPLY = """
if (req.params?.name === "explore_related") {
  window.queries ||= [];
  window.queries.push((fail=false) => source.postMessage({jsonrpc:"2.0", id:req.id, result:fail?
    {isError:true, content:[{text:"来源拒绝访问"}]}:
    {structuredContent:{...data, recentRuns:[...data.recentRuns,{runId:"ref", count:1}],
      subRun:{runId:"ref", papers:[papers[1]]}}}
  },"*"));
  return;
}
"""


def capture(page, frame, out, name):
    page.mouse.move(0, 0)
    frame.locator("body").evaluate("""b => Promise.allSettled(b.getAnimations({subtree:true})
      .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished))""")
    assert frame.locator("body").evaluate("() => document.documentElement.scrollWidth <= innerWidth"), name
    page.screenshot(path=out / f"{name}.png", animations="disabled")


def check_lookup(page, frame, out, width):
    f = frame.locator
    f('[data-reader="related"]').click()
    btn = f('.drw-rel-btn[data-rel="references"]')
    btn.click()
    status = f("#lookupStatus")
    status.wait_for()
    assert not f("#bannerBox").is_visible()
    assert f("#btnExecSearch").is_enabled()
    status.locator(".elapsed").filter(has_text="秒").wait_for()
    capture(page, frame, out, f"waiting-{width}")
    status.locator("button").press("Enter")
    assert btn.evaluate("el => el === document.activeElement")
    page.evaluate("queries[0]()")
    btn.click()
    page.wait_for_function("queries.length === 2")
    page.evaluate("queries[1](true)")
    status.filter(has_text="来源拒绝访问").wait_for()
    assert not f("#drwSubPapersList").count()
    btn.click()
    page.wait_for_function("queries.length === 3")
    page.evaluate("queries[2]()")
    f("#drwSubPapersList").wait_for()
    assert f("#drwInlineRelatedMount").evaluate("el => document.activeElement === el")
    f("#btnBackToList").click()
    f("#btnRunPath").click()
    f(".run-path-item[aria-current=page]").wait_for()
    assert f("#runPathList ol .run-path-item").count() == 1
    capture(page, frame, out, f"path-{width}")
    page.keyboard.press("Escape")
    assert f("#btnRunPath").evaluate("el => el === document.activeElement")
    f("#mainPapersList > .paper-card .paper-title button").first.click()


def check_graph_geometry(frame):
    measured = frame.locator("#graphSvg").evaluate("""svg => {
        const labels = [...svg.querySelectorAll('.node-label')].filter(label =>
            getComputedStyle(label).visibility === 'visible' && !label.closest('.muted'));
        const shapes = [...svg.querySelectorAll('.node-main'), ...labels].map(n => n.getBoundingClientRect());
        const nodes = shapes.slice(0, shapes.length - labels.length);
        const frame = svg.getBoundingClientRect();
        let overlaps = 0;
        for (let i = nodes.length; i < shapes.length; i++) {
            const a = shapes[i];
            for (const b of shapes.slice(0, i)) {
                if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) overlaps++;
            }
        }
        const span = Math.max(...nodes.map(n=>n.bottom)) - Math.min(...nodes.map(n=>n.top));
        return {overlaps, labels: labels.length, coverage: span/frame.height};
    }""")
    assert measured["overlaps"] == 0 and measured["labels"] >= 1, measured


def check_graph(page, frame, out, width):
    page.evaluate("""() => {
        const nodes = ["Chen","Huang","Lin","Nguyen","Zhou","Smith","Patel","Li","Reed"].map((name, i) => {
            const year = [2024,2024,2022,2020,2021,2021,2025,2023,null][i];
            const paper = {...papers[i % 3], paper_key:"g" + i, year};
            return {id:paper.paper_key, paper, year, title:paper.title, firstAuthor:name, citationCount:104-i*7,
                shortLabel:name+" "+(year || ""), role:["seed","seed","reference","citation","recommendation",
                    "reference","citation","citation","basket"][i]};
        });
        const edges = [[0,2],[1,2],[0,3],[0,4,"similar"],[5,2],[7,1],[1,5],[6,0],[3,8,"coauthor"],[7,8],[2,4]]
            .map(([a,b,t])=>({source:nodes[a].id,target:nodes[b].id,type:t||"cites"}));
        frame.contentWindow.postMessage({jsonrpc:"2.0", method:"ui/notifications/tool-result",
            params:{structuredContent:{...data,graphData:{nodes,edges}}}}, "*");
    }""")
    f = frame.locator
    f("[data-tab=graph]").click()
    f("#graphSvg .node-label[transform]").first.wait_for(state="attached")
    f("#graphFilterToggle").click()
    f('.graph-edge-chk[value="cites"]').uncheck()
    assert f(".graph-edge-line").count() == 2
    f('.graph-edge-chk[value="cites"]').check()
    f("#graphFilterToggle").click()
    for layout in ("force", "timeline"):
        if layout == "timeline":
            f('[data-layout="timeline"]').click()
        # Let the solver settle before capturing. Assertions use the live DOM geometry.
        f("#graphSvg").evaluate("""el => new Promise(done => {
            let frames = 45;
            const step = () => --frames ? requestAnimationFrame(step) : done();
            requestAnimationFrame(step);
        })""")
        check_graph_geometry(frame)
        capture(page, frame, out, f"graph-{layout}-{width}")
    f('.timeline-year-col[data-year-key="2024"]').press("Enter")
    assert f(".timeline-year-group .timeline-paper-row").count() == 2
    assert f('.timeline-year-col[data-year-key="2024"]').evaluate("n=>n===document.activeElement")
    f("[data-tab=results]").click()


def exercise(page, frame, out, width, baseline):
    def shot(view):
        capture(page, frame, out, f"{view}-{width}")

    page.set_viewport_size({"width": width, "height": 820})
    frame.locator("[data-tab=results]").click()
    shot("results")
    item = frame.locator("#mainPapersList > .paper-card").first
    if not baseline:
        f = frame.locator
        assert not f(".bulk-tools").is_visible()
        f("#filterPapers").press("Enter")
        f('[data-flt="has_pdf"]').click()
        assert f("#runTally").inner_text() == "1 / 3 篇论文"
        f("#resultKeywordInput").fill("nothing here")
        f(".no-matches button").click()
        assert f("#mainPapersList > .paper-card").count() == 3
        f("#filterPapers").click()
        item.locator(".paper-select-chk").check()
        assert f("#chkSelectAllPapers").evaluate("n => n.indeterminate")
        f("#clearPaperSelection").click()
        assert not f(".bulk-tools").is_visible()
        item.locator(".abs-toggle-link").click()
        assert item.locator(".snippet-box").evaluate("e => e.scrollHeight <= e.clientHeight + 1")
        item.locator(".abs-toggle-link").click()
        assert item.locator(".more-actions button:visible").count() == 0
        assert item.locator(".paper-title").bounding_box()["y"] < 430
    item.locator('.more-actions summary, [data-paper-tool="actions"]').first.click()
    shot("actions")
    item.locator(".paper-title button").first.click()
    shot("read")
    if not baseline:
        assert f("#readerQueue").is_visible() == (width >= 1024)
        if width >= 1024:
            f('[data-read-index="1"]').click()
            assert f("#detailTitle").inner_text().startswith("Charge transfer")
            f('[data-read-index="0"]').press("Enter")
        assert f("#reader-files .source-row .dl-pdf-btn").count() == 2
        assert f(".reader-page:visible").count() == 1
        assert f("#reader-read").is_visible()
        assert f(".reader-text").first.inner_text().startswith("The selective")
        assert f("#reader-related").evaluate("e => getComputedStyle(e).overflowY !== 'scroll'")
        for view in ["related", "files", "record"]:
            frame.locator(f'[data-reader="{view}"]').click()
            assert f("#reader-" + view).is_visible()
            assert f(".reader-page:visible").count() == 1
            shot(view)
        if width in (390, 685, 1440):
            check_lookup(page, frame, out, width)
    frame.locator("#btnBackToList").click()
    frame.locator("#btnToggleConfig").click()
    shot("settings")
    if not baseline:
        assert not frame.locator("#configPanel input:visible").count()
        editor = frame.locator(".config-item:has(#cfgAi4scholarKey)")
        editor.locator("summary").press("Enter")
        field = editor.locator("input")
        field.fill("synthetic")
        editor.locator(".api-vis-btn").click()
        assert field.get_attribute("type") == "text"
        frame.locator(".config-item:has(#cfgSciverseKey)").locator("summary").press("Space")
        assert frame.locator(".config-item[open]").count() == 1
        editor.locator('input[type="password"]').wait_for(state="attached")
        assert field.input_value() == "synthetic"
        assert frame.locator("#badgeAi4scholarKey").text_content() == "待保存"
        assert frame.locator("#btnSaveConfig").is_visible()
        shot("settings-edit")
    frame.locator("#btnCloseConfig").click()
    if not baseline:
        check_graph(page, frame, out, width)
    if not baseline and width in (390, 685, 1440):
        page.evaluate("""frame.contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/host-context-changed",
            params:{theme:"dark"}}, "*")""")
        frame.locator('[data-theme="dark"]').wait_for()
        frame.locator("#mainPapersList .paper-title button").first.click()
        shot("read-dark")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "dist/reader")
    parser.add_argument("--panel", type=Path, default=PANEL)
    parser.add_argument("--baseline", action="store_true")
    parser.add_argument("--width", nargs="+", type=int, default=[685, 390, 320, 768, 1440])
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium", headless=True)
        page = browser.new_page(locale="zh-CN")
        page.set_default_timeout(9000)
        page.on("pageerror",lambda exc: errors.append(str(exc)))
        page.route("**/*", lambda route: route.abort())
        for width in args.width:
            fixture = HOST.replace('addEventListener("message"', RICH + 'addEventListener("message"')
            page.set_content(fixture.replace('source.postMessage({jsonrpc:', WAIT_FOR_REPLY + 'source.postMessage({jsonrpc:'))
            page.locator("iframe").evaluate("(el, html) => el.srcdoc = html", args.panel.read_text(encoding="utf-8"))
            frame = page.frame_locator("iframe")
            frame.locator("#btnJumpFullResults").wait_for()
            exercise(page, frame, args.out, width, args.baseline)
            assert not errors, errors
            page.goto("about:blank")
            print(width, "ok")
        browser.close()


if __name__ == "__main__":
    main()
