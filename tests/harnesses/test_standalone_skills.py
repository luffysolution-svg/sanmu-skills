"""Offline first use from individual ZIPs, without the plugin, MCP, or sibling skills."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

import fitz
from pptx import Presentation
import yaml

ROOT = Path(__file__).resolve().parents[2]


class StandaloneSkills(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="sanmu-standalone-")
        cls.addClassCleanup(cls.temp.cleanup)
        cls.packages = Path(cls.temp.name) / "packages"
        subprocess.run([sys.executable, "distribution/build.py", "build", "--flat", "--out", cls.packages],
                       cwd=ROOT, check=True, capture_output=True)
        cls.version = json.loads((ROOT / "distribution/manifest.json").read_text("utf8"))["version"]

    def setUp(self):
        self.home = Path(self.temp.name) / self._testMethodName
        self.work = self.home / "用户 workspace"
        self.work.mkdir(parents=True)
        self.env = {k: v for k, v in os.environ.items()
                    if k.upper() in {"PATH", "SYSTEMROOT", "TEMP", "TMP", "PATHEXT", "COMSPEC", "WINDIR"}}
        self.env.update(HOME=str(self.home), USERPROFILE=str(self.home), PYTHONUTF8="1",
                        PYTHONDONTWRITEBYTECODE="1", SANMU_DISABLE_SCIVERSE_CRED_FILE="1")

    def install(self, name):
        skill = self.home / "skills" / name
        with zipfile.ZipFile(self.packages / f"{name}-{self.version}.zip") as z:
            z.extractall(skill)
        header = yaml.safe_load((skill / "SKILL.md").read_text("utf8").split("---\n")[1])
        self.assertEqual(header["metadata"]["version"], self.version)
        self.assertEqual(set(header), {"name", "description", "compatibility", "metadata"})
        self.assertTrue((skill / "LICENSE").is_file())
        self.assertEqual(header["name"], name)
        self.assertTrue(0 < len(header["compatibility"]) <= 500)
        self.assertFalse((self.home / "scripts/sanmu.mjs").exists())
        self.scripts = skill / "scripts"

    def cli(self, script, *args, code=0, stdlib=False):
        command = [sys.executable, *(["-S"] if stdlib else []), str(self.scripts / script), *args]
        p = subprocess.run(command, env=self.env, cwd=self.work, capture_output=True,
                           text=True, encoding="utf8", timeout=90)
        self.assertEqual(p.returncode, code, p.stderr + p.stdout[-800:])
        return p.stdout if not code else p.stderr + p.stdout

    def pdf(self, name, *texts):
        with fitz.open() as doc:
            for text in texts:
                page = doc.new_page()
                if text:
                    page.insert_text((44, 72), text)
            doc.save(self.work / name)

    def test_search_stdlib_and_offline_integrity(self):
        self.install("sanmu-paper-search")
        self.cli("paper_search.py", "doctor", stdlib=True)
        run = self.work / "runs/topic-01"
        run.mkdir(parents=True)
        rows = []
        for name, data in [("run.json", "{}"), ("papers.json", "[]"), ("report.md", "# Example")]:
            (run / name).write_bytes(data.encode())
            rows.append(dict(path=name, size=len(data), sha256=hashlib.sha256(data.encode()).hexdigest()))
        (run / "manifest.json").write_text(json.dumps(dict(algorithm="sha256", files=rows)), encoding="utf8")
        result = self.cli("paper_search.py", "check", str(run), stdlib=True)
        self.assertEqual(json.loads(result)["status"], "success")
        (run / "papers.json").write_bytes(b"[{}]")
        self.cli("paper_search.py", "check", str(run), stdlib=True, code=4)

    def test_reader_text_and_si(self):
        self.install("sanmu-paper-reader")
        (self.work / "sources").mkdir()
        (self.work / "sources/main.md").write_text("# Paper\n\nEvidence.", encoding="utf8")
        self.cli("evidence_tools.py", "inventory", "sources", "--out", "sources.json", stdlib=True)
        self.assertIn("main.md", (self.work / "sources.json").read_text("utf8"))
        self.pdf("paper SI.pdf", "The sample used TEOA.", "A xenon lamp was used.")
        found = self.cli("si_probe.py", "paper SI.pdf", "--search", "TEOA,xenon", "--json")
        self.assertEqual([hit["page"] for hit in json.loads(found)], [1, 2])

    def test_doc2md_local_paper_and_si(self):
        self.install("sanmu-doc2md")
        self.env["NODE_PATH"] = str(ROOT / "skills/sanmu-doc2md/scripts/node_modules")
        self.pdf("paper.pdf", "Native study with $E=mc^2$ and data.")
        self.pdf("SI.pdf", "Supplementary data.")
        self.cli("extract_local.py", "paper.pdf", "--out", "notes/paper", "--agent-index")
        out = self.work / "notes/paper"
        self.assertTrue(any("Native study" in p.read_text("utf8") for p in out.glob("*.md")))
        report = self.work / "notes/.paper.build/research/research-report.json"
        self.assertEqual(json.loads(report.read_text("utf8"))["automatic_checks"], "pass")
        self.cli("extract_local.py", "paper.pdf", "--out", "notes/paper", code=2)
        self.cli("extract_local.py", "paper.pdf", "--si", "SI.pdf", "--out-root", "work")
        for name in ("main", "si"):
            self.assertTrue((self.work / "work/raw" / name / "content_list.json").is_file())

    def test_slides_book_and_scan(self):
        self.install("sanmu-doc2md")
        deck = Presentation()
        slide = deck.slides.add_slide(deck.slide_layouts[0])
        slide.shapes.title.text = "Local lecture"
        slide.placeholders[1].text = "Lecture notes"
        deck.save(self.work / "lecture.pptx")
        self.cli("extract_local.py", "lecture.pptx", "--out", "notes/lecture")
        self.assertIn("Local lecture", (self.work / "notes/lecture/slides01.md").read_text("utf8"))
        self.pdf("book.pdf", "Introduction", "Content on page two")
        self.cli("extract_local.py", "book.pdf", "--mode", "book", "--out-root", "work/book")
        manifest = json.loads((self.work / "work/book/manifest.json").read_text("utf8"))
        self.assertEqual(manifest["pages"], 2)
        self.pdf("blank.pdf", "")
        self.assertIn("OCR", self.cli("extract_local.py", "blank.pdf", "--out", "blank", code=1))
        self.assertFalse((self.work / "blank").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
