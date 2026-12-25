"""Use disposable databases for rollback, history and retry tests."""
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from tests.testdata import load_sample
from app import drafts, records, recovery


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "drafts.sqlite3"
        self.data = load_sample()
        self.data["crew"] = self.data["crew"][:2]
        self.period = self.data["year"] * 100 + self.data["month"]

    def call(self, action, **args):
        return drafts.draft_request(self.path, {"action": action, "period": self.period, **args})

    def save(self, name, revision, key=None):
        self.data["ship"]["name"] = name
        return self.call("save", data=self.data, revision=revision, selected=1, requestId=key)

    def test_retry_identical_only(self):
        result = self.save("A", 0, "lost")
        self.assertEqual(self.save("A", 0, "lost"), result)
        with self.assertRaises(drafts.Conflict):
            self.save("B", 0, "lost")
        self.save("B", 1)
        with self.assertRaises(drafts.Conflict):
            self.save("A", 0, "lost")

    def test_snapshot_restore_and_undo_restore(self):
        self.save("A", 0)
        self.call("snapshot", revision=1, kind="clear")
        key = self.call("history")[0]["id"]
        self.save("B", 1)
        with self.assertRaises(drafts.Conflict):
            self.call("restore", id=key, revision=1)
        with self.assertRaises(drafts.Conflict):
            self.call("snapshot", kind="delete", revision=1)
        self.assertEqual(self.call("preview", id=key)["data"]["ship"]["name"], "A")
        self.assertEqual(self.call("read")["revision"], 2)
        self.call("restore", revision=2, id=key)
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "A")
        undo = self.call("history")[0]
        self.assertEqual(undo["kind"], "restore")
        self.call("restore", revision=3, id=undo["id"])
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "B")
        self.assertEqual(self.call("history", period=202612), [])
        with self.assertRaises(records.ValidationError):
            self.call("preview", id=key, period=202612)

    def test_limits_snapshots_and_daily_rollover(self):
        start = datetime.now().astimezone().replace(hour=23, minute=58) - timedelta(days=1)
        with patch.object(drafts, "datetime", wraps=datetime) as clock:
            for i in range(35):
                clock.now.return_value = start + timedelta(minutes=i*6)
                self.save(str(i), i)
                self.call("snapshot", revision=i+1, kind="delete")
                if i == 0:
                    self.call("snapshot", revision=1, kind="manual", label="original")
        items = self.call("history")
        kinds = [item["kind"] for item in items]
        self.assertEqual(kinds.count("auto"), 30)
        self.assertEqual(kinds.count("day"), 1)
        self.assertEqual(kinds.count("delete"), 20)
        self.assertEqual([item["label"] for item in items if item["kind"] == "manual"], ["original"])

    def test_backup_guard_and_rollback(self):
        self.save("A", 0, "one")
        initial = self.call("backups")
        self.assertEqual({f["kind"] for f in initial["files"]}, {"monthly", "daily"})
        name = initial["files"][0]["name"]
        self.save("B", 1)
        with self.assertRaises(records.ValidationError):
            self.call("recover", name=name, token=initial["token"])
        token = self.call("backups")["token"]
        with self.assertRaises(records.ValidationError):
            self.call("recover", name="../" + name, token=token)
        with patch.object(recovery, "backup", side_effect=OSError("full")):
            with self.assertRaises(OSError):
                self.call("recover", name=name, token=token)
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "B")
        self.call("recover", name=name, token=token)
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "A")
        with self.assertRaises(drafts.Conflict):
            self.save("A", 0, "one")
        with self.assertRaises(drafts.Conflict):
            self.save("stale", 2)
        rollback = self.call("backups")
        before = next(f for f in rollback["files"] if f["kind"] == "restore")
        self.call("recover", name=before["name"], token=rollback["token"])
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "B")

    def test_damaged_source_and_corrupt_backup(self):
        self.save("A", 0)
        info = self.call("backup")
        name = info["files"][0]["name"]
        target = self.path.parent / "backups" / name
        target.write_bytes(b"bad backup" * 50)
        with self.assertRaises(sqlite3.DatabaseError):
            self.call("recover", name=name, token=info["token"])
        self.assertEqual(self.call("read")["revision"], 1)
        self.path.write_bytes(b"broken" * 100)
        info = self.call("backups")
        self.call("recover", name=info["files"][-1]["name"], token=info["token"])
        self.assertEqual(self.call("read")["data"]["ship"]["name"], "A")
        self.assertEqual(next(target.parent.glob("damaged-*")).read_bytes(), b"broken" * 100)

    def test_restore_does_not_downgrade_a_newer_database(self):
        self.save("A", 0)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE drafts SET payload=?", (json.dumps(dict(self.data, recordVersion=999)),))
        before = self.path.read_bytes()
        info = self.call("backups")
        with self.assertRaisesRegex(records.ValidationError, "升级"):
            self.call("recover", name=info["files"][0]["name"], token=info["token"])
        self.assertEqual(before, self.path.read_bytes())

    def test_backup_failure_keeps_commit(self):
        with patch.object(recovery, "backup", side_effect=OSError("full")), self.assertLogs(level="ERROR"):
            self.assertTrue(self.save("A", 0)["backupFailed"])
        self.assertEqual(self.call("read")["revision"], 1)

    def test_existing_database_backed_up_before_first_write(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("CREATE TABLE drafts (period INTEGER PRIMARY KEY,revision INTEGER,saved TEXT,selected INTEGER,payload TEXT)")
            db.execute("INSERT INTO drafts VALUES(?,7,'2026-01-01',0,?)", (self.period,json.dumps(self.data)))
        self.assertEqual(self.call("read")["revision"], 7)
        self.assertEqual(self.call("backups")["files"], [])
        self.save("new", 7)
        backup = next(f for f in self.call("backups")["files"] if f["kind"] == "upgrade")
        original = self.path.parent / "backups" / backup["name"]
        self.assertEqual(drafts.read_month(original)["revision"], 7)
