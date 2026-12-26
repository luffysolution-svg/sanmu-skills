"""Check all independently distributed skills without importing their dependencies."""
import ast
from graphlib import CycleError, TopologicalSorter
from pathlib import Path
import unittest


def imports(script):
    # Walk function bodies too. Deferred imports can hide cycles at startup.
    tree = ast.parse(script.read_text(encoding="utf-8-sig"), filename=str(script))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            yield node.module.split(".")[0]
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                yield alias.name.split(".")[0]


class SkillDependencies(unittest.TestCase):
    def test_standalone_scripts_are_acyclic_and_self_contained(self):
        skills = Path(__file__).resolve().parents[2] / "skills"
        packages = {folder: {file.stem: file for file in folder.glob("*.py")}
                    for folder in skills.glob("*/scripts")}
        self.assertTrue(packages)
        modules = set().union(*packages.values())
        for folder, files in packages.items():
            with self.subTest(skill=folder.parent.name):
                graph = {}
                for name, script in files.items():
                    graph[name] = modules.intersection(imports(script))
                    self.assertFalse(graph[name] - files.keys(),
                                     f"{script} requires another skill: {graph[name] - files.keys()}")
                try:
                    TopologicalSorter(graph).prepare()
                except CycleError as error:
                    self.fail("Circular script imports: " + " -> ".join(error.args[1]))
