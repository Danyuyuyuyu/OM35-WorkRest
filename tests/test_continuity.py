"""Regression cases from the November audit plus cross-year service periods."""
import copy
import io
import unittest
import zipfile

from openpyxl import load_workbook

from tests.testdata import load_sample
from app.checker import ValidationError, check_all, normalize_state
from app.workbook import build_workbook, sanitized_template, TEMPLATE_PATH


def record(year, month, rows, **person):
    return dict(year=year, month=month, ship=dict(imo="1234567", name="DEMO"),
                crew=[dict(name="PERSON A", rank="AB", sheet="ONE",
                           marks=[rows.get(d, "0"*48) for d in range(1, 32)], **person)])


def analysis(current, *others):
    return check_all(current, adjacent=others)["crew"][0]


class ContinuityTests(unittest.TestCase):
    def setUp(self):
        self.prev = record(2026, 12, {31: "0"*28+"X"*20})
        self.next = record(2027, 1, {1: "V"*20+"0"*28})

    def test_twenty_hours_across_year_in_either_month(self):
        for current, other in [(self.prev, self.next), (self.next, self.prev)]:
            self.assertTrue(analysis(current)["ok"])
            result = analysis(current, other)
            self.assertEqual(result["stats"]["totals"]["work"],10)
            self.assertEqual(result["stats"]["totals"]["rest"],734)
            self.assertEqual(result["stats"]["minRest24"],4)
            self.assertEqual(result["stats"]["minLongestRest24"],4)
            self.assertEqual(result["stats"]["maxRestGap"],20)
            gap, = [v for v in result["violations"] if v["rule"] == "R5"]
            self.assertEqual(gap["window"]["start"], "2026-12-31T14:00")
            self.assertEqual(gap["window"]["end"], "2027-01-01T10:00")
            self.assertEqual(gap["day"],31 if current is self.prev else 1)
            self.assertEqual(gap["date"],"2026-12-31")
            self.assertEqual(result["stats"]["totals"]["overtime"],10 if current is self.prev else 0)

    def test_week_crosses_leap_february(self):
        pattern = "V"*27+"0"*21
        a = record(2024,2,dict.fromkeys(range(27,30), pattern))
        b = record(2024,3,dict.fromkeys(range(1,5), pattern))
        for first,second in ((a,b),(b,a)):
            self.assertGreaterEqual(analysis(first)["stats"]["minRest7d"],77)
            r = analysis(first,second)
            self.assertEqual(r["stats"]["minRest7d"],73.5)
            self.assertIn("R2", {v["rule"] for v in r["violations"]})

    def test_identity_and_vessel_boundaries(self):
        for key,value in (("imo","7654321"),("imo","")):
            other = copy.deepcopy(self.next)
            other["ship"][key] = value
            self.assertFalse(analysis(self.prev,other)["coverage"]["next"])
        for changes in ({"name":"ANOTHER"},{"crewId":"10"},{"startDay":2},{"startSlot":1}):
            other = copy.deepcopy(self.next)
            other["crew"][0].update(changes)
            self.assertFalse(analysis(self.prev,other)["coverage"]["next"])
        other = copy.deepcopy(self.next)
        other["crew"].append(dict(other["crew"][0],sheet="TWO"))
        self.assertFalse(analysis(self.prev,other)["coverage"]["next"])
        self.assertFalse(analysis(other,self.prev)["coverage"]["previous"])
        other["crew"][0].update(crewId="A",name="CHANGED",sheet="RENAMED")
        self.prev["crew"][0]["crewId"]="a"
        self.assertTrue(analysis(self.prev,other)["coverage"]["next"])
        other["crew"][1]["crewId"]="a"
        with self.assertRaises(ValidationError):
            normalize_state(other)

    def test_context_requires_continuous_dates_and_only_overlapping_windows(self):
        self.prev["crew"][0].update(endDay=30)
        self.assertFalse(analysis(self.next,self.prev)["coverage"]["previous"])
        self.prev["crew"][0].update(endDay=31, marks=["V"*48]+["0"*48]*30)
        self.assertTrue(analysis(self.next,self.prev)["ok"])
        self.next["crew"][0].update(startDay=2,endDay=3)
        result = analysis(self.next,self.prev)
        self.assertEqual(result["stats"]["totals"]["work"],0)
        self.assertIsNone(result["stats"]["minRest7d"])
        self.assertTrue(result["coverage"]["notes"])

    def test_partial_period_keeps_draft_but_excludes_inactive_hours_and_remarks(self):
        current=record(2024,2,{1:"X"*48, 15:"V"*16+"0"*32,29:"X"*48},
                       startDay=15,endDay=20,remarks={"1":"BEFORE", "15":"OK", "29":"AFTER"})
        self.assertEqual(normalize_state(current)["crew"][0]["marks"][0],"X"*48)
        r=analysis(current)
        self.assertEqual(r["stats"]["totals"], dict(work=8,rest=136,overtime=0))
        self.assertEqual(r["violations"],[])
        ws=load_workbook(io.BytesIO(build_workbook(current)))["ONE"]
        for row in [8,21,28,36]:
            for col in ["A","C","BC"]:
                self.assertIsNone(ws[f"{col}{row}"].value)
        self.assertEqual(ws["BA5"].value,"20/02/2024")
        self.assertEqual(ws["BC22"].value,"OK")
        self.assertEqual(ws["A27"].value,20)
        self.assertEqual(ws["BB22"].value, '=""')

    def test_week_at_end_of_february_and_31_day_month(self):
        rows = {d: "V"*d + "0"*(48-d) for d in range(1, 32)}
        for year, month, end in [(2026, 2, 28), (2024, 2, 29), (2026, 12, 31)]:
            with self.subTest(year=year, month=month):
                data = build_workbook(record(year, month, rows))
                ws = load_workbook(io.BytesIO(data), data_only=True)["ONE"]
                for d in range(1, end + 1):
                    middle = d + 3 if d <= end - 6 else d - 3
                    self.assertEqual(ws[f"BB{d+7}"].value, 7*(24-middle/2))
                self.assertIsNone(ws[f"BB{end+8}"].value)

    def test_week_only_includes_complete_days_on_board(self):
        # Exactly seven whole days between two partial handovers.
        current = record(2026, 11, {28: "V"*48}, startDay=22, startSlot=1,
                         endDay=30, endSlot=47)
        data = build_workbook(current)
        ws = load_workbook(io.BytesIO(data), data_only=True)["ONE"]
        self.assertEqual([ws[f"BB{d+7}"].value for d in range(22, 31)],
                         [None] + [144]*7 + [None])
        # Moving the handover later leaves only six complete days.
        current["crew"][0]["startDay"] = 23
        ws = load_workbook(io.BytesIO(build_workbook(current)), data_only=True)["ONE"]
        self.assertTrue(all(ws[f"BB{d+7}"].value is None for d in range(22, 31)))

    def test_november_export_handover_and_day_25(self):
        data = build_workbook(load_sample())
        book = load_workbook(io.BytesIO(data), data_only=True)
        for i in (3, 9):
            self.assertEqual(book.worksheets[i]["BB32"].value, 107)
        leaving, joining = book.worksheets[8:10]
        self.assertEqual([leaving[f"BB{r}"].value for r in range(19, 25)],
                         [107.5, 109, 109, 109.5, 109.5, 113.5])
        self.assertIsNone(leaving["BB25"].value)
        self.assertIsNone(joining["BB23"].value)
        self.assertEqual(joining["BB24"].value, 110.5)

    def test_half_hour_changeover_hides_work_and_protects_excel_rest(self):
        current = record(2026, 11, {17: "X"*25 + "0"*8 + "V"*15},
                         startDay=17, endDay=17, startSlot=24, endSlot=35)
        result = analysis(current)
        self.assertEqual(result["stats"]["totals"], dict(work=1.5, rest=4, overtime=0.5))
        self.assertIsNone(result["stats"]["minRest24"])
        ws = load_workbook(io.BytesIO(build_workbook(current)))["ONE"]
        self.assertEqual(ws["AZ24"].value, "=COUNTBLANK(AA24:AK24)/2")
        self.assertEqual(ws["BC24"].value, "On board 12:00-17:30")
        self.assertIsNone(ws["Z24"].value)
        self.assertEqual(ws["AA24"].value, "X")
        self.assertEqual(ws["AK24"].value, "V")
        self.assertIsNone(ws["AL24"].value)
        current["crew"][0]["endSlot"] = 24
        with self.assertRaises(ValidationError):
            analysis(current)

    def test_no_bridge_over_a_half_hour_absence(self):
        self.prev["crew"][0]["endSlot"] = 47
        self.assertFalse(analysis(self.next,self.prev)["coverage"]["previous"])
        self.assertFalse(analysis(self.prev,self.next)["coverage"]["next"])

    def test_all_original_names_removed_from_fresh_export_and_clean_template(self):
        sample=load_sample()
        for raw in (sanitized_template(TEMPLATE_PATH), build_workbook(self.next)):
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                data=b'\n'.join(archive.read(n) for n in archive.namelist())
            for token in [c["name"] for c in sample["crew"]]+[sample["ship"]["name"],sample["ship"]["imo"],"17-NOV-2026"]:
                self.assertFalse(token.encode() in data, '原表身份信息残留')
            p1=load_workbook(io.BytesIO(raw))["PAGE 1"]
            self.assertIsNone(p1["AY42"].value)
            self.assertEqual(p1["B8"].value.strip(),"Latest update of table:")
        self.next["crew"][0]["rank"]="MASTER"
        self.next["ship"]["updated"]="2026-12-31"
        p1=load_workbook(io.BytesIO(build_workbook(self.next)))["PAGE 1"]
        self.assertEqual(p1["AY42"].value,"PERSON A")
        self.assertTrue(p1["B8"].value.endswith("31-DEC-2026"))
