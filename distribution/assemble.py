#!/usr/bin/env python3
"""Deterministic zero-dependency single-file bundle assembler for sanmu-skills.

Compiles modular ES modules under `src/shared/` and `src/mcp/` into the
single-file distributable `scripts/mcp-server.mjs`, and assembles modular HTML,
CSS, shared contracts, and JS under `src/panel/` into `assets/panel.html`.
"""

from graphlib import CycleError, TopologicalSorter
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]

NODE_IMPORT_RE = re.compile(
    r'^import\s+\{([^}]*)\}\s+from\s+["\'](node:[^"\']+)["\'];\s*$',
    re.M | re.S,
)
LOCAL_NAMED_IMPORT_RE = re.compile(
    r'^import\s+\{([^}]*)\}\s+from\s+["\'](\.\.?/[^"\']+)["\'];\s*$',
    re.M | re.S,
)
LOCAL_NS_IMPORT_RE = re.compile(
    r'^import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+["\'](\.\.?/[^"\']+)["\'];\s*$',
    re.M,
)
EXPORT_DECL_RE = re.compile(
    r'^export\s+(?=(?:async\s+function|function|const|let|class)\s+([A-Za-z_$][\w$]*)\b)',
    re.M,
)
EXPORT_BLOCK_RE = re.compile(r'^export\s+\{([^}]*)\};\s*$', re.M | re.S)
TOP_LEVEL_AWAIT_MARKER = "// @top-level-await"
VERSION_RE = re.compile(r'export\s+const\s+SANMU_VERSION\s*=\s*"([^"]+)"')


def _module_id(root: Path, path: Path) -> str:
    rel = path.resolve().relative_to(root.resolve()).as_posix()
    stem = re.sub(r"\.m?js$", "", rel)
    return "__mod_" + re.sub(r"[^A-Za-z0-9]+", "_", stem).strip("_")


def _parse_specifiers(raw: str) -> list[tuple[str, str]]:
    items = []
    for part in raw.split(","):
        cleaned = re.sub(r"//[^\n]*", "", part).strip()
        if not cleaned:
            continue
        match = re.fullmatch(
            r"([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?",
            cleaned,
        )
        if not match:
            raise ValueError(f"Unsupported import/export specifier: {cleaned!r}")
        original, alias = match.group(1), match.group(2) or match.group(1)
        items.append((original, alias))
    return items


def _normalize_to_crlf(text: str) -> bytes:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    if not normalized.endswith("\n"):
        normalized += "\n"
    return normalized.replace("\n", "\r\n").encode("utf-8")


def _extract_version(root: Path) -> str:
    contracts = root / "src/shared/contracts.mjs"
    if not contracts.is_file():
        raise ValueError(f"Missing shared contracts module: {contracts}")
    text = contracts.read_text(encoding="utf-8")
    match = VERSION_RE.search(text)
    if not match:
        raise ValueError("SANMU_VERSION not found in src/shared/contracts.mjs")
    return match.group(1)


def _strip_leading_imports(text: str, file_path: Path, root: Path):
    """Extract top-level static imports and return (node_imports, local_deps, rewritten_body)."""
    node_imports: list[tuple[str, list[tuple[str, str]]]] = []
    local_deps: list[Path] = []
    local_bindings: list[str] = []

    def _on_node(match):
        specs = _parse_specifiers(match.group(1))
        node_imports.append((match.group(2), specs))
        return ""

    def _on_local_named(match):
        specs = _parse_specifiers(match.group(1))
        target = (file_path.parent / match.group(2)).resolve()
        if not target.is_file():
            raise ValueError(f"Missing imported module {match.group(2)} from {file_path}")
        local_deps.append(target)
        mod_var = _module_id(root, target)
        destructured = ", ".join(
            orig if orig == alias else f"{orig}: {alias}" for orig, alias in specs
        )
        local_bindings.append(f"const {{ {destructured} }} = {mod_var};")
        return ""

    def _on_local_ns(match):
        alias = match.group(1)
        target = (file_path.parent / match.group(2)).resolve()
        if not target.is_file():
            raise ValueError(f"Missing imported module {match.group(2)} from {file_path}")
        local_deps.append(target)
        mod_var = _module_id(root, target)
        local_bindings.append(f"const {alias} = {mod_var};")
        return ""

    body = NODE_IMPORT_RE.sub(_on_node, text)
    body = LOCAL_NAMED_IMPORT_RE.sub(_on_local_named, body)
    body = LOCAL_NS_IMPORT_RE.sub(_on_local_ns, body)
    return node_imports, local_deps, local_bindings, body.lstrip("\r\n")


def _transform_exports(body: str) -> tuple[str, list[tuple[str, str]]]:
    exports: list[tuple[str, str]] = []

    def _on_decl(match):
        name = match.group(1)
        exports.append((name, name))
        return ""

    def _on_block(match):
        for orig, alias in _parse_specifiers(match.group(1)):
            exports.append((orig, alias))
        return ""

    body = EXPORT_DECL_RE.sub(_on_decl, body)
    body = EXPORT_BLOCK_RE.sub(_on_block, body)
    seen = set()
    unique_exports = []
    for orig, alias in exports:
        if alias in seen:
            raise ValueError(f"Duplicate export symbol: {alias}")
        seen.add(alias)
        unique_exports.append((orig, alias))
    return body.strip("\r\n"), unique_exports


def assemble_mcp(root: Path = ROOT) -> bytes:
    """Assemble `src/mcp/index.mjs` and its DAG into single-file `scripts/mcp-server.mjs`."""
    entry = (root / "src/mcp/index.mjs").resolve()
    if not entry.is_file():
        raise ValueError(f"Missing MCP entry module: {entry}")
    version = _extract_version(root)

    parsed = {}
    graph: dict[Path, set[Path]] = {}
    queue = [entry]
    while queue:
        current = queue.pop()
        if current in parsed:
            continue
        raw = current.read_text(encoding="utf-8").replace("\r\n", "\n")
        raw = raw.replace("__SANMU_VERSION_LITERAL__", version)
        node_imports, local_deps, local_bindings, body = _strip_leading_imports(raw, current, root)
        parsed[current] = {
            "raw": raw,
            "node_imports": node_imports,
            "local_deps": local_deps,
            "local_bindings": local_bindings,
            "body": body,
            "is_async": TOP_LEVEL_AWAIT_MARKER in raw,
        }
        graph[current] = set(local_deps)
        for dep in local_deps:
            if dep not in parsed:
                queue.append(dep)

    try:
        sorter = TopologicalSorter(graph)
        sorter.prepare()
        ordered: list[Path] = []
        while sorter.is_active():
            ready = sorted(
                sorter.get_ready(),
                key=lambda p: p.relative_to(root.resolve()).as_posix(),
            )
            for node in ready:
                ordered.append(node)
                sorter.done(node)
    except CycleError as error:
        cycle = " -> ".join(
            p.relative_to(root.resolve()).as_posix() for p in error.args[1]
        )
        raise ValueError(f"Circular ESM dependency in MCP modules: {cycle}") from error

    # Merge and sort all node:* imports across modules.
    merged_node: dict[str, dict[str, str]] = {}
    for path in ordered:
        for specifier, specs in parsed[path]["node_imports"]:
            bucket = merged_node.setdefault(specifier, {})
            for orig, alias in specs:
                if alias in bucket and bucket[alias] != orig:
                    raise ValueError(
                        f"Conflicting node import alias {alias!r} for {specifier}: "
                        f"{bucket[alias]!r} vs {orig!r}"
                    )
                bucket[alias] = orig

    lines = [
        "// GENERATED SINGLE-FILE BUNDLE — DO NOT EDIT DIRECTLY.",
        "// Sources: src/shared/*.mjs and src/mcp/**/*.mjs",
        "// Rebuild: python distribution/build.py sync-bundles",
    ]
    for specifier in sorted(merged_node):
        entries = sorted(merged_node[specifier].items(), key=lambda pair: (pair[1], pair[0]))
        formatted = ", ".join(
            orig if orig == alias else f"{orig} as {alias}" for alias, orig in entries
        )
        lines.append(f'import {{ {formatted} }} from "{specifier}";')
    lines.append("")

    for path in ordered:
        rel = path.relative_to(root.resolve()).as_posix()
        info = parsed[path]
        if path == entry:
            lines.append(f"// === entry: {rel} ===")
            if info["local_bindings"]:
                lines.extend(info["local_bindings"])
            lines.append(info["body"].rstrip("\n"))
            lines.append("")
            continue
        mod_var = _module_id(root, path)
        body, exports = _transform_exports(info["body"])
        ret_items = ", ".join(
            orig if orig == alias else f"{alias}: {orig}" for orig, alias in exports
        )
        lines.append(f"// === module: {rel} ===")
        if info["is_async"]:
            lines.append(f"const {mod_var} = await (async () => {{")
        else:
            lines.append(f"const {mod_var} = (() => {{")
        for binding in info["local_bindings"]:
            lines.append(f"  {binding}")
        for body_line in body.split("\n"):
            lines.append(f"  {body_line}" if body_line else "")
        lines.append(f"  return {{ {ret_items} }};")
        lines.append("})();")
        lines.append("")

    return _normalize_to_crlf("\n".join(lines).rstrip("\n") + "\n")


def _browser_contracts_snippet(root: Path) -> str:
    """Extract browser-safe shared definitions from `src/shared/contracts.mjs`."""
    contracts_path = root / "src/shared/contracts.mjs"
    raw = contracts_path.read_text(encoding="utf-8").replace("\r\n", "\n")
    start_marker = "// @browser-shared-start"
    end_marker = "// @browser-shared-end"
    if start_marker not in raw or end_marker not in raw:
        raise ValueError("src/shared/contracts.mjs must define browser-shared markers")
    section = raw.split(start_marker, 1)[1].split(end_marker, 1)[0]
    cleaned = re.sub(r"^export\s+", "", section, flags=re.M).strip("\n")
    return cleaned


PANEL_MODULES = (
    ("PaperModel", "src/shared/panel-model.mjs"),
    ("PaperView", "src/panel/modules/paper-view.mjs"),
    ("MarkdownView", "src/panel/modules/markdown-view.mjs"),
    ("Workbench", "src/panel/modules/workbench.mjs"),
)


def assemble_panel(root: Path = ROOT) -> bytes:
    """Assemble `src/panel/` sources and shared contracts into `assets/panel.html`."""
    panel_dir = root / "src/panel"
    template_path = panel_dir / "template.html"
    if not template_path.is_file():
        raise ValueError(f"Missing panel template: {template_path}")
    version = _extract_version(root)
    template = template_path.read_text(encoding="utf-8").replace("\r\n", "\n")

    styles_dir = panel_dir / "styles"
    css_files = sorted(styles_dir.glob("*.css"))
    if not css_files:
        raise ValueError(f"No CSS modules found in {styles_dir}")
    css_chunks = []
    for path in css_files:
        rel = path.relative_to(root).as_posix()
        css_chunks.append(f"/* === {rel} === */\n" + path.read_text(encoding="utf-8").replace("\r\n", "\n").strip("\n"))
    styles_block = "\n\n".join(css_chunks)

    js_dir = panel_dir / "js"
    js_files = sorted(js_dir.glob("*.js"))
    if not js_files:
        raise ValueError(f"No JS modules found in {js_dir}")
    js_chunks = []
    for path in js_files:
        rel = path.relative_to(root).as_posix()
        content = path.read_text(encoding="utf-8").replace("\r\n", "\n").strip("\n")
        js_chunks.append(f"      // === {rel} ===\n" + content)
    # Browser modules may only import a previously assembled browser module.
    modules = []
    available = set()
    for name, relative in PANEL_MODULES:
        path = root / relative
        node, deps, bindings, body = _strip_leading_imports(path.read_text(encoding="utf-8"), path, root)
        if node or not set(deps).issubset(available):
            raise ValueError(f"Unsupported browser module dependency in {path}")
        body, exports = _transform_exports(body)
        names = ", ".join(orig if orig == alias else f"{alias}: {orig}" for orig, alias in exports)
        modules.extend([f"const {name} = (() => {{", *bindings, body, f"return Object.freeze({{ {names} }});",
                        "})();", f"const {_module_id(root, path)} = {name};"])
        available.add(path.resolve())
    scripts_block = "\n".join(modules) + "\n\n" + "\n\n".join(js_chunks)

    shared_block = "\n".join(
        f"      {line}" if line else "" for line in _browser_contracts_snippet(root).split("\n")
    )

    for placeholder in ("/* @SANMU_PANEL_STYLES */", "/* @SANMU_SHARED_CONTRACTS */", "/* @SANMU_PANEL_SCRIPTS */"):
        if placeholder not in template:
            raise ValueError(f"Panel template missing placeholder: {placeholder}")

    output = (
        template
        .replace("/* @SANMU_PANEL_STYLES */", styles_block, 1)
        .replace("/* @SANMU_SHARED_CONTRACTS */", shared_block, 1)
        .replace("/* @SANMU_PANEL_SCRIPTS */", scripts_block, 1)
        .replace("__SANMU_VERSION_LITERAL__", version)
    )
    return _normalize_to_crlf(output)


def bundle_targets(root: Path = ROOT) -> dict[str, bytes]:
    targets: dict[str, bytes] = {}
    if (root / "src/mcp/index.mjs").is_file():
        targets["scripts/mcp-server.mjs"] = assemble_mcp(root)
    if (root / "src/panel/template.html").is_file():
        targets["assets/panel.html"] = assemble_panel(root)
    return targets


def sync_bundles(root: Path = ROOT, *, check: bool = False) -> list[str]:
    """Assemble modular sources into single-file targets, or reject drift."""
    changed = []
    for rel, data in bundle_targets(root).items():
        target = root / rel
        if target.is_symlink() or target.resolve() != root.resolve() / rel:
            raise ValueError(f"Refusing linked bundle target: {target}")
        if target.is_file() and target.read_bytes() == data:
            continue
        changed.append(rel)
        if not check:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
    if check and changed:
        raise ValueError(
            f"Stale single-file bundles: {', '.join(changed)}. "
            "Run python distribution/build.py sync-bundles"
        )
    return changed


if __name__ == "__main__":
    updated = sync_bundles()
    for item in updated:
        print(f"Assembled {item}")
    if not updated:
        print("All single-file bundles are up to date.")
