"""Vessel isolation, migration and portable data transfer against temporary files."""
import io
import json
import sqlite3
import tempfile
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from tests.testdata import load_sample
from app import drafts, fleet, records, recovery, services, transfer


class FleetTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "drafts.sqlite3"
        self.a, self.b = str(uuid.uuid4()), str(uuid.uuid4())
        self.data = load_sample()
        self.data["crew"] = self.data["crew"][:1]
        self.data["ship"]["name"] = "A"
        self.data["crew"][0]["remarks"] = {"1":"first"}

    def call(self, action, vessel=None, **fields):
        return drafts.draft_request(self.path, dict(action=action, vesselId=vessel, **fields))

    def create(self, key):
        return self.call("createVessel", key, data=self.data)

    def test_same_month_same_name_isolated(self):
        one = self.create(self.a)
        self.call("snapshot", self.a, period=202611, revision=one["revision"], kind="manual", label="a")
        item = self.call("history", self.a, period=202611)[0]
        self.data["crew"][0]["remarks"] = {}
        two = self.create(self.b)
        self.assertEqual(len(self.call("fleet")), 2)
        self.assertEqual(self.call("read")["vesselId"], self.b)
        self.assertEqual(self.call("read", self.a)["data"], one["data"])
        self.assertEqual(self.call("read", self.b)["data"], two["data"])
        for action in ("restore", "preview"):
            with self.assertRaises(records.ValidationError):
                self.call(action, self.b, period=202611, id=item["id"], revision=two["revision"])
        with self.assertRaises(records.ValidationError):
            self.call("save", data=self.data, revision=one["revision"], selected=0)
        self.data["ship"].update(name="Renamed", imo="A-123")
        saved = self.call("save", self.a, data=self.data, revision=one["revision"], selected=0)
        self.assertEqual(saved["vesselId"], self.a)
        self.assertEqual(self.call("read", self.b)["data"], two["data"])
        self.call("restore", self.a, period=202611, id=item["id"], revision=saved["revision"])
        self.assertEqual(self.call("read", self.a)["data"], one["data"])

    def test_only_this_vessel_contributes_neighbors(self):
        self.create(self.a)
        self.create(self.b)
        other = dict(self.data, month=12)
        self.call("save", self.a, data=other, revision=0, selected=0)
        def coverage(key):
            analysis = services.analyze_month(self.data, draft_path=self.path, vessel=key)
            return analysis["crew"][0]["coverage"]["next"]
        self.assertFalse(coverage(self.b))
        self.data["ship"].update(name="RENAMED", imo="DIFFERENT")
        self.assertTrue(coverage(self.a))

    def legacy(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("CREATE TABLE drafts(period INTEGER PRIMARY KEY,revision,saved,selected,payload)")
            db.execute("CREATE TABLE receipts(period INTEGER PRIMARY KEY,request_id,revision)")
            db.execute("CREATE TABLE versions(id INTEGER PRIMARY KEY AUTOINCREMENT,period,revision,saved,selected,payload,kind,label)")
            for i, month in enumerate((11,12),1):
                self.data["month"] = month
                self.data["ship"]["name"] = str(i)
                values = (202600+month, i, "2026-12-24T01:00:00+08:00", 0, json.dumps(self.data))
                db.execute("INSERT INTO drafts VALUES(?,?,?,?,?)", values)
                db.execute("INSERT INTO receipts VALUES(?,?,?)", (values[0],str(i),i))
                db.execute("INSERT INTO versions VALUES(NULL,?,?,?,?,?,'manual','before')", values)

    def test_migrate_requires_complete_mapping_and_backup(self):
        self.legacy()
        before = self.path.read_bytes()
        info = self.call("legacy")
        self.assertEqual(len(info["months"]), 2)
        self.assertEqual(self.path.read_bytes(), before)
        with self.assertRaises(records.ValidationError):
            self.call("migrate", assignments={"202611":self.a}, token=info["token"])
        self.assertEqual(before, self.path.read_bytes())
        fields = dict(assignments={"202611":self.a,"202612":self.b},token=info["token"])
        with patch.object(recovery,"backup",side_effect=OSError("full")), self.assertRaises(OSError):
            self.call("migrate", **fields)
        self.assertEqual(before, self.path.read_bytes())
        self.call("migrate", **fields)
        self.assertIsNone(self.call("legacy"))
        self.assertEqual(self.call("read", self.a)["data"]["month"],11)
        self.assertIsNone(self.call("read", self.b, period=202611))
        self.assertEqual(self.call("history", self.a, period=202611)[0]["label"],"before")
        self.assertEqual(self.call("history", self.b, period=202611),[])
        self.assertEqual(self.call("backups")["files"][0]["kind"], "upgrade")
        with self.assertRaises(records.ValidationError):
            self.call("migrate", **fields)

    def export(self):
        self.create(self.a)
        self.call("snapshot", self.a, kind="manual", label="test", revision=1, period=202611)
        self.data["ship"]["name"] = "B"
        self.create(self.b)
        out = io.BytesIO()
        transfer.export_file(self.path, out)
        return out.getvalue()

    def test_portable_round_trip_and_append(self):
        blob = self.export()
        target = self.path.parent / "new" / "drafts.sqlite3"
        def load(mode):
            info = transfer.import_file(target, io.BytesIO(blob))
            self.assertEqual(info["ships"], ["A","B"])
            self.assertEqual(info["versions"],3)
            transfer.import_file(target, io.BytesIO(blob),mode,info["token"],info["digest"])
        load("replace")
        self.assertEqual(drafts.read_month(target)["vesselId"],self.b)
        self.assertEqual(drafts.read_month(target, vessel=self.a)["data"],self.call("read",self.a)["data"])
        params = dict(action="history",vesselId=self.a,period=202611)
        self.assertEqual(drafts.draft_request(target,params)[0]["label"],"test")
        load("append")
        self.assertEqual(len(fleet.catalog(target)),4)
        self.assertTrue(any(f["kind"]=="restore" for f in recovery.listing(target)["files"]))
        load("replace")
        self.assertEqual(len(fleet.catalog(target)),2)

    def test_repeated_append_and_backup_management(self):
        self.create(self.a)
        files = self.call("backup")["files"]
        manual = next(f for f in files if f["kind"] == "manual")
        daily = next(f for f in files if f["kind"] == "daily")
        backup = io.BytesIO()
        transfer.export_file(self.path, backup, manual["name"])
        for item, token in [(daily,daily["fileToken"]), (manual,"stale")]:
            with self.assertRaises(records.ValidationError):
                self.call("removeBackup", name=item["name"], fileToken=token)
        self.call("removeBackup", name=manual["name"], fileToken=manual["fileToken"])
        self.assertFalse(any(f["name"] == manual["name"] for f in self.call("backups")["files"]))
        for _ in range(7):
            backup.seek(0)
            info = transfer.import_file(self.path, backup)
            backup.seek(0)
            transfer.import_file(self.path, backup, "append", info["token"], info["digest"])
            backup = io.BytesIO()
            transfer.export_file(self.path, backup)
            self.assertLess(self.call("read")["revision"],2**53)
        self.assertEqual(len(self.call("fleet")),128)

    def test_bad_backup_stale_preview_and_disk_error_leave_original(self):
        blob = self.export()
        before = self.path.read_bytes()
        info = transfer.import_file(self.path,io.BytesIO(blob))
        for invalid in (b"unknown",blob[:40],blob[:-10],blob+b"x"):
            with self.assertRaises(records.ValidationError):
                transfer.import_file(self.path,io.BytesIO(invalid))
        with self.assertRaises(records.ValidationError):
            transfer.import_file(self.path,io.BytesIO(blob),"replace",info["token"],"other")
        with patch.object(recovery,"backup",side_effect=OSError("disk")), self.assertRaises(OSError):
            transfer.import_file(self.path,io.BytesIO(blob),"replace",info["token"],info["digest"])
        self.assertEqual(self.path.read_bytes(),before)
        self.call("snapshot", self.b, period=202611, revision=2, kind="manual")
        with self.assertRaises(records.ValidationError):
            transfer.import_file(self.path,io.BytesIO(blob),"replace",info["token"],info["digest"])
