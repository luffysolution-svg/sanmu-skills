"""Keep sizing and typography in the shared workbench token scale."""
from pathlib import Path
import re
import sys

PANEL = Path(__file__).resolve().parents[2] / "assets/panel.html"
# The workbench is a single offline document. Scan static CSS and all its HTML
# templates, including inline styles created at runtime by paper renderers.
SIZES = re.compile(
    r'(?<![\w-])(?P<key>(?:row-|column-)?gap|(?:margin|padding)(?:-[\w-]+)?|border-radius|'
    r'font(?:-size)?|(?:min-|max-)?(?:width|height|block-size|inline-size)|flex(?:-basis)?)'
    r'\s*:\s*(?P<val>[^";}\n<]*\d(?:px|rem)\b[^";}\n<]*)'
)


def violations(text):
    for chunk in re.finditer(r'''<style>([\s\S]*?)</style>|\bstyle=(["'])(.*?)\2''', text):
        css = chunk.group(1) or chunk.group(3) or ""
        for found in SIZES.finditer(css):
            start = chunk.start(1 if chunk.group(1) else 3) + found.start()
            line = text.count("\n", 0, start) + 1
            prefix = text[text.rfind("\n", 0, start) + 1:start]
            if ("@media" in prefix or "@container" in prefix) and "{" not in prefix:
                continue
            yield line, found.group(0).strip()


if __name__ == "__main__":
    panel = PANEL.read_text(encoding="utf-8")
    assert len(list(violations('<style>.x{gap:7px}</style><b style="width:42px">'))) == 2
    failures = list(violations(panel))
    sheet = panel.split("<style>", 1)[1].split("</style>", 1)[0]
    if sheet.count("{") != sheet.count("}"):
        failures.append((1, "unbalanced stylesheet blocks"))
    defined = set(re.findall(r"(--[\w-]+)\s*:", panel))
    for token in set(re.findall(r"var\((--[\w-]+)", panel)) - defined:
        if not token.startswith("--color-"):
            failures.append((1, f"undefined variable {token}"))
    for line, declaration in failures:
        print(f"{PANEL.name}:{line}: use a design token for {declaration}")
    if failures:
        sys.exit(f"{len(failures)} sizes bypass the workbench scale. See DESIGN.md.")
    print("Shared CSS and inline templates use design tokens.")
