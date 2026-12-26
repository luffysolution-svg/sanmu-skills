"""Type-check all legacy panel slices together against the actual ES module exports."""
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "distribution"))
from assemble import PANEL_MODULES, _browser_contracts_snippet


def main():
    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("npm is required")
    dist = ROOT / "dist"
    dist.mkdir(exist_ok=True)
    # DOM selectors in legacy slices are dynamic. Check bindings and inferred state here,
    # and keep the standalone ES modules under the separate strict tsconfig.
    parts = [f'import * as {name} from "../../{path}";' for name, path in PANEL_MODULES]
    parts.extend(["function mount(document) {", _browser_contracts_snippet(ROOT)])
    sources = {}
    for file in sorted((ROOT / "src/panel/js").glob("*.js")):
        sources[sum(part.count("\n") + 1 for part in parts) + 2] = file.relative_to(ROOT)
        parts.extend([f"// {file.name}", file.read_text(encoding="utf-8")])
    parts.append("}")
    with tempfile.TemporaryDirectory(dir=dist) as scratch:
        source = Path(scratch) / "panel.mjs"
        source.write_text("\n".join(parts), encoding="utf-8")
        result = subprocess.run([npm, "exec", "--yes", "--package=typescript@5.9.3", "--", "tsc",
                                 "--allowJs", "--checkJs", "--target", "ES2022", "--module", "NodeNext",
                                 "--noEmit", "--pretty", "false", str(source)], cwd=ROOT, stdout=subprocess.PIPE,
                                text=True, encoding="utf-8", errors="replace")
        if result.returncode:
            for diagnostic in result.stdout.splitlines():
                location = re.match(r"^.*panel\.mjs\((\d+),(\d+)\)", diagnostic)
                if location:
                    line, col = map(int, location.groups())
                    start = max((n for n in sources if n <= line), default=0)
                    if start:
                        diagnostic = f"{sources[start]}({line-start+1},{col})" + diagnostic[location.end():]
                print(diagnostic, file=sys.stderr)
            raise SystemExit(result.returncode)
    print("Panel slice bindings and module calls checked.")


if __name__ == "__main__":
    main()
