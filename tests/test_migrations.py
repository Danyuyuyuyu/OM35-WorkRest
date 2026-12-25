"""Exercise reads and guarded writes against a real, disposable SQLite file."""
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from tests.testdata import load_sample
from app.drafts import read_month, save_month
from app.migrations import RECORD_VERSION
from app.records import ValidationError


class MigrationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "drafts.sqlite3"
        self.state = load_sample()
        save_month(self.path, self.state, 0, 0)

    def replace(self, **fields):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE drafts SET payload=?", (json.dumps({**self.state, **fields}),))

    def stored(self):
        with closing(sqlite3.connect(self.path)) as db:
            return json.loads(db.execute("SELECT payload FROM drafts").fetchone()[0])

    def test_future_version_blocks_read_and_direct_overwrite(self):
        self.replace(recordVersion=RECORD_VERSION + 1, futureField="preserve")
        before = self.path.read_bytes()
        with self.assertRaisesRegex(ValidationError, "升级"):
            read_month(self.path)
        with self.assertRaisesRegex(ValidationError, "升级"):
            save_month(self.path, self.state, 0, 1)
        self.assertEqual(self.path.read_bytes(), before)

    def test_invalid_and_future_incoming_versions(self):
        for version in (True, None, 0, -1, "3", 3.5, RECORD_VERSION + 1):
            with self.subTest(version=version), self.assertRaises(ValidationError):
                save_month(self.path, dict(self.state, recordVersion=version), 0, 1)
        self.assertEqual(read_month(self.path)["revision"], 1)

    def test_only_legacy_snapshots_convert_before_explicit_save(self):
        self.state["crew"][0]["marks"][0] = "B?" + "0" * 46
        for version in (None, 1, 2):
            with self.subTest(version=version):
                self.replace(**({} if version is None else {"recordVersion": version}))
                before = self.path.read_bytes()
                result = read_month(self.path)
                self.assertEqual(result["convertedSlots"], 2)
                self.assertEqual(self.path.read_bytes(), before)
        save_month(self.path, result["data"], 0, 1)
        self.assertEqual(self.stored()["recordVersion"], RECORD_VERSION)
        self.assertNotIn("convertedSlots", read_month(self.path))
        self.replace(recordVersion=RECORD_VERSION)
        with self.assertRaises(ValidationError):
            read_month(self.path)
