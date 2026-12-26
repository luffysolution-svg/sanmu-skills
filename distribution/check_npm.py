"""Verify the exact allowlisted TGZ with npm offline. Never contact a registry or run lifecycle scripts."""
from pathlib import Path
import json
import shutil
import subprocess
import tempfile

from build import ROOT, npm_files, validate, write_npm_tgz


def main():
    npm = shutil.which("npm")
    if not npm:
        raise SystemExit("npm is required")
    release, files = validate(ROOT)
    selected = npm_files(ROOT, files)
    with tempfile.TemporaryDirectory(prefix="sanmu-npm-") as temp:
        package = Path(temp) / "sanmu-skills.tgz"
        write_npm_tgz(package, {name: (ROOT / name).read_bytes() for name in selected})
        result = subprocess.run([npm, "pack", str(package), "--dry-run", "--ignore-scripts", "--offline", "--json"],
                                cwd=temp, capture_output=True, encoding="utf-8", timeout=60)
        if result.returncode:
            raise SystemExit(f"Local npm pack failed (exit {result.returncode})")
        info, = json.loads(result.stdout)
        actual = [entry["path"] for entry in info["files"]]
        if info["name"] != release["name"] or info["version"] != release["version"]:
            raise SystemExit("Unexpected npm package identity")
        if sorted(actual) != sorted(selected):
            raise SystemExit(f"Unexpected npm files: {sorted(set(actual) ^ set(selected))}")
        print(f'{info["name"]}@{info["version"]} verified offline: {len(actual)} files, {package.stat().st_size} bytes')
        print("Registry ownership, login and publish authorization were not checked.")


if __name__ == "__main__":
    main()
