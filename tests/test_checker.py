"""Unit tests for the OM35 work/rest checker (rules A-E)."""
import calendar
import json
import unittest
from pathlib import Path

from app import checker
from app.checker import ValidationError

ROOT = Path(__file__).resolve().parent.parent


def marks_for(rows: dict[int, str], dim: int = 30) -> list[str]:
    """Build the 31-row marks list from {day: 48-char pattern}."""
    out = ["0" * 48 for _ in range(31)]
    for day, pattern in rows.items():
        if len(pattern) != 48:
            raise ValueError(f"day {day} pattern must be 48 chars, got {len(pattern)}")
        out[day - 1] = pattern
    return out


def make_crew(sheet: str = "TEST", name: str = "TEST CREW", rank: str = "AB",
              start: int = 1, end: int = 30, rows: dict[int, str] | None = None,
              remarks: dict[str, str] | None = None):
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": False,
        "startDay": start,
        "endDay": end,
        "marks": marks_for(rows or {}),
        "remarks": remarks or {},
    }


def make_state(crew, year: int = 2026, month: int = 11):
    return {
        "ship": {"name": "TEST VESSEL", "imo": "1234567", "flag": "PANAMA"},
        "year": year,
        "month": month,
        "crew": crew,
    }


class CalendarTests(unittest.TestCase):
    def test_month_lengths(self):
        self.assertEqual(checker.days_in_month(2026, 11), 30)
        self.assertEqual(checker.days_in_month(2026, 12), 31)
        self.assertEqual(checker.days_in_month(2026, 2), 28)
        self.assertEqual(checker.days_in_month(2024, 2), 29)

    def test_sample_is_canonical(self):
        sample = checker.load_sample()
        self.assertEqual(sample["ship"]["name"], "ASL HAIPHONG")
        self.assertEqual(sample["ship"]["imo"], "9963724")
        self.assertEqual(sample["year"], 2026)
        self.assertEqual(sample["month"], 11)
        self.assertEqual(len(sample["crew"]), 14)
        # The source workbook has a stray 31st row in 3O; it must be clamped
        # to November's 30 days and never treated as a 31st day.
        three_o = next(c for c in sample["crew"] if c["sheet"] == "3O")
        self.assertEqual(three_o["endDay"], 30)
        self.assertEqual(len(three_o["marks"]), 31)
        self.assertEqual(three_o["marks"][30], "0" * 48)


class ValidationTests(unittest.TestCase):
    def test_duplicate_sheet_names_ignoring_surrounding_spaces(self):
        state = make_state([
            make_crew("AB", "A ONE"),
            make_crew("AB ", "A TWO"),
        ])
        with self.assertRaises(ValidationError) as ctx:
            checker.normalize_state(state)
        self.assertIn("工作表名重复", str(ctx.exception))

    def test_reserved_and_invalid_sheet_names(self):
        for bad in ["PAGE 1", "page 3", "A/B", "A:B", "A*B", "A?B", "A[B]", "A\\B", "__X", "'AB'"]:
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    checker.normalize_state(make_state([make_crew(bad)]))

    def test_sheet_name_length_limit(self):
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([make_crew("X" * 32)]))
        state = checker.normalize_state(make_state([make_crew("X" * 31)]))
        self.assertEqual(state["crew"][0]["sheet"], "X" * 31)

    def test_start_after_end_rejected(self):
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([make_crew(start=20, end=10)]))

    def test_invalid_mark_rejected(self):
        with self.assertRaises(ValidationError) as ctx:
            checker.normalize_state(make_state([make_crew(rows={1: "V" * 47 + "A"})]))
        self.assertIn("非法标记", str(ctx.exception))

    def test_marks_row_length_is_padded_and_extra_rejected(self):
        crew = make_crew()
        crew["marks"][0] = "V"  # short row: padded with rest
        state = checker.normalize_state(make_state([crew]))
        self.assertEqual(state["crew"][0]["marks"][0], "V" + "0" * 47)

        crew = make_crew()
        crew["marks"][0] = "V" * 49
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([crew]))

    def test_empty_crew_rejected(self):
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([]))

    def test_bad_calendar_values_rejected(self):
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([make_crew()], year=1999))
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([make_crew()], month=13))

    def test_remarks_are_trimmed_and_out_of_month_dropped(self):
        crew = make_crew(remarks={"1": "  note one  ", "30": "last", "31": "stray"})
        state = checker.normalize_state(make_state([crew]))
        self.assertEqual(state["crew"][0]["remarks"], {"1": "note one", "30": "last"})


class SampleResultTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = checker.load_sample()
        cls.result = checker.check_all(cls.state)
        cls.by_sheet = {c["sheet"]: c for c in cls.result["crew"]}

    def test_sample_structure(self):
        self.assertEqual(len(self.result["crew"]), 14)
        self.assertFalse(self.result["ok"])
        self.assertEqual(self.result["totalViolations"], 4)
        self.assertEqual(self.result["crewsWithViolations"], 3)

    def test_sample_only_e_split_violations(self):
        found = []
        for crew in self.result["crew"]:
            for v in crew["violations"]:
                found.append((crew["sheet"], v["rule"], v["kind"], v["day"], v["actual"]))
        self.assertEqual(found, [
            ("2O", "E", "split", 2, 9.5),
            ("JO", "E", "split", 2, 9.5),
            ("JO", "E", "split", 4, 11.0),
            ("AB XING", "E", "split", 2, 9.5),
        ])

    def test_sample_e_split_details(self):
        jo = self.by_sheet["JO"]
        day2, day4 = jo["violations"]
        self.assertEqual((day2["top1"], day2["top2"]), (7.0, 2.5))
        self.assertEqual(day2["window"]["label"], "11-02 08:00 → 11-03 08:00")
        # 5.5 + 5.5 = 11h is at least 10h, but no single period reaches 6h.
        self.assertEqual((day4["top1"], day4["top2"]), (5.5, 5.5))
        self.assertIn("最长一段连续休息仅 5.5h", day4["text"])

    def test_sample_crews_without_violations_include_cook(self):
        # COOK has many short fragmented rests, but passes the top-two test.
        self.assertTrue(self.by_sheet["COOK"]["ok"])
        self.assertTrue(self.by_sheet["3O"]["ok"])
        self.assertTrue(self.by_sheet["MASTER"]["ok"])

    def test_sample_stats(self):
        master = self.by_sheet["MASTER"]
        self.assertEqual(master["stats"]["minRest24"], 10.5)
        self.assertEqual(master["stats"]["maxWork24"], 13.5)
        self.assertEqual(master["stats"]["minRest7d"], 105.5)
        self.assertEqual(master["stats"]["maxWork7d"], 62.5)
        self.assertEqual(master["stats"]["maxWorkStretch"], 6.5)
        self.assertEqual(master["stats"]["totals"], {"work": 247.5, "overtime": 65.5, "rest": 472.5})
        self.assertEqual(master["rowRules"], {})
        self.assertEqual(self.by_sheet["2O"]["rowRules"], {"2": ["E"]})
        self.assertEqual(self.by_sheet["JO"]["rowRules"], {"2": ["E"], "4": ["E"]})


class RuleTests(unittest.TestCase):
    def test_14h_work_with_10h_rest_exactly_passes(self):
        # 00:00-14:00 work, 14:00-24:00 rest; one-day service so B/D skip.
        pattern = "V" * 28 + "0" * 20
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertTrue(crew["ok"], crew["violations"])
        self.assertEqual(crew["stats"]["minRest24"], 10.0)
        self.assertEqual(crew["stats"]["maxWork24"], 14.0)
        self.assertIsNone(crew["stats"]["minRest7d"])
        self.assertIsNone(crew["stats"]["maxWork7d"])

    def test_15h_work_with_9h_rest_flags_a_c_and_e(self):
        # 00:00-15:00 continuous work; rest 9h; no 7-day window for 1-day service.
        pattern = "V" * 30 + "0" * 18
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertFalse(crew["ok"])
        rules = [(v["rule"], v["kind"]) for v in crew["violations"]]
        self.assertIn(("A", "rest24"), rules)
        self.assertIn(("C", "work24"), rules)
        self.assertIn(("E", "split"), rules)
        self.assertIn(("E", "stretch"), rules)
        self.assertEqual(crew["rowRules"], {"1": ["A", "C", "E"]})
        a = next(v for v in crew["violations"] if v["rule"] == "A")
        self.assertEqual((a["actual"], a["limit"]), (9.0, 10.0))
        c = next(v for v in crew["violations"] if v["rule"] == "C")
        self.assertEqual((c["actual"], c["limit"]), (15.0, 14.0))

    def test_7_days_of_12h_work_flags_d_only(self):
        # 7 x 12h work = 84h > 72h; rest 84h >= 77h; daily rest 12h.
        pattern = "0" * 16 + "V" * 24 + "0" * 8  # 08:00-20:00 work
        rows = {day: pattern for day in range(1, 8)}
        result = checker.check_all(make_state([make_crew(start=1, end=7, rows=rows)]))
        crew = result["crew"][0]
        self.assertFalse(crew["ok"])
        self.assertEqual([(v["rule"], v["day"], v["actual"]) for v in crew["violations"]],
                         [("D", 1, 84.0)])
        self.assertEqual(crew["stats"]["minRest7d"], 84.0)
        self.assertEqual(crew["stats"]["maxWork7d"], 84.0)

    def test_77h_rest_boundary_passes_b_but_work_limit_still_fails(self):
        # 7 x 13h work = 91h; rest 77h exactly -> B passes, D fails.
        pattern = "V" * 26 + "0" * 22  # 00:00-13:00 work
        rows = {day: pattern for day in range(1, 8)}
        result = checker.check_all(make_state([make_crew(start=1, end=7, rows=rows)]))
        crew = result["crew"][0]
        rules = sorted({v["rule"] for v in crew["violations"]})
        self.assertEqual(rules, ["D"])
        self.assertEqual(crew["stats"]["minRest7d"], 77.0)
        self.assertEqual(crew["stats"]["maxWork7d"], 91.0)

    def test_7_days_of_14h_work_flags_b_and_d_but_not_a_c(self):
        # 7 x 14h work = 98h; rest 70h; each 24h has exactly 10h rest.
        pattern = "V" * 28 + "0" * 20  # 00:00-14:00 work
        rows = {day: pattern for day in range(1, 8)}
        result = checker.check_all(make_state([make_crew(start=1, end=7, rows=rows)]))
        crew = result["crew"][0]
        self.assertEqual([(v["rule"], v["kind"], v["day"]) for v in crew["violations"]],
                         [("B", "rest7d", 1), ("D", "work7d", 1)])
        self.assertEqual(crew["stats"]["minRest7d"], 70.0)
        self.assertEqual(crew["stats"]["maxWork7d"], 98.0)

    def test_e_split_fails_when_top_two_total_under_10h(self):
        # Rest 6h + 3.5h are the two longest; a 1.5h rest does not help.
        # Work 00-06 (6h), rest 06-12 (6h), work 12-17 (5h),
        # rest 17-18:30 (1.5h), work 18:30-20:30 (2h), rest 20:30-24 (3.5h).
        pattern = "V" * 12 + "0" * 12 + "V" * 10 + "0" * 3 + "V" * 4 + "0" * 7
        self.assertEqual(len(pattern), 48)
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertEqual([(v["rule"], v["kind"], v["day"]) for v in crew["violations"]],
                         [("E", "split", 1)])
        violation = crew["violations"][0]
        self.assertEqual((violation["top1"], violation["top2"], violation["actual"]), (6.0, 3.5, 9.5))
        self.assertEqual(crew["stats"]["minRest24"], 11.0)
        self.assertEqual(crew["stats"]["maxWork24"], 13.0)

    def test_e_split_fails_when_longest_rest_is_under_6h(self):
        # Rest 5h + 5h + 2h = 12h; top two total 10h but no period reaches 6h.
        # Rest 00-05, work 05-11 (6h), rest 11-16 (5h), work 16-22 (6h), rest 22-24 (2h).
        pattern = "0" * 10 + "V" * 12 + "0" * 10 + "V" * 12 + "0" * 4
        self.assertEqual(len(pattern), 48)
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertEqual([(v["rule"], v["kind"], v["day"]) for v in crew["violations"]],
                         [("E", "split", 1)])
        v = crew["violations"][0]
        self.assertEqual((v["top1"], v["top2"], v["actual"]), (5.0, 5.0, 10.0))
        self.assertIn("最长一段连续休息仅 5.0h", v["text"])

    def test_e_split_passes_with_two_rests_one_at_least_6h(self):
        # Rest 7h + 3h = 10h; work 8h and 6h; all limits met.
        # Work 00-08, rest 08-15, work 15-21, rest 21-24.
        pattern = "V" * 16 + "0" * 14 + "V" * 12 + "0" * 6
        self.assertEqual(len(pattern), 48)
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertTrue(crew["ok"], crew["violations"])
        self.assertEqual(crew["stats"]["minRest24"], 10.0)
        self.assertEqual(crew["stats"]["maxWork24"], 14.0)

    def test_marks_outside_service_range_are_ignored(self):
        # Day 1 is 15h of work, but this crew only serves days 17-30.
        outside = "V" * 30 + "0" * 18
        result = checker.check_all(make_state([
            make_crew(start=17, end=30, rows={1: outside, 17: "0" * 48})
        ]))
        crew = result["crew"][0]
        self.assertTrue(crew["ok"], crew["violations"])
        self.assertEqual(crew["stats"]["totals"], {"work": 0.0, "overtime": 0.0, "rest": 336.0})
        # The violation in the ignored day also must not appear in stats.
        self.assertEqual(crew["stats"]["minRest24"], 24.0)

    def test_day_31_of_december_is_checked_and_anchored_on_day_31(self):
        pattern = "V" * 30 + "0" * 18  # 15h work, 9h rest on 31 Dec
        result = checker.check_all(make_state(
            [make_crew(start=31, end=31, rows={31: pattern})], year=2026, month=12
        ))
        crew = result["crew"][0]
        self.assertEqual(result["daysInMonth"], 31)
        self.assertEqual(crew["rowRules"], {"31": ["A", "C", "E"]})
        self.assertEqual(crew["violations"][0]["date"], "2026-12-31")
        self.assertTrue(all(v["day"] == 31 for v in crew["violations"]))
        self.assertEqual(crew["violations"][0]["window"]["label"], "12-31 00:00 → 01-01 00:00")

    def test_short_service_skips_seven_day_rules(self):
        # 3 days of 12h work: 36h work, no 168h window, so B/D must be skipped.
        pattern = "0" * 16 + "V" * 24 + "0" * 8
        rows = {day: pattern for day in range(1, 4)}
        result = checker.check_all(make_state([make_crew(start=1, end=3, rows=rows)]))
        crew = result["crew"][0]
        self.assertTrue(crew["ok"], crew["violations"])
        self.assertIsNone(crew["stats"]["minRest7d"])
        self.assertIsNone(crew["stats"]["maxWork7d"])

    def test_stats_reflect_v_and_x_both_as_work(self):
        # One day: 4h V, 4h X, 16h rest; total work 8h, overtime 4h, rest 16h.
        pattern = "V" * 8 + "X" * 8 + "0" * 32
        result = checker.check_all(make_state([make_crew(start=1, end=1, rows={1: pattern})]))
        crew = result["crew"][0]
        self.assertEqual(crew["stats"]["totals"], {"work": 8.0, "overtime": 4.0, "rest": 16.0})
        self.assertTrue(crew["ok"])

    def test_invalid_state_raises_before_partial_results(self):
        bad = make_state([make_crew(rows={1: "V" * 47 + "A"})])
        self.assertEqual(set(bad.keys()), {"ship", "year", "month", "crew"})
        with self.assertRaises(ValidationError):
            checker.check_all(bad)

    def test_half_hour_sliding_windows_detect_off_boundary_work(self):
        # Day 1: 00:30-15:30 work (15h); day 2: 00:00-00:30 work.
        # The worst 24h window is 00:30 day 1 -> 00:30 day 2: 15.5h work.
        day1 = "0" + "V" * 30 + "0" * 17
        day2 = "V" + "0" * 47
        result = checker.check_all(make_state([
            make_crew(start=1, end=2, rows={1: day1, 2: day2})
        ]))
        crew = result["crew"][0]
        self.assertIn("C", {v["rule"] for v in crew["violations"]})
        c = next(v for v in crew["violations"] if v["rule"] == "C")
        self.assertEqual(c["window"]["label"], "11-01 00:30 → 11-02 00:30")
        self.assertEqual(c["actual"], 15.5)


if __name__ == "__main__":
    unittest.main()
