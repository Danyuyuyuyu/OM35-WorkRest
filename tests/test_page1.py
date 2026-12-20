"""Unit tests for the editable PAGE 1 work-hours template (v2.1)."""
from __future__ import annotations

import copy
import unittest
from pathlib import Path

from openpyxl import load_workbook

from app.page1 import (
    DEFAULT_ROWS,
    PAGE1_SPECS,
    Page1Error,
    canonical_schedule,
    default_page1,
    default_rows,
    hours_text,
    normalize_page1,
    parse_schedule,
    schedule_hours,
    schedule_slots,
)

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "app" / "assets" / "template.xlsx"
EXPECTED_RANKS = [
    "MASTER", "C/O", "2/O", "3/O", "C/E", "2/E", "3/E", "EE", "J/O", "OS",
    "D/C", "BOSUN", "AB1", "AB2", "AB3", "FITTER", "OLR", "E/C1", "E/C2", "C/COOK",
]


class Page1DefaultTests(unittest.TestCase):
    def test_ranks_and_watchkeeping_flags(self):
        rows = default_page1()
        self.assertEqual([r["rank"] for r in rows], EXPECTED_RANKS)
        self.assertEqual(len(PAGE1_SPECS), 20)
        watch = {r["rank"] for r in rows if r["watchkeeping"]}
        self.assertEqual(watch, {"C/O", "2/O", "3/O", "AB1", "AB2", "AB3"})
        self.assertTrue(all(set(r) == {"rank", "watchkeeping", "sea", "port"} for r in rows))

    def test_defaults_match_shipped_template_values(self):
        wb = load_workbook(TEMPLATE, read_only=True, data_only=False)
        ws = wb["PAGE 1"]
        rows = default_page1()
        for offset, row in enumerate(rows):
            excel_row = 21 + offset
            watch = row["watchkeeping"]
            sea_col, port_col = ("E", "Q") if watch else ("K", "W")
            self.assertEqual(ws[f"B{excel_row}"].value.strip(), row["rank"])
            self.assertEqual(row["sea"], canonical_schedule(ws[f"{sea_col}{excel_row}"].value))
            self.assertEqual(row["port"], canonical_schedule(ws[f"{port_col}{excel_row}"].value))
            self.assertEqual(ws[f"AY{excel_row}"].value.strip(), "8h/16h")
            self.assertEqual(ws[f"AZ{excel_row}"].value.strip(), "8h/16h")
        wb.close()

    def test_hardcoded_fallback_matches_loaded_template_and_is_fresh(self):
        rows = default_page1()
        expected = [
            {"rank": rank, "watchkeeping": watch, "sea": sea, "port": port}
            for rank, watch, sea, port in DEFAULT_ROWS
        ]
        self.assertEqual(rows, expected)
        self.assertEqual(default_rows(), list(DEFAULT_ROWS))
        first = default_page1()
        first[0]["sea"] = ""
        self.assertNotEqual(first[0]["sea"], default_page1()[0]["sea"])

    def test_bad_template_raises_page1_error(self):
        with self.assertRaises(Page1Error):
            default_page1(TEMPLATE.with_name("no-such-template.xlsx"))


class ScheduleParsingTests(unittest.TestCase):
    def test_canonical_accepts_common_time_and_separator_forms(self):
        expected = "0800-1200 1300-1700"
        for text in (
            "0800-1200 1300-1700",
            "08:00 - 12:00，13:00~17:00",
            "800–1200; 1300—1700",
            "0800至1200、1300～1700",
            "  0800-1200\n 1300-1700  ",
            "0800-1200,1300-1700",
        ):
            with self.subTest(text=text):
                self.assertEqual(canonical_schedule(text), expected)

    def test_midnight_and_boundaries_are_half_open(self):
        self.assertEqual(canonical_schedule("0000-2400"), "0000-2400")
        self.assertEqual(schedule_hours("0000-2400"), (24.0, 0.0))
        self.assertEqual(schedule_slots("0000-2400"), set(range(48)))
        self.assertEqual(canonical_schedule("2300-0000"), "2300-0000")
        self.assertEqual(schedule_slots("2300-0000"), {46, 47})
        self.assertEqual(canonical_schedule("2300-0100"), "2300-0100")
        self.assertEqual(schedule_slots("2300-0100"), {46, 47, 0, 1})
        self.assertEqual(canonical_schedule("0000-0030"), "0000-0030")
        self.assertEqual(schedule_slots("0000-0030"), {0})
        self.assertEqual(canonical_schedule("2330-0230"), "2330-0230")
        self.assertEqual(len(parse_schedule("2330-0230")), 1)
        self.assertTrue(parse_schedule("2330-0230")[0].wraps)
        self.assertFalse(parse_schedule("2300-0000")[0].wraps)

    def test_hours_and_empty_schedule(self):
        self.assertEqual(schedule_hours("0800-1200 1300-1700"), (8.0, 16.0))
        self.assertEqual(schedule_hours("0600-0800 1000-1200 1400-1800"), (8.0, 16.0))
        self.assertEqual(schedule_hours("0600-0800 1000-1200 1400-1700"), (7.0, 17.0))
        self.assertEqual(schedule_hours("2330-0230 0900-1400"), (8.0, 16.0))
        self.assertEqual(schedule_hours("2200-0600"), (8.0, 16.0))
        self.assertEqual(schedule_hours(""), (0.0, 24.0))
        self.assertEqual(schedule_hours("   "), (0.0, 24.0))
        self.assertEqual(canonical_schedule(""), "")
        self.assertEqual([hours_text(h) for h in (0, 7, 8, 8.5, 23.5, 24)], ["0", "7", "8", "8.5", "23.5", "24"])
        twelve = " ".join(f"{h:02d}00-{h:02d}30" for h in range(12))
        self.assertEqual(canonical_schedule(twelve), twelve)

    def test_invalid_formats_minutes_and_ranges(self):
        for text in (
            "0815-1200", "08:15-12:00", "0800-1260", "0800-2500", "25:00-26:00",
            "2400-0100", "2400-2400", "0800-08:5", "0800", "0800-", "abc",
            "0800-1200 xyz", "xyz 0800-1200", "0800--1200", "0800-1200 1300",
            "0800-0800", "0000-0000", "12:00-12:00",
        ):
            with self.subTest(text=text):
                with self.assertRaises(Page1Error):
                    canonical_schedule(text)
            with self.assertRaises(Page1Error):
                canonical_schedule(None)
            with self.assertRaises(Page1Error):
                canonical_schedule(1200)

    def test_overlap_and_missing_separator_are_rejected(self):
        for text in (
            "0800-1200 1100-1300",
            "0800-1200 0800-0830",
            "2300-0100 0030-0200",
            "2200-0030 0000-0100",
            "0800-12001200-1300",
            "0000-2400 0800-0900",
        ):
            with self.subTest(text=text):
                with self.assertRaises(Page1Error):
                    canonical_schedule(text)
        # Touching intervals are not overlapping.
        self.assertEqual(canonical_schedule("0800-1200 1200-1300"), "0800-1200 1200-1300")
        self.assertEqual(canonical_schedule("2300-0100 0100-0200"), "2300-0100 0100-0200")
        self.assertEqual(canonical_schedule("2200-2400 0000-0100"), "2200-2400 0000-0100")

    def test_more_than_twelve_intervals_is_rejected(self):
        thirteen = " ".join(f"{h:02d}00-{h:02d}30" for h in range(13))
        with self.assertRaises(Page1Error):
            parse_schedule(thirteen)


class NormalizePage1Tests(unittest.TestCase):
    def make_rows(self):
        return default_page1()

    def test_none_uses_template_defaults(self):
        self.assertEqual(normalize_page1(None), default_page1())

    def test_canonicalizes_without_mutating_input(self):
        rows = self.make_rows()
        rows[1]["sea"] = "04:00 - 08:00，16:00~20:00"
        rows[12]["port"] = " 0700-1100  1200-1600 "
        rows[5]["sea"] = ""
        before = copy.deepcopy(rows)
        out = normalize_page1(rows)
        self.assertEqual(rows, before)
        self.assertEqual(out[1]["sea"], "0400-0800 1600-2000")
        self.assertEqual(out[12]["port"], "0700-1100 1200-1600")
        self.assertEqual(out[5]["sea"], "")
        self.assertIsNot(out[1], rows[1])

    def test_rank_and_watchkeeping_are_canonical_from_spec(self):
        rows = self.make_rows()
        rows[2]["rank"] = " 2/o "
        rows[1]["rank"] = "c/o"
        rows[0].pop("rank")
        rows[0]["watchkeeping"] = True
        out = normalize_page1(rows)
        self.assertEqual(out[0]["rank"], "MASTER")
        self.assertEqual(out[1]["rank"], "C/O")
        self.assertEqual(out[2]["rank"], "2/O")
        self.assertFalse(out[0]["watchkeeping"])
        self.assertTrue(out[1]["watchkeeping"])
        out[0]["extra"] = "ignored"
        clean = normalize_page1(self.make_rows())
        self.assertNotIn("extra", clean[0])

    def test_payload_shape_errors_name_the_row(self):
        for raw in ("bad", {}, [default_page1()[0]] * 19, [default_page1()[0]] * 21):
            with self.subTest(raw=type(raw).__name__):
                with self.assertRaises(Page1Error):
                    normalize_page1(raw)
        rows = self.make_rows()
        rows[0]["rank"] = "C/O"
        with self.assertRaisesRegex(Page1Error, "第 1 行.*MASTER"):
            normalize_page1(rows)
        rows = self.make_rows()
        rows[4] = "not-a-dict"
        with self.assertRaisesRegex(Page1Error, "第 5 行.*C/E"):
            normalize_page1(rows)
        rows = self.make_rows()
        rows[1].pop("sea")
        with self.assertRaisesRegex(Page1Error, "第 2 行.*C/O.*海上排班"):
            normalize_page1(rows)
        rows = self.make_rows()
        rows[1]["sea"] = None
        with self.assertRaisesRegex(Page1Error, "第 2 行.*海上排班.*文本"):
            normalize_page1(rows)
        rows = self.make_rows()
        rows[19]["port"] = "0815-1200"
        with self.assertRaisesRegex(Page1Error, "第 20 行.*C/COOK.*在港排班"):
            normalize_page1(rows)


if __name__ == "__main__":
    unittest.main()
