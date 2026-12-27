"""Exercise research shortcuts, memory, local excerpts and graph controls through the actual UI."""
from playwright.sync_api import sync_playwright

from check_layout import HOST, PANEL, ROOT
from check_reader import capture

SETUP = """
Object.assign(papers[0], {doc2md_md_path: "article.md", doc2md_job_id: "local", local_pdf_path: "article.pdf"});
data.evidenceMap = {"sample-0": {readingNote: "实验结论与局限"}};
data.recentRuns = [{runId:"example", title:"Water", count:3}];
data.settings.uiPalette = "slate";
data.graphData = {nodes: papers.map((p, i) => ({id:p.paper_key, paper:p, role:i ? "citation" : "seed",
  title:p.title, shortLabel:"Lin " + p.year, year:p.year})), edges:[]};
const requests = [];
const plot = document.createElement("canvas");
plot.width = 320;
plot.height = 110;
const ctx = plot.getContext("2d");
ctx.fillStyle = "#f2f5f8";
ctx.fillRect(0,0,320,110);
ctx.fillStyle = "#385d79";
ctx.font = "13px sans-serif";
ctx.fillText("A", 16, 32);
ctx.fillText("B", 16, 62);
ctx.fillText("C", 16, 92);
[120, 236, 192].forEach((v,i) => ctx.fillRect(38, 19+i*30, v, 16));
const figure = plot.toDataURL();
let previewCount = 0;
"""
REPLY = """
if (req.method === "tools/call") {
  const {name, arguments: args} = req.params;
  requests.push(req.params);
  if (name === "manage_runs" && args.operation === "search") {
    result.structuredContent = {history:{total:1,items:[{key:"sample-0", runId:"example", title:papers[0].title, tags:["光催化"],note:"对照实验"}]}};
  }
  if (name === "manage_doc2md") {
    const markdown = previewCount++ ? "# 实验结果\\n三组催化剂的相对产氢量（示例数据）" : "<img src=x onerror=alert(1)>";
    result.structuredContent = {excerpt:{markdown,figures:[figure,"https://invalid.example/image.png"]}};
  }
  if (name === "save_config") result.structuredContent = {appearance: args};
}
"""


def exercise(page, width, out):
    page.set_viewport_size({"width": width, "height": 860})
    content = HOST.replace('addEventListener("message"', SETUP + 'addEventListener("message"')
    page.set_content(content.replace("source.postMessage({jsonrpc:", REPLY + "source.postMessage({jsonrpc:"))
    page.locator("iframe").evaluate("(el, html) => el.srcdoc = html", PANEL.read_text(encoding="utf-8"))
    f = page.frame_locator("iframe").locator
    f("#btnJumpFullResults").wait_for()
    assert f("html").get_attribute("data-palette") == "slate"
    f("[data-tab=results]").click()
    page.keyboard.press("j")
    assert f("#mainPapersList .paper-title button").first.evaluate("el=>el===document.activeElement")
    page.keyboard.press("j")
    page.keyboard.press("Enter")
    assert "Charge transfer" in f("#detailTitle").inner_text()
    page.keyboard.press("k")
    assert "Single-atom" in f("#detailTitle").inner_text()
    page.keyboard.press("s")
    page.wait_for_function("requests.some(r=>r.name==='manage_basket')")
    f("[data-reader=files]").click()
    f("#reader-files .excerpt-btn").click()
    preview = f("#reader-files .document-excerpt:not(.note)")
    preview.wait_for()
    assert preview.locator("img").count() == 1 and "<img" in preview.inner_text()
    f("#reader-files .excerpt-btn").click()
    f("#reader-files .excerpt-btn").click()
    preview.wait_for()
    assert preview.locator("img").evaluate("async el=>{await el.decode();return el.naturalWidth}") == 320
    assert "已有精读笔记" in f("#reader-files").inner_text()
    capture(page, page.frame_locator("iframe"), out, f"excerpt-{width}")
    page.keyboard.press("Escape")
    assert not preview.count()
    page.keyboard.press("Escape")
    page.keyboard.press("/")
    assert f("#qSearch").evaluate("el=>el===document.activeElement")
    f("#qSearch").evaluate("el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true,isComposing:true}))")
    page.keyboard.type("jk?s")
    assert f("#qSearch").input_value() == "jk?s"
    f("[data-tab=runs]").tap()
    page.keyboard.press("?")
    f("#shortcutDialog").wait_for()
    capture(page, page.frame_locator("iframe"), out, f"shortcuts-{width}")
    page.keyboard.press("Escape")
    f("#historyQuery").fill("光催化")
    f("#historyQuery").press("Enter")
    f("#historyMatches [data-hit]").wait_for()
    capture(page, page.frame_locator("iframe"), out, f"history-{width}")
    f("#historyMatches [data-hit]").click()
    f("#btnBackToList").click()
    f("#historyClear").tap()
    f("[data-tab=graph]").click()
    f("#graphHint").wait_for()
    f("#graphFilterToggle").click()
    f("#graphColor").select_option("year")
    assert f(".graph-node-g").first.get_attribute("aria-label").startswith("2025")
    f("#graphFocus").check()
    assert f(".graph-node-g").count() == 1
    f("#graphFocus").uncheck()
    assert f(".graph-node-g").count() == 3
    capture(page, page.frame_locator("iframe"), out, f"graph-{width}")
    page.evaluate("""() => {
      const nodes = Array.from({length:60}, (_,i) => ({
        ...data.graphData.nodes[0], id: "n"+i, shortLabel: "Year "+i,
        year: 2000 + i % 25, inBasket: i === 0, paper: {...papers[0], paper_key:"n"+i, venue_rank:{jcr:"Q"+(i%4+1)}}
      }));
      data.graphData = {nodes, centerNodeId:"n0",
        edges:nodes.slice(1).map((n,i)=>({source:"n"+i,target:n.id,type:"cites"}))};
      frame.contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",
        params:{structuredContent:data}},"*");
    }""")
    f(".graph-node-g").nth(59).wait_for(state="attached")
    f("#graphColor").select_option("quartile")
    assert f(".graph-node-g").nth(3).get_attribute("aria-label").startswith("Q4")
    f("#graphColor").select_option("saved")
    assert f(".graph-node-g").first.get_attribute("aria-label").startswith("已收藏")
    f("#graphFocus").check()
    assert f(".graph-node-g").count() == 2
    f("#graphFocus").uncheck()
    assert f(".graph-node-g").count() == 60
    f("#btnToggleConfig").click()
    f("summary").filter(has_text="外观与纸色").click()
    f("#uiLanguage").select_option("en")
    f('[data-palette-choice="pine"]').click()
    page.wait_for_function("requests.some(r=>r.arguments.uiPalette==='pine')")
    assert f("[data-tab=results]").get_attribute("aria-label") == "Hits"
    f("body").evaluate("""() => {document.execCommand = () => {
      window.copied = document.activeElement.value; return true;
    }}""")
    f("#copyDiagnostics").click()
    report = f("body").evaluate("()=>window.copied")
    assert "manage_runs" in report and "光催化" not in report and "sample-0" not in report
    f("#btnCloseConfig").click()
    assert f("body").evaluate("()=>document.documentElement.scrollWidth<=innerWidth")
    page.goto("about:blank")


if __name__ == "__main__":
    out = ROOT / "dist/layout-after/workbench"
    out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chromium", headless=True)
        page = browser.new_page(locale="zh-CN", reduced_motion="reduce", has_touch=True)
        page.set_default_timeout(5000)
        print("Chromium", browser.version)
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.route("**/*", lambda route: route.abort())
        for width in [390, 768, 1440, 320]:
            exercise(page, width, out)
            assert not errors, errors
            print(width, "ok")
        browser.close()
