"""Workbook export tests: layout, formulas, dynamic sheets and sample data."""
import copy
import io
import unittest

import openpyxl
from openpyxl import load_workbook

from app import checker, workbook
from app.checker import ValidationError

ROOT_SHEETS = [
    "PAGE 1", "MASTER", "CO", "2O", "3O", "JO", "BSN", "AB HE", "AB XING",
    "AB DING", "AB QI", "OS ZHANG", "DC ZHANG", "DC DUAN", "COOK", "PAGE 3",
]


def blank_marks():
    return ["0" * 48 for _ in range(31)]


def normalized(ship=None, year=2026, month=11, crew=None):
    state = {
        "ship": ship or {"name": "TEST VESSEL", "imo": "1234567", "flag": "PANAMA"},
        "year": year,
        "month": month,
        "crew": crew,
    }
    return checker.normalize_state(state)


def sample_state():
    return copy.deepcopy(checker.load_sample())


def build(state):
    raw = workbook.build_workbook(state)
    wb = load_workbook(io.BytesIO(raw))
    return raw, wb


def print_range(ws):
    """Sheet-qualified print areas are normalised to the cell range."""
    return str(ws.print_area).split("!")[-1].replace("$", "")


def title_rows(ws):
    return str(ws.print_title_rows).replace("$", "")


class SampleExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = sample_state()
        cls.raw, cls.wb = build(cls.state)
        cls.template = load_workbook(workbook.TEMPLATE_PATH)

    def test_file_is_zip_and_reasonable_size(self):
        self.assertTrue(self.raw.startswith(b"PK"))
        self.assertGreater(len(self.raw), 200_000)
        self.assertLess(len(self.raw), 5_000_000)

    def test_sheet_order_and_names(self):
        self.assertEqual(self.wb.sheetnames, ROOT_SHEETS)

    def test_page1_only_ship_fields_are_replaced(self):
        p1 = self.wb["PAGE 1"]
        tpl = self.template["PAGE 1"]
        self.assertIn("ASL HAIPHONG", p1["B7"].value)
        self.assertIn("9963724", p1["X7"].value)
        self.assertIn("LIBERIA", p1["AT7"].value)
        # Every other PAGE 1 cell must stay exactly as the template (manual).
        for row in tpl.iter_rows():
            for cell in row:
                if cell.coordinate in {"B7", "X7", "AT7"}:
                    continue
                self.assertEqual(
                    cell.value,
                    p1[cell.coordinate].value,
                    f"PAGE 1 {cell.coordinate} changed unexpectedly",
                )
        self.assertEqual(len(p1._images), len(tpl._images))
        self.assertEqual(len(p1.merged_cells.ranges), len(tpl.merged_cells.ranges))
        self.assertEqual(print_range(p1), print_range(tpl))

    def test_page3_preserved(self):
        p3 = self.wb["PAGE 3"]
        tpl = self.template["PAGE 3"]
        self.assertEqual(p3["A1"].value, tpl["A1"].value)
        self.assertEqual(len(p3._images), 1)
        self.assertEqual(len(p3.merged_cells.ranges), len(tpl.merged_cells.ranges))
        self.assertEqual(print_range(p3), print_range(tpl))

    def test_crew_layout_and_headers(self):
        ws = self.wb["MASTER"]
        self.assertEqual(ws["A5"].value, "M.V. ")
        self.assertEqual(ws["B5"].value, " ASL HAIPHONG")
        self.assertEqual(ws["N5"].value, "IMO No. ")
        self.assertEqual(ws["Q5"].value, 9963724)
        self.assertEqual(ws["AA5"].value, "MASTER")
        self.assertEqual(ws["AM5"].value, "WANG XIQIN")
        self.assertEqual(ws["BA5"].value, "30/11/2026")
        self.assertEqual(ws["BC5"].value, "WatchKeeper       N")
        self.assertEqual(len(ws.merged_cells.ranges), 65)
        self.assertEqual(print_range(ws), "A1:BC53")
        self.assertEqual(title_rows(ws), "1:28")

    def test_all_crews_fill_every_day_of_the_month(self):
        xing = self.wb["AB XING"]
        self.assertEqual(xing["A8"].value, 1)
        self.assertEqual(xing["A24"].value, 17)
        self.assertEqual(xing["A25"].value, 18)
        self.assertEqual(xing["A37"].value, 30)
        self.assertIsNone(xing["A38"].value)
        self.assertEqual(xing["BA5"].value, "30/11/2026")

        ding = self.wb["AB DING"]
        self.assertEqual(ding["A8"].value, 1)
        self.assertEqual(ding["A23"].value, 16)
        self.assertEqual(ding["A24"].value, 17)
        self.assertEqual(ding["A37"].value, 30)
        self.assertEqual(ding["BA5"].value, "30/11/2026")

        three_o = self.wb["3O"]
        self.assertEqual(three_o["A37"].value, 30)
        self.assertIsNone(three_o["A38"].value)  # stray 31st day was clamped
        self.assertEqual(three_o["BA5"].value, "30/11/2026")

    def test_marks_roundtrip_and_rest_cells_are_blank(self):
        for person in self.state["crew"]:
            ws = self.wb[person["sheet"]]
            for day in range(1, 31):
                row = day + 7
                expected = person["marks"][day - 1]
                for offset, ch in enumerate(expected):
                    actual = ws.cell(row, 3 + offset).value
                    if ch in ("V", "X"):
                        self.assertEqual(actual, ch, f"{person['sheet']} day {day} slot {offset}")
                    else:
                        self.assertIsNone(actual, f"{person['sheet']} day {day} slot {offset}")
            self.assertEqual(ws["A40"].value, "TOTAL")

    def test_ab_ding_partial_marks_are_not_lost(self):
        # Regression: AB DING's first work day is the 17th (row 24).
        person = next(c for c in self.state["crew"] if c["sheet"] == "AB DING")
        ws = self.wb["AB DING"]
        row = 24
        expected = person["marks"][16]
        roundtrip = "".join(
            (ws.cell(row, 3 + i).value or "0") for i in range(48)
        )
        self.assertEqual(roundtrip, expected)
        self.assertGreater(sum(ch in "VX" for ch in roundtrip), 0)
        self.assertEqual(ws["A24"].value, 17)

    def test_formulas_for_full_month_and_boundaries(self):
        ws = self.wb["MASTER"]
        self.assertEqual(
            ws["AY8"].value,
            '=COUNTIF(C8:AX8,"X")/2',
        )
        self.assertEqual(
            ws["AZ8"].value, '=COUNTBLANK(C8:AX8)/2'
        )
        self.assertEqual(
            ws["BA8"].value, '=(48-COUNTBLANK(C8:AX8))/2'
        )
        # Day 1 uses rows 8..14; day 17 uses rows 24..30.
        self.assertEqual(
            ws["BB8"].value, '=COUNTBLANK(C8:AX14)/2'
        )
        self.assertEqual(
            ws["BB24"].value, '=COUNTBLANK(C24:AX30)/2'
        )
        # Day 25 would run past the 30-day month: use the last 7 days (rows
        # 31..37 = days 24..30) instead of including blank rows.
        self.assertEqual(
            ws["BB31"].value, '=COUNTBLANK(C31:AX37)/2'
        )
        self.assertEqual(
            ws["BB37"].value, '=COUNTBLANK(C31:AX37)/2'
        )
        # Spare rows beyond the month still stay blank.
        self.assertEqual(
            ws["AY38"].value,
            '=IF(COUNTBLANK(C38:AX38)=48,"",COUNTIF(C38:AX38,"X")/2)',
        )
        self.assertEqual(
            ws["AZ38"].value,
            '=IF(COUNTBLANK(C38:AX38)=48,"",COUNTBLANK(C38:AX38)/2)',
        )
        self.assertIsNone(ws["BB40"].value)
        self.assertEqual(ws["AY40"].value, "=SUM(AY8:AY39)")
        self.assertEqual(ws["AZ40"].value, "=SUM(AZ8:AZ39)")
        self.assertEqual(ws["BA40"].value, "=SUM(BA8:BA39)")

    def test_seven_day_windows_use_the_full_month_for_every_crew(self):
        xing = self.wb["AB XING"]
        self.assertEqual(
            xing["BB19"].value, '=COUNTBLANK(C19:AX25)/2'
        )
        self.assertEqual(
            xing["BB24"].value, '=COUNTBLANK(C24:AX30)/2'
        )
        # AB XING days 18..30 have no V/X at all. With "blank = rest" they
        # must still count as 24h rest, not display blank.
        self.assertEqual(xing["A25"].value, 18)
        self.assertEqual(xing["AY25"].value, '=COUNTIF(C25:AX25,"X")/2')
        self.assertEqual(xing["AZ25"].value, '=COUNTBLANK(C25:AX25)/2')
        self.assertEqual(xing["BA25"].value, '=(48-COUNTBLANK(C25:AX25))/2')
        self.assertEqual(xing["BB25"].value, '=COUNTBLANK(C25:AX31)/2')
        ding = self.wb["AB DING"]
        self.assertEqual(
            ding["BB24"].value, '=COUNTBLANK(C24:AX30)/2'
        )
        self.assertEqual(
            ding["BB37"].value, '=COUNTBLANK(C31:AX37)/2'
        )
        self.assertEqual(ding["A8"].value, 1)
        self.assertEqual(ding["A23"].value, 16)

    def test_conditional_formatting_is_the_three_original_rules(self):
        for name in ROOT_SHEETS[1:-1]:
            with self.subTest(sheet=name):
                ws = self.wb[name]
                formatting = list(ws.conditional_formatting)
                self.assertEqual(len(formatting), 3)
                by_range = {str(item.sqref): item.rules for item in formatting}
                self.assertEqual(set(by_range), {"C8:AX39", "BB8:BB39", "AZ8:AZ39"})
                x_rule = by_range["C8:AX39"][0]
                self.assertEqual(x_rule.type, "cellIs")
                self.assertEqual(x_rule.operator, "equal")
                self.assertEqual(x_rule.formula, ['"X"'])
                self.assertEqual(x_rule.dxf.font.color.rgb, "FF0000FF")
                bb_rule = by_range["BB8:BB39"][0]
                self.assertEqual(bb_rule.type, "expression")
                self.assertEqual(bb_rule.formula, ["BB8<77"])
                self.assertEqual(bb_rule.dxf.font.color.rgb, "FFFF0000")
                az_rule = by_range["AZ8:AZ39"][0]
                self.assertEqual(az_rule.formula, ["AZ8<10"])

    def test_calculation_and_print_settings(self):
        self.assertTrue(self.wb.calculation.fullCalcOnLoad)
        self.assertEqual(self.wb.calculation.calcMode, "auto")
        ws = self.wb["2O"]
        self.assertEqual(ws.page_setup.orientation, "landscape")
        self.assertEqual(ws.page_setup.paperSize, 9)
        self.assertEqual(ws.page_setup.fitToWidth, 1)
        self.assertEqual(ws.page_setup.fitToHeight, 0)

    def test_remarks_are_exported_on_the_right_day(self):
        state = sample_state()
        crew = state["crew"][0]
        crew["remarks"] = {"1": "first day note", "17": "mid month"}
        state["crew"] = [crew]
        _, wb = build(state)
        ws = wb[crew["sheet"]]
        self.assertEqual(ws["BC8"].value, "first day note")
        self.assertEqual(ws["BC24"].value, "mid month")
        self.assertIsNone(ws["BC25"].value)


class DynamicRosterTests(unittest.TestCase):
    def test_two_people_only_keep_their_sheets(self):
        state = sample_state()
        state["ship"] = {"name": "TEST VESSEL", "imo": "1234567", "flag": "PANAMA"}
        first = copy.deepcopy(state["crew"][0])
        second = copy.deepcopy(state["crew"][1])
        first.update(sheet="ALPHA", rank="MASTER", name="ZHANG SAN", remarks={}, marks=blank_marks())
        second.update(sheet="BETA", rank="CO", name="LI SI", remarks={}, marks=blank_marks())
        state["crew"] = [first, second]
        _, wb = build(state)
        self.assertEqual(wb.sheetnames, ["PAGE 1", "ALPHA", "BETA", "PAGE 3"])
        alpha, beta = wb["ALPHA"], wb["BETA"]
        self.assertEqual(alpha["AM5"].value, "ZHANG SAN")
        self.assertEqual(beta["AM5"].value, "LI SI")
        self.assertEqual(beta["A8"].value, 1)
        self.assertEqual(beta["A37"].value, 30)
        self.assertEqual(beta["BA5"].value, "30/11/2026")
        self.assertEqual(len(beta.merged_cells.ranges), 65)
        self.assertEqual(len(list(beta.conditional_formatting)), 3)
        self.assertEqual(print_range(beta), "A1:BC53")
        self.assertEqual(len(wb["PAGE 3"]._images), 1)
        self.assertEqual(len(wb["PAGE 1"]._images), 0)
        self.assertTrue(wb["PAGE 1"]["B7"].value.startswith("Name of Ship :"))
        self.assertTrue(wb["PAGE 1"]["B7"].value.endswith("TEST VESSEL"))

    def test_more_than_fourteen_people_clone_extra_sheets(self):
        state = sample_state()
        for i in range(2):
            person = copy.deepcopy(state["crew"][0])
            person.update(
                sheet=f"EXTRA {i + 1}",
                rank="AB",
                name=f"EXTRA CREW {i + 1}",
                remarks={},
                marks=blank_marks(),
            )
            person["marks"][0] = "V" * 16 + "0" * 32
            state["crew"].append(person)
        state["year"], state["month"] = 2026, 12
        _, wb = build(state)
        expected = ["PAGE 1"] + [c["sheet"] for c in state["crew"]] + ["PAGE 3"]
        self.assertEqual(wb.sheetnames, expected)
        self.assertEqual(len(wb.sheetnames), 18)
        self.assertNotIn("MASTER ", wb.sheetnames)
        self.assertFalse(any(name.startswith("__om35") for name in wb.sheetnames))
        extra = wb["EXTRA 2"]
        self.assertEqual(extra["AM5"].value, "EXTRA CREW 2")
        self.assertEqual(extra["A8"].value, 1)
        self.assertEqual(extra["A37"].value, 30)
        self.assertEqual(len(extra.merged_cells.ranges), 65)
        self.assertEqual(len(list(extra.conditional_formatting)), 3)
        self.assertEqual(print_range(extra), "A1:BC53")
        self.assertEqual(title_rows(extra), "1:28")
        self.assertEqual(extra.page_setup.orientation, "landscape")
        self.assertEqual(len(wb["PAGE 3"]._images), 1)
        # Cloned sheet must carry the same V marks through its day-1 row.
        roundtrip = "".join((extra.cell(8, 3 + i).value or "0") for i in range(48))
        self.assertEqual(roundtrip, "V" * 16 + "0" * 32)
        # The first original sheet is reused, not duplicated.
        self.assertEqual(wb["MASTER"]["AM5"].value, "WANG XIQIN")
        self.assertEqual(print_range(wb["MASTER"]), "A1:BC53")
        self.assertEqual(len(list(wb["MASTER"].conditional_formatting)), 3)


class EdgeCaseExportTests(unittest.TestCase):
    def test_december_31_day_month_has_day_31_row(self):
        state = {
            "ship": {"name": "DEC SHIP", "imo": "", "flag": ""},
            "year": 2026,
            "month": 12,
            "crew": [{
                "sheet": "DEC CREW",
                "rank": "AB",
                "name": "DEC SAILOR",
                "watchkeeper": False,
                "marks": ["0" * 48] * 30 + ["V" * 30 + "0" * 18],
                "remarks": {"31": "new year eve"},
            }],
        }
        _, wb = build(state)
        ws = wb["DEC CREW"]
        self.assertEqual(ws["A8"].value, 1)
        self.assertEqual(ws["A38"].value, 31)
        self.assertEqual(ws["A39"].value, None)
        self.assertEqual(ws["BA5"].value, "31/12/2026")
        self.assertEqual(ws["BC38"].value, "new year eve")
        self.assertEqual(
            ws["BB37"].value, '=COUNTBLANK(C32:AX38)/2'
        )
        self.assertEqual(
            ws["BB38"].value, '=COUNTBLANK(C32:AX38)/2'
        )
        self.assertEqual(ws["C38"].value, "V")
        self.assertEqual(ws["AF38"].value, "V")  # 30 V slots: C..AF
        self.assertIsNone(ws["AG38"].value)

    def test_february_28_day_month_has_no_day_29_to_31(self):
        state = {
            "ship": {"name": "FEB SHIP", "imo": "0012345", "flag": "CHINA"},
            "year": 2026,
            "month": 2,
            "crew": [{
                "sheet": "FEB CREW",
                "rank": "OS",
                "name": "FEB SAILOR",
                "marks": ["V" * 16 + "0" * 32] * 28,
                "remarks": {},
            }],
        }
        state["crew"][0]["marks"] = ["V" * 16 + "0" * 32] * 28
        _, wb = build(state)
        ws = wb["FEB CREW"]
        self.assertEqual(ws["A35"].value, 28)
        self.assertIsNone(ws["A36"].value)
        self.assertIsNone(ws["A37"].value)
        self.assertEqual(ws["BA5"].value, "28/02/2026")
        # Non-numeric/leading-zero IMO must survive as text, not become 12345.
        self.assertEqual(ws["Q5"].value, "0012345")
        self.assertIn("0012345", wb["PAGE 1"]["X7"].value)
        self.assertIn("CHINA", wb["PAGE 1"]["AT7"].value)

    def test_day1_marks_and_remarks_are_exported_for_a_full_month(self):
        state = {
            "ship": {"name": "FULL MONTH", "imo": "9999999", "flag": "PANAMA"},
            "year": 2026,
            "month": 11,
            "crew": [{
                "sheet": "FULL MONTH",
                "rank": "AB",
                "name": "DAY ONE SAILOR",
                "marks": ["V" * 30 + "0" * 18] + ["0" * 48] * 29,
                "remarks": {"1": "day one note", "30": "last day"},
            }],
        }
        _, wb = build(state)
        ws = wb["FULL MONTH"]
        self.assertEqual(ws["A8"].value, 1)
        self.assertEqual(ws["A37"].value, 30)
        self.assertEqual(ws["C8"].value, "V")
        self.assertEqual(ws["BC8"].value, "day one note")
        self.assertEqual(ws["BC37"].value, "last day")
        for row in (9, 24, 30, 37):
            self.assertTrue(all(ws.cell(row, c).value is None for c in range(3, 51)))

    def test_empty_ship_labels_stay_intact(self):
        state = {
            "ship": {"name": "", "imo": "", "flag": ""},
            "year": 2026,
            "month": 11,
            "crew": [{
                "sheet": "ONE", "rank": "AB", "name": "ONE SAILOR",
                "marks": blank_marks(), "remarks": {},
            }],
        }
        _, wb = build(state)
        p1 = wb["PAGE 1"]
        self.assertTrue(p1["B7"].value.startswith("Name of Ship :"))
        self.assertTrue(p1["X7"].value.startswith("IMO Number:"))
        self.assertTrue(p1["AT7"].value.startswith("Flag of Ship:"))
        self.assertTrue(p1["B7"].value.endswith(" "))
        ws = wb["ONE"]
        self.assertEqual(ws["B5"].value, " ")
        self.assertIn(ws["Q5"].value, (None, ""))

    def test_export_filename(self):
        state = sample_state()
        self.assertEqual(
            workbook.export_filename(state),
            "OM35_工时检查_2026-11_ASL_HAIPHONG.xlsx",
        )
        state["ship"]["name"] = "M/V ASL / HAIPHONG (2026)"
        self.assertEqual(
            workbook.export_filename(state),
            "OM35_工时检查_2026-11_M_V_ASL_HAIPHONG_2026.xlsx",
        )
        state["ship"]["name"] = ""
        self.assertEqual(workbook.export_filename(state), "OM35_工时检查_2026-11.xlsx")

    def test_invalid_state_raises_validation_error(self):
        state = sample_state()
        state["crew"] = []
        with self.assertRaises(ValidationError):
            workbook.build_workbook(state)

    def test_missing_template_raises_workbook_error(self):
        state = sample_state()
        original = workbook.TEMPLATE_PATH
        try:
            workbook.TEMPLATE_PATH = original.with_name("no-such-template.xlsx")
            with self.assertRaises(workbook.WorkbookError):
                workbook.build_workbook(state)
        finally:
            workbook.TEMPLATE_PATH = original


if __name__ == "__main__":
    unittest.main()
