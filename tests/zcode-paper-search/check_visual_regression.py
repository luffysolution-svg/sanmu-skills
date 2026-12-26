#!/usr/bin/env python3
"""Visual and layout regression checker for the Sanmu workbench.

Compares `check_layout.py` metrics against the committed golden baseline
(`tests/zcode-paper-search/layout-baseline-metrics.json`) and optionally
performs pixel-level diffing between two screenshot directories.
"""

import argparse
from fnmatch import fnmatch
import json
import math
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_METRICS = ROOT / "dist/layout/metrics.json"
DEFAULT_BASELINE = Path(__file__).resolve().parent / "layout-baseline-metrics.json"


def compare_metrics(
    actual: dict,
    baseline: dict,
    *,
    strict_geometry: bool = False,
) -> list[str]:
    failures: list[str] = []
    expected_widths = sorted(baseline.keys(), key=int)
    actual_widths = sorted(actual.keys(), key=int)
    if actual_widths != expected_widths:
        failures.append(f"viewport set mismatch: actual={actual_widths} expected={expected_widths}")
        return failures

    margin_tol = 1.0 if strict_geometry else 2.0
    height_tol = 1.0
    query_height_tol = 1.0 if strict_geometry else 16.0
    row_bottom_tol = 1.0 if strict_geometry else 32.0

    for width_key in expected_widths:
        w = int(width_key)
        a = actual[width_key]
        b = baseline[width_key]

        # Hard structural invariants (always OS-independent)
        if a.get("overflow") != 0:
            failures.append(f"width {w}: horizontal overflow={a.get('overflow')} (must be 0)")
        if a.get("navScroll") != 0:
            failures.append(f"width {w}: navScroll={a.get('navScroll')} (must be 0)")
        if a.get("clipped"):
            failures.append(f"width {w}: clipped controls={a.get('clipped')}")
        if a.get("wrapped"):
            failures.append(f"width {w}: wrapped buttons={a.get('wrapped')}")
        if "Times New Roman" in str(a.get("font", "")):
            failures.append(f"width {w}: fallback serif font detected: {a.get('font')}")

        a_surfaces = a.get("surfaces") or []
        b_surfaces = b.get("surfaces") or []
        if len(set(a_surfaces)) != 2 or a_surfaces != b_surfaces:
            failures.append(f"width {w}: surfaces drift actual={a_surfaces} baseline={b_surfaces}")

        a_margins = a.get("margins") or []
        b_margins = b.get("margins") or []
        if len(a_margins) != 2 or abs(a_margins[0] - a_margins[1]) >= 1.0 or a_margins[0] < 12:
            failures.append(f"width {w}: asymmetric or cramped margins={a_margins}")
        elif len(b_margins) == 2:
            if abs(a_margins[0] - b_margins[0]) > margin_tol or abs(a_margins[1] - b_margins[1]) > margin_tol:
                failures.append(f"width {w}: margins drift actual={a_margins} baseline={b_margins} (tol={margin_tol})")

        a_gap = a.get("railGap")
        b_gap = b.get("railGap")
        if (a_gap is None) != (b_gap is None):
            failures.append(f"width {w}: railGap presence changed actual={a_gap} baseline={b_gap}")
        elif a_gap is not None and abs(a_gap - b_gap) > 1.0:
            failures.append(f"width {w}: railGap drift actual={a_gap} baseline={b_gap}")

        a_heights = a.get("heights") or []
        b_heights = b.get("heights") or []
        if len(a_heights) != len(b_heights) or any(abs(x - y) > height_tol for x, y in zip(a_heights, b_heights)):
            failures.append(f"width {w}: control heights drift actual={a_heights} baseline={b_heights}")

        a_qh = a.get("queryHeights") or []
        b_qh = b.get("queryHeights") or []
        if len(a_qh) != len(b_qh) or min(a_qh) < 44:
            failures.append(f"width {w}: invalid queryHeights={a_qh}")
        elif any(abs(x - y) > query_height_tol for x, y in zip(a_qh, b_qh)):
            failures.append(f"width {w}: queryHeights drift actual={a_qh} baseline={b_qh} (tol={query_height_tol})")

        a_rb = a.get("rowBottoms") or []
        b_rb = b.get("rowBottoms") or []
        if len(a_rb) != 4:
            failures.append(f"width {w}: unexpected rowBottoms length {a_rb}")
            continue
        if w >= 720:
            if max(a_rb) - min(a_rb) >= 1.0:
                failures.append(f"width {w}: 4-column filter controls misaligned rowBottoms={a_rb}")
        else:
            if abs(a_rb[0] - a_rb[1]) >= 1.0 or abs(a_rb[2] - a_rb[3]) >= 1.0:
                failures.append(f"width {w}: 2x2 filter control rows misaligned rowBottoms={a_rb}")
        if len(b_rb) == 4 and any(abs(x - y) > row_bottom_tol for x, y in zip(a_rb, b_rb)):
            failures.append(f"width {w}: rowBottoms drift actual={a_rb} baseline={b_rb} (tol={row_bottom_tol})")

    return failures


def compare_image_dirs(
    baseline_dir: Path,
    actual_dir: Path,
    *,
    max_rms: float = 2.0,
    max_pixel_diff_ratio: float = 0.005,
    ignore_patterns: tuple[str, ...] = ("*graph-force*",),
) -> tuple[list[str], list[str]]:
    try:
        from PIL import Image, ImageChops
    except ImportError:
        return ["Pillow (PIL) is required for --compare-images"], []

    failures: list[str] = []
    summaries: list[str] = []

    base_pngs = sorted(p.relative_to(baseline_dir) for p in baseline_dir.rglob("*.png"))
    actual_pngs = sorted(p.relative_to(actual_dir) for p in actual_dir.rglob("*.png"))
    if not base_pngs:
        return [f"no baseline PNG files found in {baseline_dir}"], []

    missing = sorted(set(base_pngs) - set(actual_pngs))
    if missing:
        failures.append("missing screenshots in actual dir: " + ", ".join(p.as_posix() for p in missing))

    for rel in base_pngs:
        rel_str = rel.as_posix()
        if any(fnmatch(rel_str, pat) for pat in ignore_patterns):
            summaries.append(f"  {rel_str}: skipped (non-deterministic canvas pattern)")
            continue
        actual_path = actual_dir / rel
        if not actual_path.is_file():
            continue
        with Image.open(baseline_dir / rel) as img_a, Image.open(actual_path) as img_b:
            a_rgb = img_a.convert("RGB")
            b_rgb = img_b.convert("RGB")
            if a_rgb.size != b_rgb.size:
                failures.append(f"{rel_str}: size changed {a_rgb.size} -> {b_rgb.size}")
                continue
            diff = ImageChops.difference(a_rgb, b_rgb)
            hist = diff.histogram()
            # 3 RGB channels x 256 bins
            total_samples = a_rgb.size[0] * a_rgb.size[1] * 3
            sq_sum = 0
            for ch in range(3):
                offset = ch * 256
                for val in range(1, 256):
                    sq_sum += (val * val) * hist[offset + val]
            rms = math.sqrt(sq_sum / total_samples) if total_samples else 0.0

            if diff.getbbox() is None:
                diff_ratio = 0.0
            else:
                gray = diff.convert("L")
                gray_hist = gray.histogram()
                # Ignore 1-2 LSB compositor/backdrop rounding jitter.
                changed_pixels = sum(gray_hist[3:])
                diff_ratio = changed_pixels / (a_rgb.size[0] * a_rgb.size[1])

            summaries.append(f"  {rel_str}: rms={rms:.3f}, changed_pixels={diff_ratio * 100:.3f}%")
            if rms > max_rms or diff_ratio > max_pixel_diff_ratio:
                failures.append(
                    f"{rel_str}: visual diff exceeded budget "
                    f"(rms={rms:.3f} > {max_rms}, changed={diff_ratio * 100:.3f}% > {max_pixel_diff_ratio * 100:.3f}%)"
                )

    return failures, summaries


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metrics", type=Path, default=DEFAULT_METRICS)
    parser.add_argument("--baseline", type=Path, default=DEFAULT_BASELINE)
    parser.add_argument(
        "--strict-geometry",
        action="store_true",
        help="Enforce <=1px geometry tolerances (same-OS refactor verification).",
    )
    parser.add_argument(
        "--compare-images",
        nargs=2,
        metavar=("BASELINE_DIR", "ACTUAL_DIR"),
        type=Path,
        help="Compare matching PNG screenshots between two directories.",
    )
    parser.add_argument("--max-rms", type=float, default=2.0)
    parser.add_argument("--max-pixel-diff-ratio", type=float, default=0.005)
    args = parser.parse_args()

    failures: list[str] = []
    if not args.metrics.is_file():
        print(f"[VISUAL FAIL] metrics file not found: {args.metrics}", file=sys.stderr)
        return 1
    if not args.baseline.is_file():
        print(f"[VISUAL FAIL] baseline file not found: {args.baseline}", file=sys.stderr)
        return 1

    actual = json.loads(args.metrics.read_text(encoding="utf-8"))
    baseline = json.loads(args.baseline.read_text(encoding="utf-8"))
    failures.extend(compare_metrics(actual, baseline, strict_geometry=args.strict_geometry))

    summaries: list[str] = []
    if args.compare_images:
        img_failures, summaries = compare_image_dirs(
            args.compare_images[0],
            args.compare_images[1],
            max_rms=args.max_rms,
            max_pixel_diff_ratio=args.max_pixel_diff_ratio,
        )
        failures.extend(img_failures)

    for line in summaries:
        print(line)

    if failures:
        for item in failures:
            print(f"[VISUAL FAIL] {item}", file=sys.stderr)
        print(f"Visual regression check failed with {len(failures)} issue(s).", file=sys.stderr)
        return 1

    mode = "strict" if args.strict_geometry else "cross-OS"
    img_note = f", {len(summaries)} screenshots compared" if summaries else ""
    print(f"Visual regression check passed ({len(actual)} viewports, {mode} geometry{img_note}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
