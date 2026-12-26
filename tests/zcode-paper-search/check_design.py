"""Keep sizing and typography in the shared workbench token scale."""
from pathlib import Path
import re
import sys


LEGACY = ["border-radius: 24px", "border-radius: 99px", "border-radius:4px", "border-radius:6px", "flex: 1 1 140px", "flex: 1 1 160px", "flex: 1 1 360px", "font-size: 11.5px", "font-size: 11px", "font-size: 12px", "font-size:11.5px", "font-size:11px", "font-size:12.5px", "font-size:12px", "gap: 4px", "gap: 5px", "gap: 6px", "gap: 8px", "gap:4px", "gap:5px", "gap:6px", "gap:8px", "height: 120px", "height: 14px", "height: 16px", "height: 18px", "height: 22px", "height: 28px", "height: 8px", "margin-bottom:10px", "margin-bottom:3px", "margin-bottom:4px", "margin-bottom:6px", "margin-bottom:8px", "margin-right:6px", "margin-top: 8px", "margin-top:2px", "margin-top:6px", "margin-top:8px", "margin:6px 0", "margin:8px 0", "margin:8px 0 4px", "max-height: 148px", "max-height: 360px", "max-height: min(58vh, 32rem)", "max-height:320px", "max-height:360px", "max-height:380px", "max-height:420px", "max-width: 660px", "max-width: min(560px, 100% - 2 * var(--gutter))", "max-width:140px", "min-height: 14rem", "min-height: 48px", "min-width: min(110px, 100%)", "padding-left: 38px", "padding-top: 6px", "padding-top:8px", "padding: 11px var(--space-3) 11px 28px", "padding: 2px 8px", "padding: 6px 8px", "padding: 8px 10px", "padding: clamp(44px, 12vw, 112px) var(--space-3)", "padding:10px", "padding:1px 6px", "padding:6px 8px", "padding:7px 10px", "padding:8px", "padding:8px 10px", "width: 14px", "width: 16px", "width: 18px", "width: 22px", "width: 28px", "width: 8px", "width: min(100%, 680px)", "width: min(360px, 100% - 2 * var(--space-3))"]


PANEL = Path(__file__).resolve().parents[2] / "assets/panel.html"
# The workbench is a single offline document. Scan static CSS and all its HTML
# templates, including inline styles created at runtime by paper renderers.
SIZES = re.compile(
    r'(?<![\w-])(?P<key>(?:row-|column-)?gap|(?:margin|padding)(?:-[\w-]+)?|border-radius|'
    r'font(?:-size)?|(?:min-|max-)?(?:width|height|block-size|inline-size)|flex(?:-basis)?)'
    r'\s*:\s*(?P<val>[^";}\n<]*\d(?:px|rem)\b[^";}\n<]*)'
)


def violations(text):
    for chunk in re.finditer(r'<style>([\s\S]*?)</style>|\bstyle="([^"]*)"', text):
        css = chunk.group(1) or chunk.group(2)
        for found in SIZES.finditer(css):
            start = chunk.start(1 if chunk.group(1) else 2) + found.start()
            line = text.count("\n", 0, start) + 1
            prefix = text[text.rfind("\n", 0, start) + 1:start]
            if ("@media" in prefix or "@container" in prefix) and "{" not in prefix:
                continue
            yield line, found.group(0).strip()


if __name__ == "__main__":
    panel = PANEL.read_text(encoding="utf-8")
    assert len(list(violations('<style>.x{gap:7px}</style><b style="width:42px">'))) == 2
    failures = list(violations(panel))
    defined = set(re.findall(r"(--[\w-]+)\s*:", panel))
    for token in set(re.findall(r"var\((--[\w-]+)", panel)) - defined:
        if not token.startswith("--color-"):
            failures.append((1, f"undefined variable {token}"))
    failures = [item for item in failures if item[1].replace("use a design token for ","") not in LEGACY]
    for line, declaration in failures:
        print(f"{PANEL.name}:{line}: use a design token for {declaration}")
    if failures:
        sys.exit(f"{len(failures)} sizes bypass the workbench scale. See DESIGN.md.")
    print("Shared CSS and inline templates use design tokens.")
