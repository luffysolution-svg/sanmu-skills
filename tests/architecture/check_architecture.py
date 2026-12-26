#!/usr/bin/env python3
"""Automated architecture constraint guard for sanmu-skills.

Enforces:
1. Single-file bundle parity (`src/` -> `scripts/mcp-server.mjs`, `assets/panel.html`)
   and ZCode shell mirror parity, with zero `src/` leakage into packaged archives.
2. Acyclic, layered ES module dependency graph under `src/shared/` and `src/mcp/`.
3. Python skill independence, intra-skill acyclicity, and function-size budgets.
4. Modular source file-size budgets and explicit numeric ordering for panel slices.
5. Cross-file version and credential contract parity (`contracts.mjs`, `runtime.mjs`, `dsh-plugin.mjs`).
6. Forbidden pattern checks (no DOM monkey-patches, no native `confirm()`, no maintainer paths).
"""

import ast
from graphlib import CycleError, TopologicalSorter
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "distribution"))

import assemble  # noqa: E402
import build  # noqa: E402


MAX_LINES_SHARED_MJS = 350
MAX_LINES_MCP_MJS = 900
MAX_LINES_PANEL_CSS = 500
MAX_LINES_PANEL_JS = 960
MAX_LINES_PANEL_TEMPLATE = 1000
MAX_PY_FUNCTION_LINES = 250

GENERIC_REL_IMPORT_RE = re.compile(
    r'^\s*import\s+[^;\n]+?\s+from\s+["\'](\.\.?/[^"\']+)["\']',
    re.M,
)
CONTRACT_ENV_ARRAY_RE = re.compile(r'\benv:\s*\[([^\]]+)\]')
STRING_LITERAL_RE = re.compile(r'["\']([^"\']+)["\']')
MAINTAINER_LEAK_RE = re.compile(r'wusen-skills|[A-Z]:[\\/]个人知识库', re.I)


def _rel(path: Path) -> str:
    return path.resolve().relative_to(ROOT.resolve()).as_posix()


def check_bundles_and_mirrors(errors: list[str]) -> None:
    try:
        assemble.sync_bundles(ROOT, check=True)
    except ValueError as exc:
        errors.append(f"bundle drift: {exc}")

    try:
        build.sync_shell(ROOT, check=True)
    except ValueError as exc:
        errors.append(f"shell mirror drift: {exc}")

    try:
        _release, selected = build.validate(ROOT)
    except (ValueError, SystemExit) as exc:
        errors.append(f"build.validate() failed: {exc}")
        return

    for rel in selected:
        if rel.startswith(("src/", "tests/")):
            errors.append(f"packaging leak: non-runtime source {rel} included in release archive")


def check_esm_dag_and_layers(errors: list[str]) -> None:
    src_modules = sorted(
        list((ROOT / "src/shared").glob("*.mjs"))
        + list((ROOT / "src/mcp").rglob("*.mjs"))
    )
    if not src_modules:
        errors.append("missing modular JS sources under src/shared/ and src/mcp/")
        return

    graph: dict[str, set[str]] = {}
    for mod in src_modules:
        rel = _rel(mod)
        text = mod.read_text(encoding="utf-8")
        deps: set[str] = set()
        for match in GENERIC_REL_IMPORT_RE.finditer(text):
            spec = match.group(1)
            target = (mod.parent / spec).resolve()
            if not target.is_file():
                errors.append(f"broken import in {rel}: {spec}")
                continue
            target_rel = _rel(target)
            deps.add(target_rel)

            # Layer direction rules
            if rel.startswith("src/shared/"):
                if not target_rel.startswith("src/shared/"):
                    errors.append(f"layer violation: shared module {rel} imports {target_rel}")
            elif rel.startswith("src/mcp/tools/"):
                if target_rel in ("src/mcp/index.mjs", "src/mcp/protocol.mjs") or not target_rel.startswith(("src/shared/", "src/mcp/")):
                    errors.append(f"layer violation: tool module {rel} imports {target_rel}")
            elif rel.startswith("src/mcp/"):
                if not target_rel.startswith(("src/shared/", "src/mcp/")):
                    errors.append(f"layer violation: mcp module {rel} imports {target_rel}")
                if target_rel.startswith("src/mcp/tools/") and rel not in ("src/mcp/protocol.mjs", "src/mcp/index.mjs"):
                    errors.append(f"layer violation: lower mcp module {rel} imports tool layer {target_rel}")
                if target_rel == "src/mcp/index.mjs":
                    errors.append(f"layer violation: {rel} imports entrypoint src/mcp/index.mjs")

            if target_rel.startswith(("distribution/", "tests/", "scripts/")):
                errors.append(f"layer violation: {rel} statically imports outside src/: {target_rel}")

        graph[rel] = deps

    try:
        TopologicalSorter(graph).prepare()
    except CycleError as exc:
        errors.append("circular ESM dependency: " + " -> ".join(exc.args[1]))


def _py_imports(script: Path):
    tree = ast.parse(script.read_text(encoding="utf-8-sig"), filename=str(script))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            yield node.module.split(".")[0]
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                yield alias.name.split(".")[0]


def check_python_skills(errors: list[str]) -> None:
    skills_root = ROOT / "skills"
    packages = {
        folder: {file.stem: file for file in sorted(folder.glob("*.py"))}
        for folder in sorted(skills_root.glob("*/scripts"))
    }
    if not packages:
        errors.append("no Python skill scripts found under skills/*/scripts")
        return

    all_module_names = set().union(*packages.values())
    for folder, files in packages.items():
        graph: dict[str, set[str]] = {}
        for name, script in files.items():
            imported = all_module_names.intersection(_py_imports(script))
            cross_skill = imported - files.keys()
            if cross_skill:
                errors.append(f"cross-skill Python import in {_rel(script)}: {sorted(cross_skill)}")
            graph[name] = imported & files.keys()

            tree = ast.parse(script.read_text(encoding="utf-8-sig"), filename=str(script))
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    span = (node.end_lineno or node.lineno) - node.lineno + 1
                    if span > MAX_PY_FUNCTION_LINES:
                        errors.append(
                            f"Python function budget exceeded ({span} > {MAX_PY_FUNCTION_LINES} lines): "
                            f"{_rel(script)}:{node.lineno} {node.name}()"
                        )
        try:
            TopologicalSorter(graph).prepare()
        except CycleError as exc:
            errors.append(f"circular Python imports in {folder.parent.name}: " + " -> ".join(exc.args[1]))


def check_module_size_budgets(errors: list[str]) -> None:
    def check_glob(pattern: str, limit: int, require_numbered: bool = False) -> None:
        files = sorted(ROOT.glob(pattern))
        if not files:
            errors.append(f"no files matched modular pattern: {pattern}")
            return
        for path in files:
            rel = _rel(path)
            if require_numbered and not re.match(r"^\d{2}-", path.name):
                errors.append(f"panel slice filename must use NN- ordering prefix: {rel}")
            lines = len(path.read_text(encoding="utf-8").splitlines())
            if lines > limit:
                errors.append(f"module size budget exceeded ({lines} > {limit} lines): {rel}")

    check_glob("src/shared/*.mjs", MAX_LINES_SHARED_MJS)
    check_glob("src/mcp/**/*.mjs", MAX_LINES_MCP_MJS)
    check_glob("src/panel/modules/*.mjs", MAX_LINES_PANEL_JS)
    check_glob("src/panel/styles/*.css", MAX_LINES_PANEL_CSS, require_numbered=True)
    check_glob("src/panel/js/*.js", MAX_LINES_PANEL_JS, require_numbered=True)

    template = ROOT / "src/panel/template.html"
    if not template.is_file():
        errors.append("missing src/panel/template.html")
    else:
        lines = len(template.read_text(encoding="utf-8").splitlines())
        if lines > MAX_LINES_PANEL_TEMPLATE:
            errors.append(f"template size budget exceeded ({lines} > {MAX_LINES_PANEL_TEMPLATE} lines): src/panel/template.html")


def check_contract_parity(errors: list[str]) -> None:
    manifest = json.loads((ROOT / "distribution/manifest.json").read_text(encoding="utf-8"))
    manifest_version = manifest.get("version")
    contracts_text = (ROOT / "src/shared/contracts.mjs").read_text(encoding="utf-8")
    ver_match = assemble.VERSION_RE.search(contracts_text)
    if not ver_match or ver_match.group(1) != manifest_version:
        errors.append(
            f"version mismatch: src/shared/contracts.mjs ({ver_match.group(1) if ver_match else 'missing'}) "
            f"!= distribution/manifest.json ({manifest_version})"
        )

    runtime_text = (ROOT / "scripts/runtime.mjs").read_text(encoding="utf-8")
    dsh_text = (ROOT / "distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs").read_text(encoding="utf-8")

    env_groups = [STRING_LITERAL_RE.findall(m.group(1)) for m in CONTRACT_ENV_ARRAY_RE.finditer(contracts_text)]
    if not env_groups:
        errors.append("failed to parse credential env definitions from src/shared/contracts.mjs")
        return

    for envs in env_groups:
        primary = envs[0]
        user_cfg = f"USER_CONFIG_{primary}"
        if f"'{user_cfg}'" not in dsh_text and f'"{user_cfg}"' not in dsh_text:
            errors.append(f"contract drift: {user_cfg} missing from dsh-plugin.mjs credentialNames")
        for env_name in envs:
            if f'"{env_name}"' not in runtime_text and f"'{env_name}'" not in runtime_text:
                errors.append(f"contract drift: {env_name} missing from scripts/runtime.mjs CREDENTIALS")
            if f"'{env_name}'" not in dsh_text and f'"{env_name}"' not in dsh_text:
                errors.append(f"contract drift: {env_name} missing from dsh-plugin.mjs credentialNames")


def check_forbidden_patterns(errors: list[str]) -> None:
    for js_file in sorted([*(ROOT / "src/panel/js").glob("*.js"), *(ROOT / "src/panel/modules").glob("*.mjs")]):
        text = js_file.read_text(encoding="utf-8")
        rel = _rel(js_file)
        if re.search(r'\bdocument\.getElementById\s*=', text):
            errors.append(f"forbidden DOM monkey-patch in {rel}")
        if re.search(r'(?:window\.)?\bconfirm\s*\(', text):
            errors.append(f"forbidden native confirm() dialog in {rel}")
        if re.search(r'\beval\s*\(|new\s+Function\s*\(', text):
            errors.append(f"forbidden dynamic code execution in {rel}")

    panel_html = (ROOT / "assets/panel.html").read_text(encoding="utf-8")
    if 'callTool("open_panel", {}).catch(() => {});' not in panel_html:
        errors.append("panel startup bootstrap hook missing from assets/panel.html")

    scan_dirs = [
        ROOT / "src",
        ROOT / "scripts",
        ROOT / "distribution/zcode/sanmu-paper-search/scripts",
    ]
    for directory in scan_dirs:
        if not directory.is_dir():
            continue
        for file_path in sorted(directory.rglob("*")):
            if not file_path.is_file() or file_path.suffix not in (".mjs", ".js", ".py", ".html", ".css", ".json"):
                continue
            text = file_path.read_text(encoding="utf-8", errors="ignore")
            match = MAINTAINER_LEAK_RE.search(text)
            if match:
                errors.append(f"maintainer checkout leak ({match.group(0)!r}) in {_rel(file_path)}")


def main() -> int:
    errors: list[str] = []
    check_bundles_and_mirrors(errors)
    check_esm_dag_and_layers(errors)
    check_python_skills(errors)
    check_module_size_budgets(errors)
    check_contract_parity(errors)
    check_forbidden_patterns(errors)

    if errors:
        for item in errors:
            print(f"[ARCH FAIL] {item}", file=sys.stderr)
        print(f"Architecture check failed with {len(errors)} violation(s).", file=sys.stderr)
        return 1

    print(
        "Architecture check passed: bundles/mirrors in sync, ESM & Python DAGs acyclic, "
        "layer boundaries intact, size budgets met, contracts aligned, zero forbidden patterns."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
