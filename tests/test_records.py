"""Regression tests for explicit rest, event evidence and draft upgrades."""
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from openpyxl import load_workbook

from app.checker import check_all
from app.drafts import draft_request
from app.records import normalize_state, ValidationError
from app.workbook import build_workbook


def state(rows, month=11, **kwargs):
    person = dict(sheet="AB", name="Test", rank="AB", marks=rows, **kwargs)
    return dict(ship={"name":"Test ship"}, year=2026, month=month, crew=[person])


def result(data, *adjacent):
    return check_all(data, adjacent=adjacent)["crew"][0]


def event(**kwargs):
    return dict(dict(day=1, type="callout", startSlot=2, endSlot=4, detail="Engine alarm"), **kwargs)


class RecordingTests(unittest.TestCase):
    def test_blank_slots_count_as_rest(self):
        r = result(state(["VX0"]))
        self.assertTrue(r["ok"])
        self.assertEqual(r["stats"]["totals"], dict(work=1, rest=719, overtime=.5))
        self.assertEqual(r["stats"]["minRest24"], 23)
        self.assertEqual(r["stats"]["minRest7d"], 167)
        self.assertEqual(r["violations"], [])

    def test_old_mark_is_not_new_input(self):
        for code in ("?", "B"):
            with self.assertRaises(ValidationError):
                normalize_state(state(["VX" + code]))

    def test_draft_conversion_keeps_vx_and_rest(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"db"
            draft_request(path, dict(action="save", revision=0, selected=0, data=state(["0"])))
            raw = dict(state(["V0BX"+"0"*44, "B?"+"0"*46]), recordVersion=2)
            with sqlite3.connect(path) as db:
                db.execute("UPDATE drafts SET payload=?", (json.dumps(raw),))
                db.commit()
                old = draft_request(path, dict(action="read"))
                self.assertEqual(db.execute("SELECT payload FROM drafts").fetchone()[0], json.dumps(raw))
            db.close()
            self.assertEqual(old["convertedSlots"], 3)
            self.assertEqual(old["data"]["crew"][0]["marks"][:2], ["V00X"+"0"*44, "0"*48])
            self.assertEqual(result(old["data"])["stats"]["totals"]["rest"], 719)
            draft_request(path, dict(action="save", revision=1, selected=0, data=old["data"]))
            self.assertNotIn("convertedSlots", draft_request(path, dict(action="read")))

    def test_cross_month_blank_days_are_rest(self):
        a = state(["0"*48]*29+["0"*28+"V"*20])
        b = state(["X"*20+"0"*28], month=12)
        self.assertEqual(result(a,b)["stats"]["maxRestGap"], 20)
        self.assertTrue(result(a, state([], month=12))["coverage"]["next"])
        b["crew"][0]["marks"] = ["0"+"X"*19]
        self.assertFalse(any(v["rule"] == "R5" for v in result(a,b)["violations"]))

    def test_legacy_upgrade_does_not_write_on_read_or_lose_rest_after_save(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"db"
            raw = state(["V0X"+"0"*45,"0"*48])
            draft_request(path, dict(action="save", revision=0, selected=0, data=raw))
            with sqlite3.connect(path) as db:
                db.execute("UPDATE drafts SET payload=?", (json.dumps(raw),))
                db.commit()
                old = draft_request(path, dict(action="read"))
                self.assertNotIn("convertedSlots",old)
                self.assertEqual(db.execute("SELECT payload FROM drafts").fetchone()[0], json.dumps(raw))
            db.close()
            rows = old["data"]["crew"][0]["marks"]
            self.assertEqual(rows[:2], raw["crew"][0]["marks"])
            rows[1] = "0"*48
            draft_request(path, dict(action="save", revision=1, selected=0, data=old["data"]))
            new = draft_request(path, dict(action="read"))
            self.assertNotIn("legacy", new)
            self.assertEqual(new["data"]["crew"][0]["marks"], rows)

    def test_event_review_never_waives_alert_or_creates_rest(self):
        data = state(["0"*2 + "X"*32 + "0"*14,"0"*48])
        baseline = result(data)
        self.assertTrue(baseline["violations"])
        e = event(type="exception", basis="CBA 7", reviewer="Master", conclusion="Reviewed")
        data["crew"][0]["events"] = [e, event()]
        r = result(data)
        self.assertEqual(r["violations"], baseline["violations"])
        self.assertEqual(r["stats"], baseline["stats"])
        self.assertIn("待核对补休", str(r["coverage"]["notes"]))
        e.pop("basis")
        self.assertIn("缺少协议", str(result(data)["coverage"]["notes"]))

    def test_event_mismatch_and_out_of_range(self):
        e = event(restStart="2026-11-01T03:00", restEnd="2026-11-01T04:00")
        data = state(["0"*6+"V"*42], events=[e])
        notes = str(result(data)["coverage"]["notes"])
        self.assertIn("补休与休息记录不符", notes)
        self.assertIn("与工时不符", notes)
        data["crew"][0]["startSlot"] = 3
        self.assertIn("未导出该事件", str(result(data)["coverage"]["notes"]))
        ws = load_workbook(io.BytesIO(build_workbook(data)))["AB"]
        self.assertNotIn("Engine alarm", ws["BC8"].value)
        for bad in (event(day=31),event(type=[]),event(detail=" "),event(endSlot=2),
                    event(restStart="2026-11-02T07:00"),
                    event(restStart="2026-11-02T07:15",restEnd="2026-11-02T08:00")):
            with self.subTest(bad=bad), self.assertRaises(ValidationError):
                normalize_state(state([], events=[bad]))

    def test_export_vx_only_and_rest_formulas_count_blank_rest(self):
        rows = ["00XX00"+"0"*42, "0"*48, "V"*2+"0"*46] + ["0"*48]*6
        data = state(rows, remarks={"1":"Port"}, events=[event(
            restStart="2026-11-01T03:00", restEnd="2026-11-01T06:00",
            reviewer="Master", conclusion="Checked", basis="Log 15")])
        exported = build_workbook(data)
        ws = load_workbook(io.BytesIO(exported))["AB"]
        values = load_workbook(io.BytesIO(exported), data_only=True)["AB"]
        self.assertEqual([values["AY8"].value, values["AZ8"].value, values["BA8"].value], [1, 23, 1])
        self.assertEqual(values["AZ9"].value, 24)
        self.assertEqual(values["AZ17"].value, 24)
        self.assertEqual(values["BB8"].value, 166)
        self.assertEqual(values["BB9"].value, 167)
        self.assertEqual(values["AZ40"].value, 718)
        self.assertEqual([c.value for c in ws[8][2:8]], [None,None,"X","X",None,None])
        self.assertEqual(ws["AZ8"].value, '=IF(COUNTBLANK(C8:AX8)=48,"",COUNTBLANK(C8:AX8)/2)')
        self.assertEqual(ws["AZ9"].value, "=COUNTBLANK(C9:AX9)/2")
        self.assertEqual(values["AZ10"].value, 23)
        self.assertEqual(ws["AZ17"].value, "=COUNTBLANK(C17:AX17)/2")
        self.assertEqual(ws["BB8"].value, "=SUM(AZ8:AZ14)")
        self.assertEqual(ws["BB9"].value, '=SUM(AZ9:AZ15)')
        for token in ("Call-out",
                      "Engine alarm", "Comp. rest 2026-11-01T03:00", "Master", "Checked", "Log 15", "Port"):
            self.assertIn(token, ws["BC8"].value)
