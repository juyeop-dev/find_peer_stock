import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "pages_data.py"
CREDIT = "data/credit/index.json"
PUBLIC_CREDIT = f"frontend/public/{CREDIT}"


def credit(day):
    return {"date": day, "total": 100, "kospi": 60, "kosdaq": 40}


def snapshot(*days):
    return {"unit": "KRW million", "generated_at": f"{days[-1]}T12:00:00+09:00",
            "latest_date": days[-1], "history": [credit(day) for day in days]}


class PagesDataTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.run_command("git", "init", "-q")
        self.run_command("git", "config", "user.name", "Pages Test")
        self.run_command("git", "config", "user.email", "pages@example.test")
        self.published = self.root / "published"
        self.restored = self.root / "restored"
        self.archive = self.root / "artifact.tar"
        self.initial_credit = snapshot("2026-11-25")
        self.write_credit(self.initial_credit)
        self.write(self.repo / "frontend/src/App.tsx", "export default function App() {}")
        self.commit("Published revision")
        self.write(self.published / "index.html", "old site")
        self.write(self.published / "404.html", "old site")
        self.write(self.published / "assets/previous.js", "old asset")
        self.write_json(self.published / "data/index.json", {
            "generated_at": "2026-11-25T12:00:00+09:00",
            "stocks": [{"ticker": "AAA", "summary_path": "data/stocks/AAA.json"}],
        })
        self.write_json(self.published / CREDIT, self.initial_credit)
        self.run_script("stamp", self.published)
        self.package()

    def write(self, path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def write_json(self, path, content):
        self.write(path, json.dumps(content))

    def write_credit(self, value):
        self.write_json(self.repo / CREDIT, value)
        self.write_json(self.repo / PUBLIC_CREDIT, value)

    def run_command(self, *args, check=True):
        result = subprocess.run(args, cwd=self.repo, capture_output=True, encoding="utf-8")
        if check:
            self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
        return result

    def run_script(self, *args, check=True):
        return self.run_command(sys.executable, "-B", SCRIPT, *args, check=check)

    def commit(self, message, *extra):
        self.run_command("git", "add", "--all")
        self.run_command("git", "commit", "-qm", message, *extra)

    def package(self):
        with tarfile.open(self.archive, "w") as package:
            package.add(self.published, arcname=".")

    def prepare(self, check=True):
        return self.run_script("prepare", self.archive, self.restored, check=check)

    def test_ui_measures_changes_from_the_published_commit(self):
        self.write(self.repo / "frontend/src/App.tsx", "export default function App() { return null; }")
        self.commit("Update the screen")
        self.write(self.repo / "README.md", "Document the screen")
        self.commit("Document it")
        self.assertEqual(self.prepare().stdout.strip(), "ui")
        self.assertEqual((self.restored / CREDIT).read_bytes(), (self.published / CREDIT).read_bytes())

    def test_credit_patch_preserves_other_published_files(self):
        updated = snapshot("2026-11-25", "2026-11-30")
        self.write_credit(updated)
        self.commit("Publish the new credit report")
        self.assertEqual(self.prepare().stdout.strip(), "credit")
        self.run_script("patch-credit", self.restored)
        self.assertEqual((self.restored / CREDIT).read_bytes(), (self.repo / PUBLIC_CREDIT).read_bytes())
        for path in ("index.html", "404.html", "assets/previous.js", "data/index.json"):
            self.assertEqual((self.restored / path).read_bytes(), (self.published / path).read_bytes())
        self.run_script("stamp", self.restored, "--reused-data-from", self.published / "pages-manifest.json", "--credit-updated")
        for site in (self.published, self.restored):
            manifest = json.loads((site / "pages-manifest.json").read_bytes())
            self.assertIn(CREDIT, manifest["files"])
        previous = json.loads((self.published / "pages-manifest.json").read_bytes())
        self.assertEqual(manifest["data_source_commit"], previous["source_commit"])
        self.assertEqual(manifest["credit_source_commit"], manifest["source_commit"])

    def test_combined_change_rebuilds_ui_and_patches_credit(self):
        self.write(self.repo / "frontend/src/App.tsx", "new screen")
        self.write_credit(snapshot("2026-11-25", "2026-11-30"))
        self.commit("Update both")
        self.assertEqual(self.prepare().stdout.strip(), "ui-credit")

    def test_ui_can_reuse_verified_assets_while_daily_collection_is_ahead(self):
        prior = json.loads((self.published / "pages-manifest.json").read_bytes())
        self.write(self.repo / "data/sectors/index.json", "Pending sector snapshot")
        self.write(self.repo / "scripts/pages-data.sh", "Updated deployment tooling")
        self.commit("Save collection output")
        self.write(self.repo / "frontend/src/App.tsx", "Updated UI")
        self.commit("Update the screen")
        self.assertEqual(self.prepare().stdout.strip(), "ui")
        self.run_script("stamp", self.restored, "--reused-data-from", self.published / "pages-manifest.json")
        manifest = json.loads((self.restored / "pages-manifest.json").read_bytes())
        self.assertNotEqual(manifest["source_commit"], prior["source_commit"])
        self.assertEqual(manifest["data_source_commit"], prior["source_commit"])
        self.assertEqual(manifest["credit_source_commit"], prior["source_commit"])

    def test_unrelated_bot_archive_requires_full_publish(self):
        self.write(self.repo / "data/stock-history/a.json.gz", "unrelated archive change")
        self.commit("Save daily market archives [skip ci]", "--author",
                    "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>")
        self.assertEqual(self.prepare().stdout.strip(), "full")
        self.assertFalse(self.restored.exists())

    def test_explicit_ui_reuse_requires_matching_published_archive(self):
        self.write(self.repo / "data/stock-history/a.json.gz", "Pending archive output")
        self.commit("Update collection output")
        args = ("prepare", self.archive, self.restored, "--reuse-published-data")
        self.assertNotEqual(self.run_script(*args, check=False).returncode, 0)
        manifest = self.published / "pages-manifest.json"
        self.assertEqual(self.run_script(*args, "--live-manifest", manifest).stdout.strip(), "ui")
        self.assertEqual((self.restored / "data/index.json").read_bytes(), (self.published / "data/index.json").read_bytes())

    def test_changed_dependency_requires_full_build(self):
        self.write(self.repo / "frontend/package-lock.json", "updated")
        self.commit("Update dependencies")
        self.assertEqual(self.prepare().stdout.strip(), "full")

    def test_documentation_only_skips_build(self):
        self.write(self.repo / "README.md", "Describe the latest release")
        self.commit("Update documentation")
        self.assertEqual(self.prepare().stdout.strip(), "unchanged")
        self.assertFalse(self.restored.exists())

    def test_source_fingerprint_detects_newer_publication_inputs(self):
        published = self.run_script("source-fingerprint").stdout
        self.write(self.repo / "README.md", "Describe the site")
        self.commit("Documentation")
        self.assertEqual(self.run_script("source-fingerprint").stdout, published)
        self.write(self.repo / "frontend/src/App.tsx", "New screen")
        self.commit("UI change")
        self.assertNotEqual(self.run_script("source-fingerprint").stdout, published)

    def test_reused_data_fingerprint_ignores_collection_but_keeps_build_inputs(self):
        full = self.run_script("source-fingerprint").stdout
        reused = self.run_script("source-fingerprint", "--reused-data").stdout
        self.write(self.repo / "data/sectors/index.json", "Pending sector snapshot")
        self.commit("Refresh daily sectors")
        self.assertNotEqual(self.run_script("source-fingerprint").stdout, full)
        self.assertEqual(self.run_script("source-fingerprint", "--reused-data").stdout, reused)
        self.write(self.repo / "data/seed/company_profiles.json", "Updated frontend input")
        self.commit("Update company profiles")
        self.assertNotEqual(self.run_script("source-fingerprint", "--reused-data").stdout, reused)

    def test_renaming_credit_data_requires_full_build(self):
        (self.repo / CREDIT).rename(self.repo / "data/credit/renamed.json")
        self.commit("Rename the credit source")
        self.assertEqual(self.prepare().stdout.strip(), "full")

    def test_invalid_previous_index_cannot_be_restored(self):
        self.write(self.repo / "frontend/src/App.tsx", "new screen")
        self.commit("Edit the screen")
        self.write(self.published / "data/index.json", "not JSON")
        self.package()
        self.assertIn("do not match", self.prepare(check=False).stderr)

    def test_wrong_artifact_from_same_workflow_run_is_rejected(self):
        self.write(self.repo / "frontend/src/App.tsx", "new screen")
        self.commit("Edit the screen")
        live = self.root / "live.json"
        self.write(live, "Different live manifest")
        result = self.run_script("prepare", self.archive, self.restored, "--live-manifest", live, check=False)
        self.assertIn("different from the live release", result.stderr)

    def test_removing_credit_history_is_rejected(self):
        self.write_credit(snapshot("2026-11-30"))
        self.commit("Replace published history")
        self.assertEqual(self.prepare().stdout.strip(), "credit")
        result = self.run_script("patch-credit", self.restored, check=False)
        self.assertIn("remove previously published reports", result.stderr)
        self.assertEqual((self.restored / CREDIT).read_bytes(), (self.published / CREDIT).read_bytes())

    def test_source_and_public_credit_must_match(self):
        self.write_json(self.repo / CREDIT, snapshot("2026-11-25", "2026-11-30"))
        self.commit("Update source only")
        self.assertEqual(self.prepare().stdout.strip(), "credit")
        result = self.run_script("patch-credit", self.restored, check=False)
        self.assertIn("differs from its source", result.stderr)


if __name__ == "__main__":
    unittest.main()
