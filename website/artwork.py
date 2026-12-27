import base64
from pathlib import Path
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chromium")
    p = browser.new_page(viewport={"width": 1200, "height": 630})
    p.set_content(
        """<!doctype html><html lang="zh-CN"><style>body{margin:0;background:#faf9f5;color:#232b26;font-family:system-ui}canvas{position:absolute;bottom:10px;right:0;width:888px;mask-image:linear-gradient(90deg,transparent,#000 42%)}section{position:absolute;top:98px;left:85px}h1{font: bold 70px SimSun;margin:34px 0 26px}b{letter-spacing:.18em;font-size:18px;color:#35614e}p{font-size:25px;color:#35614e}</style><canvas id="landscape" width="1600" height="860"></canvas><section><b>SANMU RESEARCH WORKBENCH</b><h1>三木科研工作台</h1><p>文献检索 · 文档转换 · 论文精读</p></section>"""
    )
    p.add_script_tag(path="website/static/landscape.js")
    raw = p.evaluate("document.querySelector('canvas').toDataURL('image/webp',.92)")
    Path("website/static/landscape.webp").write_bytes(base64.b64decode(raw.split(",")[1]))
    p.screenshot(path="website/static/share.png")
    browser.close()
