"""Build the public site from an allowlist. Never copy a working tree into Pages."""

from pathlib import Path
import json
import re
import shutil
from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markdown_it import MarkdownIt

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / "dist/pages/sanmu-skills"
BASE = "/sanmu-skills/"
SITE = "https://luffysolution-svg.github.io" + BASE
GITHUB = "https://github.com/luffysolution-svg/sanmu-skills"
VERSION = json.loads((ROOT / "distribution/manifest.json").read_text("utf8"))["version"]
LANGUAGES = {"zh": "", "en": "en/"}
PAGES = ("install", "search", "convert", "read", "zotero")
SHORT = {
    "zh": ("安装与升级", "文献检索与引文追踪", "PDF 与课件转换", "论文精读与图表核对", "Zotero 联动"),
    "en": (
        "Installation",
        "Literature search",
        "PDF & slide conversion",
        "Evidence & figures",
        "Zotero integration",
    ),
}
HOME = {
    "zh": (
        "三木科研工作台",
        "在 DeepSeek Harness、Codex 和 Claude Code 中检索论文、追踪引文，将 PDF 和 PPTX 转为 Markdown，对照补充材料精读图表并整理 Zotero 文库。",
    ),
    "en": (
        "Sanmu Research Workbench",
        "Find papers, trace citations, convert PDFs and slides to Markdown, and check figures against supplementary data in DeepSeek Harness, Codex and Claude Code.",
    ),
}
md = MarkdownIt("commonmark").enable("table")
template = Environment(
    loader=FileSystemLoader(HERE),
    autoescape=True,
    undefined=StrictUndefined,
    trim_blocks=True,
    lstrip_blocks=True,
).get_template("page.html")


def article(slug, lang):
    src = (
        (HERE / "content" / f"{slug}.{lang}.md")
        .read_text("utf8")
        .replace("{{version}}", VERSION)
        .replace(SITE, BASE)
    )
    heading, intro, rest = src.strip().split("\n\n", 2)
    sections = []
    for block in re.split(r"^## ", rest, flags=re.M)[1:]:
        label, body = block.split("\n", 1)
        text, anchor = label.rstrip("}").rsplit(" {#", 1)
        sections.append(dict(title=text, id=anchor, html=md.render(body), text=body.strip()))
    if not sections or len({s["id"] for s in sections}) != len(sections):
        raise ValueError(slug)
    return heading.removeprefix("# "), intro, sections


def main():
    media = OUT / "media"
    media.mkdir(parents=True, exist_ok=True)
    for name in ["style.css", "site.js", "landscape.webp", "mark.svg", "share.png"]:
        shutil.copyfile(HERE / "static" / name, media / name)
    for name in ("search.png", "results.png", "read.png", "network.png", "timeline.png", "tour.gif"):
        shutil.copyfile(ROOT / "docs/showcases/workbench" / name, media / name)
    shutil.copyfile(ROOT / "docs/showcases/qq-group.jpg", media / "qq-group.jpg")
    urls = []
    for lang, prefix in LANGUAGES.items():
        english = lang == "en"
        directory = OUT / prefix
        directory.mkdir(exist_ok=True)
        pages = dict(zip(PAGES, SHORT[lang]))
        index = []
        for slug in ("", *PAGES):
            tail = slug + "/" if slug else ""
            title, intro, sections = article(slug, lang) if slug else (*HOME[lang], [])
            canonical = SITE + prefix + tail
            urls.append(canonical)
            alternates = {code: SITE + path + tail for code, path in LANGUAGES.items()}
            if slug:
                for s in sections:
                    index.append(
                        {
                            "name": pages[slug],
                            "title": s["title"],
                            "url": tail + "#" + s["id"],
                            "text": s["text"],
                        }
                    )
            data = {
                "@context": "https://schema.org",
                "@type": "TechArticle" if slug else "WebSite",
                "url": canonical,
                "name": title,
                "description": intro,
                "inLanguage": "en" if english else "zh-CN",
                "image": SITE + "media/share.png",
                "author": {"@type": "Person", "name": "Sanmu (Wu Sen)", "url": GITHUB},
                "about": {
                    "@type": "SoftwareApplication",
                    "name": "Sanmu Research Workbench",
                    "alternateName": "三木科研工作台",
                    "applicationCategory": "EducationalApplication",
                    "softwareVersion": VERSION,
                    "url": SITE + prefix,
                    "downloadUrl": GITHUB + "/releases/latest",
                    "license": GITHUB + "/blob/main/LICENSE",
                },
            }
            if slug:
                data["headline"] = title
                data["articleSection"] = [s["title"] for s in sections]
            html = template.render(
                en=english,
                base=BASE,
                root=BASE + prefix,
                media=BASE + "media/",
                lang=lang,
                slug=slug,
                title=title,
                intro=intro,
                sections=sections,
                canonical=canonical,
                alternates=alternates,
                site=SITE,
                github=GITHUB,
                pages=pages,
                version=VERSION,
                schema=data,
                home=HOME[lang][0],
            )
            (directory / slug).mkdir(exist_ok=True)
            (directory / slug / "index.html").write_text(html, "utf8")
        (directory / "search.json").write_text(json.dumps(index, ensure_ascii=False), "utf8")
    xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    xml += "".join(f"  <url><loc>{u}</loc></url>\n" for u in urls)
    (OUT / "sitemap.xml").write_text(xml + "</urlset>\n", "utf8")
    guide = [
        "# Sanmu Research Workbench · 三木科研工作台",
        "",
        "> Three Agent Skills and a workbench for academic search, document conversion and evidence review.",
        "",
    ]
    for lang, prefix in LANGUAGES.items():
        guide += [f"## {HOME[lang][0]}", "", f"- [{HOME[lang][0]}]({SITE}{prefix})"]
        for slug, name in zip(PAGES, SHORT[lang]):
            guide.append(f"- [{name}]({SITE}{prefix}{slug}/)")
        guide.append("")
    guide += ["## Source", "", f"- [GitHub]({GITHUB})", f"- [Releases]({GITHUB}/releases)"]
    (OUT / "llms.txt").write_text("\n".join(guide) + "\n", "utf8")
    print(f"{len(urls)} pages for {VERSION} in {OUT}")


if __name__ == "__main__":
    main()
