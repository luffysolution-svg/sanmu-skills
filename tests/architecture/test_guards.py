"""Unit tests verifying that architecture and visual regression guards fail closed on real violations."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/architecture"))
sys.path.insert(0, str(ROOT / "tests/zcode-paper-search"))

import check_architecture  # noqa: E402
import check_visual_regression  # noqa: E402


class ArchitectureAndVisualGuardTests(unittest.TestCase):
    def test_architecture_guard_passes_current_repo(self):
        errors = []
        check_architecture.check_bundles_and_mirrors(errors)
        check_architecture.check_esm_dag_and_layers(errors)
        check_architecture.check_python_skills(errors)
        check_architecture.check_module_size_budgets(errors)
        check_architecture.check_contract_parity(errors)
        check_architecture.check_forbidden_patterns(errors)
        self.assertEqual(errors, [])

    def test_visual_regression_passes_golden_baseline_and_catches_drift(self):
        baseline = json.loads(
            (ROOT / "tests/zcode-paper-search/layout-baseline-metrics.json").read_text(encoding="utf-8")
        )
        self.assertEqual(
            check_visual_regression.compare_metrics(baseline, baseline, strict_geometry=True),
            [],
        )

        # Horizontal overflow must always fail.
        broken_overflow = deepcopy(baseline)
        broken_overflow["390"]["overflow"] = 12
        errs = check_visual_regression.compare_metrics(broken_overflow, baseline)
        self.assertTrue(any("overflow=12" in e for e in errs), errs)

        # Clipped or wrapped buttons must always fail.
        broken_wrap = deepcopy(baseline)
        broken_wrap["720"]["wrapped"] = ["检索"]
        errs = check_visual_regression.compare_metrics(broken_wrap, baseline)
        self.assertTrue(any("wrapped buttons" in e for e in errs), errs)

        # Same-surface collapse (e.g. broken host token fallback) must fail.
        broken_surface = deepcopy(baseline)
        broken_surface["1440"]["surfaces"] = ["rgb(255, 255, 255)", "rgb(255, 255, 255)"]
        errs = check_visual_regression.compare_metrics(broken_surface, baseline)
        self.assertTrue(any("surfaces drift" in e for e in errs), errs)

        # Filter row misalignment at >= 720 must fail.
        broken_align = deepcopy(baseline)
        broken_align["960"]["rowBottoms"] = [444.828125, 444.828125, 480.0, 480.0]
        errs = check_visual_regression.compare_metrics(broken_align, baseline)
        self.assertTrue(any("misaligned" in e for e in errs), errs)

        # Strict geometry mode catches small vertical drift that cross-OS mode allows.
        drifted = deepcopy(baseline)
        drifted["1440"]["rowBottoms"] = [v + 6.0 for v in drifted["1440"]["rowBottoms"]]
        self.assertEqual(check_visual_regression.compare_metrics(drifted, baseline, strict_geometry=False), [])
        strict_errs = check_visual_regression.compare_metrics(drifted, baseline, strict_geometry=True)
        self.assertTrue(any("rowBottoms drift" in e for e in strict_errs), strict_errs)


if __name__ == "__main__":
    unittest.main()
