"""Tests for the OM35 v2.1 checker (R1, R2, R4, R5) with a brute-force oracle.

The oracle below intentionally does not use checker span/bisect helpers: it
linearly scans work/rest flags for R1/R2 and derives uncompressed month rest
spans for R4/R5.  Comparing complete results gives an executable specification
for strict in-month rolling windows, complete (not window-clipped) rest spans,
per-anchor-day aggregation and earliest-tie selection, rowRules, stats, and all
details of R1/R2/R4/R5.  R3 (rest-period count) was removed in v2.1.
"""
import calendar
import copy
import random
import unittest
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

from app import checker
from app.checker import ValidationError
from app.constants import LIMITS, RULES
from app.page1 import default_page1, normalize_page1

ROOT = Path(__file__).resolve().parent.parent


def marks_for(rows: dict[int, str]) -> list[str]:
    """Build the 31-row marks list from {day: 48-char pattern}."""
    out = ["0" * 48 for _ in range(31)]
    for day, pattern in rows.items():
        # Deliberately do not validate here: tests that expect ValidationError
        # for bad lengths/characters must pass the raw row through unchanged.
        out[day - 1] = pattern
    return out


def make_crew(sheet: str = "TEST", name: str = "TEST CREW", rank: str = "AB",
              rows: dict[int, str] | None = None,
              remarks: dict[str, str] | None = None,
              watchkeeper: object = False) -> dict:
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": watchkeeper,
        "marks": marks_for(rows or {}),
        "remarks": remarks or {},
    }


def make_state(crew: list[dict] | dict, year: int = 2026, month: int = 11) -> dict:
    if isinstance(crew, dict):
        crew = [crew]
    return {
        "ship": {"name": "TEST VESSEL", "imo": "1234567", "flag": "PANAMA"},
        "year": year,
        "month": month,
        "crew": crew,
    }


# ---------------------------------------------------------------------------
# Independent brute-force oracle (no production analysis helpers are used)
# ---------------------------------------------------------------------------

def _dt(year: int, month: int, t: int) -> datetime:
    return datetime(year, month, 1) + timedelta(minutes=30 * t)


def _window(year: int, month: int, t: int, width: int) -> dict:
    start = _dt(year, month, t)
    end = _dt(year, month, t + width)
    return {
        "start": start.strftime("%Y-%m-%dT%H:%M"),
        "end": end.strftime("%Y-%m-%dT%H:%M"),
        "label": f"{start:%m-%d %H:%M} → {end:%m-%d %H:%M}",
    }


def _scan_runs(flags: list[int], t: int, width: int) -> list[tuple[int, int]]:
    """Return absolute [start, end) rest runs found by a linear window scan."""
    runs: list[tuple[int, int]] = []
    i = t
    stop = t + width
    while i < stop:
        if flags[i] == 0:
            j = i
            while j < stop and flags[j] == 0:
                j += 1
            runs.append((i, j))
            i = j
        else:
            i += 1
    return runs


def _payload(year: int, month: int, runs: list[tuple[int, int]]) -> list[dict]:
    out = []
    for a, b in runs:
        start = _dt(year, month, a)
        end = _dt(year, month, b)
        out.append({
            "start": start.strftime("%Y-%m-%dT%H:%M"),
            "end": end.strftime("%Y-%m-%dT%H:%M"),
            "hours": (b - a) / 2.0,
            "label": f"{start:%m-%d %H:%M}–{end:%m-%d %H:%M}",
        })
    return out


def _oracle_crew(crew: dict, year: int, month: int) -> dict:
    dim = calendar.monthrange(year, month)[1]
    flags: list[int] = []  # 1 = work (V or X), 0 = rest
    overtime_slots = 0
    for day in range(dim):
        for ch in crew["marks"][day]:
            flags.append(0 if ch == "0" else 1)
            if ch == "X":
                overtime_slots += 1
    n = len(flags)

    # Complete month rest spans, derived independently by a linear scan.  R4
    # uses complete spans that intersect a window; it never cuts them at the
    # window edges.  R5/maxRestGap use the gaps between adjacent complete spans.
    spans: list[tuple[int, int]] = []
    i = 0
    while i < n:
        if flags[i] == 0:
            j = i
            while j < n and flags[j] == 0:
                j += 1
            spans.append((i, j))
            i = j
        else:
            i += 1

    # Per anchor day: only strict improvements replace the incumbent.  t is
    # scanned in ascending order, so ties keep the earliest window start.
    best24: dict[int, tuple[int, int]] = {}
    best_longest: dict[int, tuple[int, int, list[tuple[int, int]]]] = {}
    for t in range(0, n - 48 + 1):
        day = t // 48 + 1
        runs = _scan_runs(flags, t, 48)
        rest = sum(b - a for a, b in runs)
        if day not in best24 or rest < best24[day][0]:
            best24[day] = (rest, t)
        overlapping = [(a, b) for a, b in spans if b > t and a < t + 48]
        longest = max((b - a for a, b in overlapping), default=0)
        if day not in best_longest or longest < best_longest[day][0]:
            best_longest[day] = (longest, t, overlapping)

    best7d: dict[int, tuple[int, int]] = {}
    for t in range(0, n - 336 + 1):
        day = t // 48 + 1
        rest = sum(1 for value in flags[t:t + 336] if value == 0)
        if day not in best7d or rest < best7d[day][0]:
            best7d[day] = (rest, t)

    violations: list[dict] = []

    def date_of(day: int) -> str:
        return (datetime(year, month, 1) + timedelta(days=day - 1)).strftime("%Y-%m-%d")

    def base(rule: str, kind: str, day: int, actual, limit, window: dict) -> dict:
        return {
            "rule": rule, "kind": kind, "day": day, "date": date_of(day),
            "title": RULES[rule]["title"], "actual": actual, "limit": limit,
            "window": window,
        }

    for day in sorted(best24):
        rest, t = best24[day]
        if rest / 2.0 < LIMITS["rest24"]:
            actual = rest / 2.0
            limit = LIMITS["rest24"]
            violations.append(base("R1", "rest24", day, actual, limit, _window(year, month, t, 48)))

    for day in sorted(best7d):
        rest, t = best7d[day]
        if rest / 2.0 < LIMITS["rest7d"]:
            actual = rest / 2.0
            limit = LIMITS["rest7d"]
            violations.append(base("R2", "rest7d", day, actual, limit, _window(year, month, t, 336)))

    for day in sorted(best_longest):
        longest, t, overlapping = best_longest[day]
        if longest / 2.0 < LIMITS["longRest"]:
            actual = longest / 2.0
            limit = LIMITS["longRest"]
            v = base("R4", "longestRest24", day, actual, limit, _window(year, month, t, 48))
            v["longestRest"] = actual
            v["restPeriods"] = _payload(year, month, overlapping)
            violations.append(v)

    # Full-month rest spans for R5 and maxRestGap.
    internal_gaps: list[int] = []
    for (_, prev_end), (next_start, _) in zip(spans, spans[1:]):
        gap = next_start - prev_end
        internal_gaps.append(gap)
        if gap / 2.0 > LIMITS["gapRest"]:
            day = prev_end // 48 + 1
            actual = gap / 2.0
            limit = LIMITS["gapRest"]
            violations.append(base(
                "R5", "restGap", day, actual, limit, _window(year, month, prev_end, gap)
            ))

    violations.sort(key=lambda v: (v["day"], int(v["rule"][1:]), v["window"]["start"]))
    sets: dict[int, set[str]] = {}
    for v in violations:
        sets.setdefault(v["day"], set()).add(v["rule"])
    row_rules = {
        str(day): sorted(rules, key=lambda code: int(code[1:]))
        for day, rules in sorted(sets.items())
    }
    max_gap = max(internal_gaps) / 2.0 if internal_gaps else None
    work_slots = sum(flags)
    return {
        "sheet": crew["sheet"],
        "rank": crew["rank"],
        "name": crew["name"],
        "watchkeeper": crew["watchkeeper"],
        "ok": not violations,
        "violations": violations,
        "rowRules": row_rules,
        "stats": {
            "minRest24": min(v for v, _t in best24.values()) / 2.0,
            "minRest7d": min(v for v, _t in best7d.values()) / 2.0,
            "minLongestRest24": min(v for v, _t, _overlap in best_longest.values()) / 2.0,
            "maxRestGap": max_gap,
            "totals": {
                "work": work_slots / 2.0,
                "overtime": overtime_slots / 2.0,
                "rest": (n - work_slots) / 2.0,
            },
        },
    }


def _oracle_check(state: dict) -> dict:
    year, month = state["year"], state["month"]
    dim = calendar.monthrange(year, month)[1]
    crew = [_oracle_crew(person, year, month) for person in state["crew"]]
    total = sum(len(person["violations"]) for person in crew)
    return {
        "ok": total == 0,
        "year": year,
        "month": month,
        "daysInMonth": dim,
        "totalViolations": total,
        "crewsWithViolations": sum(1 for person in crew if not person["ok"]),
        "limits": LIMITS,
        "crew": crew,
    }


class OracleMixin:
    maxDiff = None

    def assert_text(self, violation: dict) -> None:
        text = violation["text"]
        self.assertIsInstance(text, str)
        self.assertTrue(text.strip())
        self.assertIn(violation["window"]["label"], text)
        self.assertIn(f"{violation['actual']:.1f}", text)
        self.assertIn(f"{violation['limit']:.1f}", text)
        if violation["rule"] == "R4":
            for period in violation["restPeriods"]:
                self.assertIn(period["label"], text)
            if not violation["restPeriods"]:
                self.assertIn("无休息段", text)
        if violation["rule"] == "R5":
            self.assertIn("连续工作", text)

    def assert_matches_oracle(self, state: dict) -> dict:
        result = checker.check_all(state)
        normalized = checker.normalize_state(state)
        expected = _oracle_check(normalized)
        self.assertEqual(set(result), set(expected))
        self.assertEqual(result["limits"], LIMITS)
        self.assertEqual(result["daysInMonth"], expected["daysInMonth"])
        self.assertEqual(result["totalViolations"], expected["totalViolations"])
        self.assertEqual(result["crewsWithViolations"], expected["crewsWithViolations"])
        self.assertEqual(len(result["crew"]), len(expected["crew"]))
        for got_crew, want_crew in zip(result["crew"], expected["crew"]):
            self.assertEqual(set(got_crew), set(want_crew))
            got_struct = dict(got_crew)
            got_struct["violations"] = [
                {key: value for key, value in violation.items() if key != "text"}
                for violation in got_crew["violations"]
            ]
            self.assertEqual(got_struct, want_crew)
            for violation in got_crew["violations"]:
                self.assert_text(violation)
            # Output ordering, anchor-day aggregation and rowRules invariants.
            keys = [
                (v["day"], int(v["rule"][1:]), v["window"]["start"])
                for v in got_crew["violations"]
            ]
            self.assertEqual(keys, sorted(keys))
            self.assertEqual(list(got_crew["rowRules"]), sorted(got_crew["rowRules"], key=int))
            per_rule_day = Counter((v["rule"], v["day"]) for v in got_crew["violations"])
            for (rule, _day), count in per_rule_day.items():
                if rule != "R5":
                    self.assertEqual(count, 1)
            self.assertEqual(
                got_crew["rowRules"],
                {
                    str(day): sorted({v["rule"] for v in got_crew["violations"] if v["day"] == day}, key=lambda r: int(r[1:]))
                    for day in sorted({v["day"] for v in got_crew["violations"]})
                },
            )
        return result



# ---------------------------------------------------------------------------
# Calendar, normalisation and validation (unchanged public API)
# ---------------------------------------------------------------------------

class RuleContractAndHelperTests(unittest.TestCase):
    def test_v21_rule_catalog_limits_and_stats_shape(self):
        self.assertEqual(tuple(RULES), ("R1", "R2", "R4", "R5"))
        self.assertNotIn("R3", RULES)
        self.assertEqual(checker.RULE_ORDER, {"R1": 0, "R2": 1, "R4": 2, "R5": 3})
        self.assertEqual(LIMITS, {
            "rest24": 10.0,
            "rest7d": 77.0,
            "longRest": 6.0,
            "gapRest": 14.0,
        })
        self.assertNotIn("maxRestPeriods", LIMITS)
        crew = checker.check_all(make_state(make_crew()))["crew"][0]
        self.assertEqual(set(crew["stats"]), {
            "minRest24", "minRest7d", "minLongestRest24", "maxRestGap", "totals",
        })
        self.assertNotIn("maxRestPeriods24", crew["stats"])

    def test_overlapping_rest_spans_returns_complete_spans_only(self):
        # Old _clipped_periods helper is gone; spans are returned with both
        # original month endpoints even when they cross a window edge.
        self.assertFalse(hasattr(checker, "_clipped_periods"))
        overlap = checker._overlapping_rest_spans
        starts = [0, 16, 40, 60]
        ends = [8, 20, 48, 70]
        self.assertEqual(overlap(starts, ends, 16, 40), [(16, 20)])
        self.assertEqual(overlap(starts, ends, 16, 41), [(16, 20), (40, 48)])
        self.assertEqual(overlap(starts, ends, 20, 40), [])
        self.assertEqual(overlap(starts, ends, 20, 41), [(40, 48)])
        self.assertEqual(overlap(starts, ends, 0, 48), [(0, 8), (16, 20), (40, 48)])
        self.assertEqual(overlap(starts, ends, 0, 0), [])


class CalendarAndValidationTests(OracleMixin, unittest.TestCase):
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
        self.assertEqual(len(sample["page1"]), 20)
        self.assertEqual(sample["page1"], default_page1())
        for person in sample["crew"]:
            self.assertNotIn("startDay", person)
            self.assertNotIn("endDay", person)
            self.assertEqual(len(person["marks"]), 31)
        three_o = next(c for c in sample["crew"] if c["sheet"] == "3O")
        self.assertEqual(len(three_o["marks"]), 31)
        self.assertEqual(three_o["marks"][30], "0" * 48)

    def test_normalize_state_defaults_carries_and_canonicalizes_page1(self):
        base = make_state([make_crew()])
        self.assertNotIn("page1", base)
        missing = checker.normalize_state(base)
        self.assertEqual(missing["page1"], default_page1())
        self.assertEqual(len(missing["page1"]), 20)
        explicit_none = checker.normalize_state({**base, "page1": None})
        self.assertEqual(explicit_none["page1"], default_page1())
        # A distinct, valid custom plan is carried by normalize_state and is
        # canonicalised through page1.normalize_page1.
        custom = copy.deepcopy(default_page1())
        for row in custom:
            row["sea"] = "0800-1200"
            row["port"] = "1300-1700"
        custom[1]["watchkeeping"] = True
        custom[2]["watchkeeping"] = False
        normalized = checker.normalize_state({**base, "page1": custom})
        self.assertEqual(normalized["page1"], normalize_page1(custom))
        self.assertNotEqual(normalized["page1"], default_page1())
        self.assertEqual(len(normalized["page1"]), 20)

    def test_normalize_state_and_check_all_reject_invalid_page1(self):
        base = make_state([make_crew()])
        rows = default_page1()
        wrong_rank = copy.deepcopy(rows)
        wrong_rank[0]["rank"] = "AB"
        missing_sea = copy.deepcopy(rows)
        del missing_sea[0]["sea"]
        bad_time = copy.deepcopy(rows)
        bad_time[0]["sea"] = "0800-2500"
        cases = [
            ("not a list", {"rows": []}, "20 行数组"),
            ("only 19 rows", rows[:19], "20 个职位行"),
            ("row 1 rank", wrong_rank, "第 1 行职位应为 MASTER"),
            ("missing sea", missing_sea, "第 1 行（MASTER）缺少海上排班"),
            ("bad sea time", bad_time, "第 1 行（MASTER）的海上排班格式不正确"),
        ]
        for label, page1, needle in cases:
            with self.subTest(case=label):
                state = {**base, "page1": page1}
                with self.assertRaises(ValidationError) as ctx:
                    checker.normalize_state(state)
                self.assertIn(needle, str(ctx.exception))
                with self.assertRaises(ValidationError):
                    checker.check_all(state)

    def test_page1_planned_schedule_is_carried_but_ignored_by_checker(self):
        # PAGE 1 is a plan, not evidence of actual work/rest: blank marks plus
        # a busy plan must stay compliant, and changing sample PAGE 1 must not
        # change any checker verdict.
        base_state = make_state([make_crew()])
        planned_state = copy.deepcopy(base_state)
        planned = copy.deepcopy(default_page1())
        for row in planned:
            row["sea"] = "0800-1200"
            row["port"] = "1300-1700"
        planned_state["page1"] = planned
        planned_result = self.assert_matches_oracle(planned_state)
        self.assertEqual(planned_result, checker.check_all(base_state))
        self.assertTrue(planned_result["ok"])
        self.assertEqual(planned_result["crew"][0]["stats"]["totals"]["work"], 0.0)
        sample = checker.load_sample()
        sample_planned = copy.deepcopy(sample)
        for row in sample_planned["page1"]:
            row["sea"] = "0800-1200"
            row["port"] = "1300-1700"
        self.assertNotEqual(sample_planned["page1"], sample["page1"])
        self.assertEqual(checker.check_all(sample_planned), checker.check_all(sample))

    def test_duplicate_sheet_names_ignoring_surrounding_spaces(self):
        for state in (
            make_state([make_crew("AB", "A ONE"), make_crew("AB ", "A TWO")]),
            make_state([make_crew("AB", "A ONE"), make_crew(" ab ", "A TWO")]),
        ):
            with self.assertRaises(ValidationError) as ctx:
                checker.normalize_state(state)
            self.assertIn("工作表名重复", str(ctx.exception))
        normalized = checker.normalize_state(make_state([make_crew(" AB  ")]))
        self.assertEqual(normalized["crew"][0]["sheet"], "AB")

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

    def test_legacy_service_days_are_ignored(self):
        # Old clients may still send startDay/endDay; they are dropped and the
        # whole month is checked.  15 h work on day 1 is R1 only (R2 is 77 h).
        crew = make_crew(rows={1: "V" * 30 + "0" * 18})
        crew.update(startDay=20, endDay=10)
        state = make_state([crew])
        normalized = checker.normalize_state(state)
        self.assertNotIn("startDay", normalized["crew"][0])
        self.assertNotIn("endDay", normalized["crew"][0])
        result = self.assert_matches_oracle(state)
        self.assertFalse(result["crew"][0]["ok"])
        self.assertEqual(result["crew"][0]["rowRules"], {"1": ["R1"]})

    def test_invalid_mark_rejected(self):
        with self.assertRaises(ValidationError) as ctx:
            checker.normalize_state(make_state([make_crew(rows={1: "V" * 47 + "A"})]))
        self.assertIn("非法标记", str(ctx.exception))

    def test_trailing_whitespace_is_tolerated_but_leading_whitespace_is_not(self):
        trailing = make_crew()
        trailing["marks"][0] = "V" + "0" * 47 + "   "
        normalized = checker.normalize_state(make_state([trailing]))
        self.assertEqual(normalized["crew"][0]["marks"][0], "V" + "0" * 47)
        # Leading whitespace must never be stripped: it cannot shift V/X.
        for bad in (" V" + "0" * 46, "V" * 24 + " " + "V" * 23, "\t" + "0" * 47):
            with self.subTest(bad=repr(bad)):
                with self.assertRaises(ValidationError) as ctx:
                    checker.normalize_state(make_state([make_crew(rows={1: bad})]))
                self.assertIn("非法标记", str(ctx.exception))

    def test_marks_row_length_is_padded_and_extra_rejected(self):
        crew = make_crew()
        crew["marks"][0] = "V"  # short row: padded with rest
        crew["marks"][1] = ""   # empty row: all rest
        state = checker.normalize_state(make_state([crew]))
        self.assertEqual(state["crew"][0]["marks"][0], "V" + "0" * 47)
        self.assertEqual(state["crew"][0]["marks"][1], "0" * 48)
        for bad in ("V" * 49, "V" * 48 + "0", "V" * 48 + "x"):
            with self.subTest(bad_len=len(bad)):
                with self.assertRaises(ValidationError):
                    checker.normalize_state(make_state([make_crew(rows={1: bad})]))

    def test_empty_crew_rejected_and_80_crew_boundary(self):
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([]))
        ok = [make_crew(f"S{i:02d}") for i in range(80)]
        self.assertEqual(len(checker.normalize_state(make_state(ok))["crew"]), 80)
        with self.assertRaises(ValidationError):
            checker.normalize_state(make_state([make_crew(f"S{i:02d}") for i in range(81)]))

    def test_bad_calendar_values_rejected(self):
        bad_values = [
            ("year", 1999), ("year", 2101), ("month", 0), ("month", 13),
            ("year", 2026.5), ("month", 11.25), ("year", float("inf")),
            ("month", float("nan")), ("year", True), ("month", True),
            ("year", "twenty"), ("month", ""), ("year", None),
        ]
        for field, value in bad_values:
            kwargs = {"year": 2026, "month": 11}
            kwargs[field] = value
            with self.subTest(field=field, value=repr(value)):
                with self.assertRaises(ValidationError):
                    checker.normalize_state(make_state([make_crew()], **kwargs))
        # Integral numeric forms are still normalised to real ints.
        state = checker.normalize_state(make_state([make_crew()], year=2026.0, month="11"))
        self.assertEqual((state["year"], state["month"]), (2026, 11))

    def test_watchkeeper_false_string_is_not_true(self):
        for value, expected in [("false", False), ("FALSE", False), (" true ", True),
                                ("0", False), ("1", True), ("", False), (0, False), (1, True)]:
            with self.subTest(value=value):
                state = make_state([make_crew(watchkeeper=value)])
                self.assertIs(checker.normalize_state(state)["crew"][0]["watchkeeper"], expected)
        missing = make_crew()
        missing.pop("watchkeeper")
        self.assertIs(checker.normalize_state(make_state([missing]))["crew"][0]["watchkeeper"], False)
        for bad in ("maybe", 2, 1.5, float("nan")):
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    checker.normalize_state(make_state([make_crew(watchkeeper=bad)]))

    def test_remarks_are_trimmed_and_out_of_month_dropped(self):
        crew = make_crew(remarks={"1": "  note one  ", "30": "last", "31": "stray"})
        state = checker.normalize_state(make_state([crew]))
        self.assertEqual(state["crew"][0]["remarks"], {"1": "note one", "30": "last"})
        for bad in ({"1.5": "x"}, {True: "x"}, {"not-a-day": "x"}):
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    checker.normalize_state(make_state([make_crew(remarks=bad)]))

    def test_missing_marks_default_to_blank_rest(self):
        crew = make_crew()
        crew.pop("marks")
        state = make_state([crew])
        normalized = checker.normalize_state(state)
        self.assertEqual(normalized["crew"][0]["marks"], ["0" * 48] * 31)
        result = self.assert_matches_oracle(state)
        self.assertTrue(result["ok"])
        self.assertEqual(result["crew"][0]["stats"]["totals"], {"work": 0.0, "overtime": 0.0, "rest": 720.0})

    def test_invalid_state_raises_before_partial_results(self):
        bad = make_state([make_crew(rows={1: "V" * 47 + "A"})])
        self.assertEqual(set(bad.keys()), {"ship", "year", "month", "crew"})
        with self.assertRaises(ValidationError):
            checker.check_all(bad)



# ---------------------------------------------------------------------------
# Rule boundary tests: exact thresholds, clipping, anchor ties, rowRules
# ---------------------------------------------------------------------------

class R1BoundaryTests(OracleMixin, unittest.TestCase):
    def test_14h_work_with_exact_10h_rest_passes(self):
        state = make_state(make_crew(rows={1: "V" * 28 + "0" * 20}))
        result = self.assert_matches_oracle(state)
        crew = result["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["stats"], {
            "minRest24": 10.0, "minRest7d": 154.0,
            "minLongestRest24": 706.0, "maxRestGap": None,
            "totals": {"work": 14.0, "overtime": 0.0, "rest": 706.0},
        })

    def test_14_5h_work_flags_R1_with_9_5h_rest(self):
        state = make_state(make_crew(rows={1: "V" * 29 + "0" * 19}))
        result = self.assert_matches_oracle(state)
        crew = result["crew"][0]
        self.assertFalse(crew["ok"])
        self.assertEqual([(v["rule"], v["kind"], v["day"], v["actual"]) for v in crew["violations"]],
                         [("R1", "rest24", 1, 9.5)])
        violation = crew["violations"][0]
        self.assertEqual((violation["limit"], violation["date"]), (10.0, "2026-11-01"))
        self.assertEqual(violation["window"], {
            "start": "2026-11-01T00:00", "end": "2026-11-02T00:00",
            "label": "11-01 00:00 → 11-02 00:00",
        })
        self.assertEqual(crew["rowRules"], {"1": ["R1"]})
        self.assertEqual(crew["stats"]["minRest24"], 9.5)
        self.assertEqual(crew["stats"]["minRest7d"], 153.5)
        self.assertEqual(crew["stats"]["minLongestRest24"], 705.5)
        self.assertEqual(crew["stats"]["totals"], {"work": 14.5, "overtime": 0.0, "rest": 705.5})

    def test_R1_tie_keeps_earliest_t_after_midnight_and_on_last_day(self):
        # Work only on Nov 30, 00:00-15:00.  The anchor-day-29 minimum is 9 h
        # from t=15:00 onward (many ties); the earliest is t=15:00, not t=0.
        state = make_state(make_crew(rows={30: "V" * 30 + "0" * 18}))
        crew = self.assert_matches_oracle(state)["crew"][0]
        self.assertEqual(crew["rowRules"], {"29": ["R1"], "30": ["R1", "R5"]})
        compact = [(v["rule"], v["day"], v["actual"], v["window"]["start"], v["window"]["end"])
                   for v in crew["violations"]]
        self.assertEqual(compact, [
            ("R1", 29, 9.0, "2026-11-29T15:00", "2026-11-30T15:00"),
            ("R1", 30, 9.0, "2026-11-30T00:00", "2026-12-01T00:00"),
            ("R5", 30, 15.0, "2026-11-30T00:00", "2026-11-30T15:00"),
        ])
        # The complete rest span starting 15:00 runs to month end; it is 9h+
        # even inside the tightest window, so the old clipped R4 is gone.
        self.assertNotIn("R4", {v["rule"] for v in crew["violations"]})
        self.assertEqual(crew["stats"], {
            "minRest24": 9.0, "minRest7d": 153.0,
            "minLongestRest24": 9.0, "maxRestGap": 15.0,
            "totals": {"work": 15.0, "overtime": 0.0, "rest": 705.0},
        })


class R2BoundaryTests(OracleMixin, unittest.TestCase):
    def test_seven_13h_days_give_exact_77h_rest_and_no_R2(self):
        rows = {day: "V" * 26 + "0" * 22 for day in range(1, 8)}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertEqual(crew["stats"]["minRest7d"], 77.0)
        self.assertEqual(crew["stats"]["minRest24"], 11.0)
        self.assertEqual(crew["stats"]["maxRestGap"], 13.0)
        self.assertEqual(crew["stats"]["minLongestRest24"], 11.0)
        self.assertEqual(crew["stats"]["totals"], {"work": 91.0, "overtime": 0.0, "rest": 629.0})
        self.assertNotIn("R2", {v["rule"] for v in crew["violations"]})
        # R2 is exactly at its limit.  The complete 11h rest spans also mean
        # the old window-clipped R4 false positives (5.5h pieces) are gone.
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["rowRules"], {})

    def test_76_5h_rest_flags_R2_on_first_anchor_day(self):
        rows = {day: "V" * 26 + "0" * 22 for day in range(1, 7)}
        rows[7] = "V" * 27 + "0" * 21
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        r2 = [v for v in crew["violations"] if v["rule"] == "R2"]
        self.assertEqual(len(r2), 1)
        violation = r2[0]
        self.assertEqual((violation["kind"], violation["day"], violation["actual"], violation["limit"]),
                         ("rest7d", 1, 76.5, 77.0))
        self.assertEqual(violation["window"], {
            "start": "2026-11-01T00:00", "end": "2026-11-08T00:00",
            "label": "11-01 00:00 → 11-08 00:00",
        })
        self.assertEqual(crew["stats"]["minRest7d"], 76.5)
        self.assertEqual(crew["stats"]["minRest24"], 10.5)
        self.assertEqual(crew["stats"]["minLongestRest24"], 11.0)
        self.assertEqual(crew["stats"]["maxRestGap"], 13.5)
        self.assertEqual(crew["stats"]["totals"], {"work": 91.5, "overtime": 0.0, "rest": 628.5})
        self.assertEqual(dict(Counter(v["rule"] for v in crew["violations"])), {"R2": 1})


class FullRestSpanBoundaryTests(OracleMixin, unittest.TestCase):
    def test_R3_is_removed_three_rest_periods_with_enough_rest_pass(self):
        # The old R3 example had three rest periods in the tightest window
        # (7h + 3h + 0.5h).  Under v2.1 no period-count rule exists, so the
        # only computed stats are the v2.1 ones and the crew is compliant.
        rows = {1: "V" * 16 + "0" * 14 + "V" * 12 + "0" * 6, 2: "V" + "0" * 47}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["rowRules"], {})
        self.assertEqual(crew["stats"], {
            "minRest24": 10.0, "minRest7d": 153.5, "minLongestRest24": 7.0,
            "maxRestGap": 6.0,
            "totals": {"work": 14.5, "overtime": 0.0, "rest": 705.5},
        })

    def test_two_long_rest_spans_with_one_12h_gap_pass_R4(self):
        # Rest 00:00-08:00 (8h), work 08:00-20:00, then rest 20:00-month end.
        # R4 uses complete spans: 8h and 700h, never a clipped 6h fragment.
        state = make_state(make_crew(rows={1: "0" * 16 + "V" * 24 + "0" * 8}))
        crew = self.assert_matches_oracle(state)["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["stats"], {
            "minRest24": 12.0, "minRest7d": 156.0,
            "minLongestRest24": 700.0, "maxRestGap": 12.0,
            "totals": {"work": 12.0, "overtime": 0.0, "rest": 708.0},
        })

    def test_four_2_5h_rests_report_only_R4_with_all_complete_periods(self):
        # Four 2.5h rests on day 1, then a 6h work block at the end.  The
        # day-1 00:00 window only touches those four complete spans (the next
        # rest span starts at day 2 00:00 and is outside [0,48)), so R4 is the
        # sole violation; there is no R3, and no clipped 5-period count.
        rows = {1: "0" * 5 + "V" * 4 + "0" * 5 + "V" * 4 + "0" * 5 + "V" * 4 + "0" * 5 + "V" * 4 + "V" * 12}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertEqual([(v["rule"], v["kind"], v["day"], v["actual"]) for v in crew["violations"]],
                         [("R4", "longestRest24", 1, 2.5)])
        self.assertEqual(crew["rowRules"], {"1": ["R4"]})
        r4 = crew["violations"][0]
        self.assertEqual(r4["window"], {
            "start": "2026-11-01T00:00", "end": "2026-11-02T00:00",
            "label": "11-01 00:00 → 11-02 00:00",
        })
        self.assertEqual(r4["restPeriods"], [
            {"start": "2026-11-01T00:00", "end": "2026-11-01T02:30", "hours": 2.5,
             "label": "11-01 00:00–11-01 02:30"},
            {"start": "2026-11-01T04:30", "end": "2026-11-01T07:00", "hours": 2.5,
             "label": "11-01 04:30–11-01 07:00"},
            {"start": "2026-11-01T09:00", "end": "2026-11-01T11:30", "hours": 2.5,
             "label": "11-01 09:00–11-01 11:30"},
            {"start": "2026-11-01T13:30", "end": "2026-11-01T16:00", "hours": 2.5,
             "label": "11-01 13:30–11-01 16:00"},
        ])
        self.assertEqual(crew["stats"], {
            "minRest24": 10.0, "minRest7d": 154.0, "minLongestRest24": 2.5,
            "maxRestGap": 8.0,
            "totals": {"work": 14.0, "overtime": 0.0, "rest": 706.0},
        })


class R4BoundaryTests(OracleMixin, unittest.TestCase):
    def test_5_5h_morning_rest_with_long_rest_after_midnight_passes_R4(self):
        # The old clipped oracle saw only a 5.5h piece and flagged R4.  The full
        # rest spans are 5.5h and 700.5h (19:30 -> month end); the day-1 windows
        # all intersect the 700.5h span, so R4 passes and the crew is compliant.
        rows = {1: "V" * 16 + "0" * 11 + "V" * 12 + "0" * 9}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["rowRules"], {})
        self.assertEqual(crew["stats"], {
            "minRest24": 10.0, "minRest7d": 154.0,
            "minLongestRest24": 700.5, "maxRestGap": 6.0,
            "totals": {"work": 14.0, "overtime": 0.0, "rest": 706.0},
        })

    def test_6h_morning_rest_and_long_rest_after_midnight_pass_R4(self):
        rows = {1: "V" * 16 + "0" * 12 + "V" * 12 + "0" * 8}
        state = make_state(make_crew(rows=rows))
        crew = self.assert_matches_oracle(state)["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["stats"], {
            "minRest24": 10.0, "minRest7d": 154.0,
            "minLongestRest24": 700.0, "maxRestGap": 6.0,
            "totals": {"work": 14.0, "overtime": 0.0, "rest": 706.0},
        })

    def test_30min_work_break_splits_rest_and_turns_R4_pass_into_fail(self):
        # Control: work 00-18, rest 18-24, then a 00:00-00:30 shift on day 2.
        # Window day1 00:00-24:00 has a single 6h rest -> R4 passes exactly.
        control = make_state(make_crew(rows={1: "V" * 36 + "0" * 12, 2: "V" + "0" * 47}))
        c0 = self.assert_matches_oracle(control)["crew"][0]
        self.assertEqual(dict(Counter(v["rule"] for v in c0["violations"])), {"R1": 1})
        self.assertEqual(c0["stats"]["minLongestRest24"], 6.0)
        self.assertEqual(c0["stats"]["minRest24"], 6.0)
        # Same day, but a 30-minute V at 21:00-21:30: rest is 3h + 2.5h.
        broken = make_state(make_crew(rows={1: "V" * 36 + "0" * 6 + "V" + "0" * 5, 2: "V" + "0" * 47}))
        c1 = self.assert_matches_oracle(broken)["crew"][0]
        self.assertEqual(dict(Counter(v["rule"] for v in c1["violations"])), {"R1": 1, "R4": 1})
        self.assertEqual(c1["rowRules"], {"1": ["R1", "R4"]})
        r4 = next(v for v in c1["violations"] if v["rule"] == "R4")
        self.assertEqual((r4["day"], r4["actual"], r4["window"]["label"]), (1, 3.0, "11-01 00:00 → 11-02 00:00"))
        self.assertEqual([(p["label"], p["hours"]) for p in r4["restPeriods"]],
                         [("11-01 18:00–11-01 21:00", 3.0), ("11-01 21:30–11-02 00:00", 2.5)])
        self.assertEqual(c1["stats"]["minLongestRest24"], 3.0)
        self.assertEqual(c1["stats"]["minRest24"], 5.5)
        self.assertEqual(c1["stats"]["minRest7d"], 149.0)
        self.assertEqual(c1["stats"]["maxRestGap"], 0.5)
        self.assertEqual(c1["stats"]["totals"], {"work": 19.0, "overtime": 0.0, "rest": 701.0})

    def test_full_span_crossing_midnight_is_11_5h_and_passes_even_with_3_5h_in_first_window(self):
        # Work 00:00-20:30 on day 1, rest 20:30 -> day 2 08:00, then work to
        # midnight, rest afterwards.  The t=0 window [0,48) only contains a
        # 3.5h fragment, but the complete intersecting span is 11.5h: R4 passes.
        # The old clipped oracle would have reported R4=3.5h here.
        rows = {1: "V" * 41 + "0" * 7, 2: "0" * 16 + "V" * 32}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertNotIn("R4", {v["rule"] for v in crew["violations"]})
        self.assertEqual([(v["rule"], v["day"], v["actual"], v["window"]["start"]) for v in crew["violations"]], [
            ("R1", 1, 3.5, "2026-11-01T00:00"),
            ("R1", 2, 8.0, "2026-11-02T00:00"),
            ("R5", 2, 16.0, "2026-11-02T08:00"),
        ])
        self.assertEqual(crew["stats"], {
            "minRest24": 3.5, "minRest7d": 131.5, "minLongestRest24": 11.5,
            "maxRestGap": 16.0,
            "totals": {"work": 36.5, "overtime": 0.0, "rest": 683.5},
        })

    def test_complete_5_5h_spans_crossing_midnight_still_fail_R4(self):
        # Two full rest spans of 5.5h (08:00-13:30 and 20:30 -> next day 02:00).
        # Even though only 3.5h of the second lies inside the day-1 window, R4
        # uses the complete 5.5h span, reports actual 5.5, and the day-2
        # midnight window also reports the same complete span ending 02:00.
        rows = {1: "V" * 16 + "0" * 11 + "V" * 14 + "0" * 7, 2: "0" * 4 + "V" * 44}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        self.assertEqual(crew["rowRules"], {"1": ["R1", "R4"], "2": ["R1", "R4", "R5"]})
        r4s = [v for v in crew["violations"] if v["rule"] == "R4"]
        self.assertEqual([(v["day"], v["actual"], v["window"]["start"], v["window"]["end"]) for v in r4s], [
            (1, 5.5, "2026-11-01T00:00", "2026-11-02T00:00"),
            (2, 5.5, "2026-11-02T00:00", "2026-11-03T00:00"),
        ])
        self.assertEqual(r4s[0]["restPeriods"], [
            {"start": "2026-11-01T08:00", "end": "2026-11-01T13:30", "hours": 5.5,
             "label": "11-01 08:00–11-01 13:30"},
            {"start": "2026-11-01T20:30", "end": "2026-11-02T02:00", "hours": 5.5,
             "label": "11-01 20:30–11-02 02:00"},
        ])
        self.assertEqual(r4s[1]["restPeriods"], [
            {"start": "2026-11-01T20:30", "end": "2026-11-02T02:00", "hours": 5.5,
             "label": "11-01 20:30–11-02 02:00"},
        ])
        self.assertEqual(crew["stats"], {
            "minRest24": 2.0, "minRest7d": 131.0, "minLongestRest24": 5.5,
            "maxRestGap": 22.0,
            "totals": {"work": 37.0, "overtime": 0.0, "rest": 683.0},
        })


class R5BoundaryTests(OracleMixin, unittest.TestCase):
    def test_14h_work_gap_passes_and_14_5h_gap_fails(self):
        exact_rows = {1: "V" * 16 + "0" * 4 + "V" * 28}  # rest 08-10, work 10-24, gap 14h
        exact = self.assert_matches_oracle(make_state(make_crew(rows=exact_rows)))["crew"][0]
        self.assertNotIn("R5", {v["rule"] for v in exact["violations"]})
        self.assertEqual(exact["rowRules"], {"1": ["R1", "R4"]})
        self.assertEqual(exact["stats"], {
            "minRest24": 2.0, "minRest7d": 146.0, "minLongestRest24": 2.0,
            "maxRestGap": 14.0,
            "totals": {"work": 22.0, "overtime": 0.0, "rest": 698.0},
        })
        # One extra 00:00-00:30 V on day 2 extends the gap to 14.5h.
        fail_rows = {1: "V" * 16 + "0" * 4 + "V" * 28, 2: "V" + "0" * 47}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=fail_rows)))["crew"][0]
        r5 = [v for v in crew["violations"] if v["rule"] == "R5"]
        self.assertEqual(len(r5), 1)
        violation = r5[0]
        self.assertEqual((violation["kind"], violation["day"], violation["actual"], violation["limit"]),
                         ("restGap", 1, 14.5, 14.0))
        self.assertEqual(violation["window"], {
            "start": "2026-11-01T10:00", "end": "2026-11-02T00:30",
            "label": "11-01 10:00 → 11-02 00:30",
        })
        self.assertEqual(crew["rowRules"], {"1": ["R1", "R4", "R5"]})
        self.assertEqual(crew["stats"], {
            "minRest24": 2.0, "minRest7d": 145.5, "minLongestRest24": 2.0,
            "maxRestGap": 14.5,
            "totals": {"work": 22.5, "overtime": 0.0, "rest": 697.5},
        })

    def test_two_R5_gaps_same_day_sort_by_window_and_rowRules_has_one_R5(self):
        rows = {2: "V" * 29 + "0" + "V" * 18, 3: "V" * 11 + "0" * 37}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        r5 = [v for v in crew["violations"] if v["rule"] == "R5"]
        self.assertEqual(len(r5), 2)
        self.assertEqual([(v["day"], v["actual"], v["window"]["start"], v["window"]["end"]) for v in r5], [
            (2, 14.5, "2026-11-02T00:00", "2026-11-02T14:30"),
            (2, 14.5, "2026-11-02T15:00", "2026-11-03T05:30"),
        ])
        self.assertEqual(crew["rowRules"]["2"], ["R1", "R4", "R5"])
        self.assertEqual(crew["rowRules"]["2"].count("R5"), 1)
        self.assertEqual(crew["rowRules"]["1"], ["R1"])
        self.assertEqual(crew["stats"], {
            "minRest24": 0.5, "minRest7d": 139.0, "minLongestRest24": 0.5,
            "maxRestGap": 14.5,
            "totals": {"work": 29.0, "overtime": 0.0, "rest": 691.0},
        })

    def test_R5_gap_crosses_midnight_and_surrounding_windows_are_clipped(self):
        rows = {1: "0" * 46 + "V" * 2, 2: "V" * 28 + "0" * 20}
        crew = self.assert_matches_oracle(make_state(make_crew(rows=rows)))["crew"][0]
        r5 = next(v for v in crew["violations"] if v["rule"] == "R5")
        self.assertEqual((r5["day"], r5["actual"]), (1, 15.0))
        self.assertEqual(r5["window"], {
            "start": "2026-11-01T23:00", "end": "2026-11-02T14:00",
            "label": "11-01 23:00 → 11-02 14:00",
        })
        self.assertNotIn("R4", {v["rule"] for v in crew["violations"]})
        self.assertEqual(crew["rowRules"], {"1": ["R1", "R5"]})
        self.assertEqual(crew["stats"], {
            "minRest24": 9.0, "minRest7d": 153.0, "minLongestRest24": 23.0,
            "maxRestGap": 15.0,
            "totals": {"work": 15.0, "overtime": 0.0, "rest": 705.0},
        })

    def test_month_boundary_work_runs_are_not_R5_gaps_and_stats_is_null(self):
        # Month-start 15h work run: only the rest span 15:00->month end exists,
        # so there is no internal gap -> maxRestGap is None and R1 catches it.
        start_state = make_state(make_crew(rows={1: "V" * 30 + "0" * 18}))
        start = self.assert_matches_oracle(start_state)["crew"][0]
        self.assertEqual(start["rowRules"], {"1": ["R1"]})
        self.assertEqual(start["stats"]["maxRestGap"], None)
        self.assertEqual(start["stats"]["minRest24"], 9.0)
        self.assertEqual(start["stats"]["minRest7d"], 153.0)
        self.assertEqual(start["stats"]["minLongestRest24"], 705.0)
        self.assertEqual(start["stats"]["totals"], {"work": 15.0, "overtime": 0.0, "rest": 705.0})
        self.assertEqual([(v["rule"], v["day"], v["actual"], v["window"]["start"]) for v in start["violations"]],
                         [("R1", 1, 9.0, "2026-11-01T00:00")])
        # Month-end 15h work run: rest is 00:00-15:00 only; no gap.  The R1
        # window starting 23:30 on day 29 is anchored on day 29 and has 9.5h rest.
        end_state = make_state(make_crew(rows={30: "0" * 18 + "V" * 30}))
        end = self.assert_matches_oracle(end_state)["crew"][0]
        self.assertEqual(end["rowRules"], {"29": ["R1"], "30": ["R1"]})
        self.assertEqual(end["stats"]["maxRestGap"], None)
        self.assertEqual(end["stats"]["minRest24"], 9.0)
        self.assertEqual(end["stats"]["minRest7d"], 153.0)
        self.assertEqual(end["stats"]["minLongestRest24"], 705.0)
        self.assertEqual([(v["rule"], v["day"], v["actual"], v["window"]["start"], v["window"]["end"]) for v in end["violations"]], [
            ("R1", 29, 9.5, "2026-11-29T23:30", "2026-11-30T23:30"),
            ("R1", 30, 9.0, "2026-11-30T00:00", "2026-12-01T00:00"),
        ])
        self.assertEqual(end["stats"]["totals"], {"work": 15.0, "overtime": 0.0, "rest": 705.0})



# ---------------------------------------------------------------------------
# Whole-month statistics, aggregation, sample and deterministic random cases
# ---------------------------------------------------------------------------

class MonthAndAggregationTests(OracleMixin, unittest.TestCase):
    def test_all_rest_month_is_ok_with_expected_stats(self):
        state = make_state(make_crew(rows={}))
        result = self.assert_matches_oracle(state)
        self.assertTrue(result["ok"])
        self.assertEqual(result["totalViolations"], 0)
        self.assertEqual(result["crewsWithViolations"], 0)
        crew = result["crew"][0]
        self.assertTrue(crew["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["rowRules"], {})
        self.assertEqual(crew["stats"], {
            "minRest24": 24.0, "minRest7d": 168.0,
            "minLongestRest24": 720.0, "maxRestGap": None,
            "totals": {"work": 0.0, "overtime": 0.0, "rest": 720.0},
        })

    def test_all_work_month_has_84_violations_and_earliest_midnight_ties(self):
        rows = {day: "V" * 48 for day in range(1, 31)}
        result = self.assert_matches_oracle(make_state(make_crew(rows=rows)))
        crew = result["crew"][0]
        self.assertFalse(result["ok"])
        self.assertFalse(crew["ok"])
        self.assertEqual(result["totalViolations"], 84)
        self.assertEqual(result["crewsWithViolations"], 1)
        self.assertEqual(len(crew["violations"]), 84)
        by_rule = {rule: [v for v in crew["violations"] if v["rule"] == rule]
                   for rule in ("R1", "R2", "R4", "R5")}
        self.assertEqual({rule: len(items) for rule, items in by_rule.items()},
                         {"R1": 30, "R2": 24, "R4": 30, "R5": 0})
        self.assertEqual([v["day"] for v in by_rule["R1"]], list(range(1, 31)))
        self.assertEqual([v["day"] for v in by_rule["R2"]], list(range(1, 25)))
        self.assertEqual([v["day"] for v in by_rule["R4"]], list(range(1, 31)))
        # Every window is a tie at zero rest; the earliest t is 00:00 of the anchor day.
        for violation in by_rule["R1"] + by_rule["R2"] + by_rule["R4"]:
            day = violation["day"]
            self.assertEqual(violation["actual"], 0.0)
            self.assertEqual(violation["window"]["start"], f"2026-11-{day:02d}T00:00")
        self.assertEqual(by_rule["R2"][0]["window"]["end"], "2026-11-08T00:00")
        self.assertEqual(by_rule["R2"][-1]["window"], {
            "start": "2026-11-24T00:00", "end": "2026-12-01T00:00",
            "label": "11-24 00:00 → 12-01 00:00",
        })
        self.assertEqual(by_rule["R1"][-1]["window"]["end"], "2026-12-01T00:00")
        expected_row_rules = {
            **{str(day): ["R1", "R2", "R4"] for day in range(1, 25)},
            **{str(day): ["R1", "R4"] for day in range(25, 31)},
        }
        self.assertEqual(crew["rowRules"], expected_row_rules)
        self.assertEqual(crew["stats"], {
            "minRest24": 0.0, "minRest7d": 0.0,
            "minLongestRest24": 0.0, "maxRestGap": None,
            "totals": {"work": 720.0, "overtime": 0.0, "rest": 0.0},
        })

    def test_month_length_leap_year_and_december_all_work_counts(self):
        for year, month, days in ((2026, 2, 28), (2024, 2, 29), (2026, 12, 31)):
            with self.subTest(year=year, month=month):
                rows = {day: "V" * 48 for day in range(1, days + 1)}
                state = make_state(make_crew(rows=rows), year=year, month=month)
                result = self.assert_matches_oracle(state)
                crew = result["crew"][0]
                self.assertEqual(result["daysInMonth"], days)
                self.assertEqual(result["totalViolations"], 3 * days - 6)
                self.assertEqual(dict(Counter(v["rule"] for v in crew["violations"])),
                                 {"R1": days, "R2": days - 6, "R4": days})
                self.assertEqual(crew["rowRules"]["1"], ["R1", "R2", "R4"])
                self.assertEqual(crew["rowRules"][str(days)], ["R1", "R4"])
                self.assertEqual(crew["stats"]["minRest24"], 0.0)
                self.assertEqual(crew["stats"]["minRest7d"], 0.0)
                self.assertEqual(crew["stats"]["totals"]["work"], float(days * 24))
                self.assertEqual(crew["stats"]["totals"]["rest"], 0.0)
        # Rest totals also follow the real month length (leap February = 696 h).
        leap_rest = self.assert_matches_oracle(
            make_state(make_crew(), year=2024, month=2))["crew"][0]
        self.assertEqual(leap_rest["stats"]["totals"]["rest"], 696.0)
        self.assertEqual(leap_rest["stats"]["minRest7d"], 168.0)

    def test_multi_crew_totals_counts_order_and_clean_crew_ok(self):
        clean = make_crew(sheet="Z-CLEAN", name="CLEAN CREW", rank="OS", rows={})
        short = make_crew(sheet="M-SHORT", name="SHORT CREW", rank="AB",
                          rows={1: "V" * 29 + "0" * 19})
        busy = make_crew(sheet="A-BUSY", name="BUSY CREW", rank="CO",
                         rows={day: "V" * 48 for day in range(1, 31)})
        result = self.assert_matches_oracle(make_state([clean, short, busy]))
        self.assertFalse(result["ok"])
        self.assertEqual(result["totalViolations"], 1 + 84)
        self.assertEqual(result["crewsWithViolations"], 2)
        self.assertEqual([c["sheet"] for c in result["crew"]], ["Z-CLEAN", "M-SHORT", "A-BUSY"])
        self.assertEqual([c["name"] for c in result["crew"]], ["CLEAN CREW", "SHORT CREW", "BUSY CREW"])
        self.assertEqual([len(c["violations"]) for c in result["crew"]], [0, 1, 84])
        self.assertEqual([c["ok"] for c in result["crew"]], [True, False, False])
        self.assertEqual(result["crew"][1]["rowRules"], {"1": ["R1"]})
        self.assertEqual(sum(len(c["violations"]) for c in result["crew"]),
                         result["totalViolations"])
        self.assertEqual([c["sheet"] for c in result["crew"]],
                         [c["sheet"] for c in checker.normalize_state(make_state([clean, short, busy]))["crew"]])

    def test_X_only_marks_are_work_and_count_as_overtime(self):
        rows = {day: "X" * 8 + "0" * 40 for day in range(1, 31)}
        result = self.assert_matches_oracle(make_state(make_crew(rows=rows)))
        crew = result["crew"][0]
        self.assertTrue(result["ok"])
        self.assertEqual(crew["violations"], [])
        self.assertEqual(crew["rowRules"], {})
        self.assertEqual(crew["stats"], {
            "minRest24": 20.0, "minRest7d": 140.0,
            "minLongestRest24": 20.0, "maxRestGap": 4.0,
            "totals": {"work": 120.0, "overtime": 120.0, "rest": 600.0},
        })

    def test_sample_v21_has_single_R4_violation_for_deng_zhiguo(self):
        result = self.assert_matches_oracle(checker.load_sample())
        self.assertFalse(result["ok"])
        self.assertEqual(result["totalViolations"], 1)
        self.assertEqual(result["crewsWithViolations"], 1)
        self.assertEqual((result["year"], result["month"], result["daysInMonth"]), (2026, 11, 30))
        self.assertEqual(Counter(v["rule"] for c in result["crew"] for v in c["violations"]),
                         {"R4": 1})
        expected_sheets = [
            "MASTER", "CO", "2O", "3O", "JO", "BSN", "AB HE", "AB XING",
            "AB DING", "AB QI", "OS ZHANG", "DC ZHANG", "DC DUAN", "COOK",
        ]
        self.assertEqual([c["sheet"] for c in result["crew"]], expected_sheets)
        self.assertEqual([len(c["violations"]) for c in result["crew"]],
                         [0, 0, 0, 0, 1] + [0] * 9)
        self.assertEqual([c["sheet"] for c in result["crew"] if not c["ok"]], ["JO"])
        self.assertEqual(result["crew"][0]["stats"], {
            "minRest24": 10.5, "minRest7d": 105.5,
            "minLongestRest24": 8.0, "maxRestGap": 6.5,
            "totals": {"work": 247.5, "overtime": 65.5, "rest": 472.5},
        })
        # R4 uses complete resting spans, not pieces clipped at the window edges.
        jo = next(c for c in result["crew"] if c["sheet"] == "JO")
        self.assertEqual((jo["rank"], jo["name"]), ("J/O", "DENG ZHIGUO"))
        self.assertFalse(jo["ok"])
        self.assertEqual(jo["rowRules"], {"4": ["R4"]})
        self.assertEqual(jo["stats"], {
            "minRest24": 10.5, "minRest7d": 104.0,
            "minLongestRest24": 5.5, "maxRestGap": 4.5,
            "totals": {"work": 250.5, "overtime": 68.5, "rest": 469.5},
        })
        self.assertEqual(len(jo["violations"]), 1)
        violation = jo["violations"][0]
        self.assertEqual(
            {key: value for key, value in violation.items() if key != "text"},
            {
                "rule": "R4", "kind": "longestRest24", "day": 4, "date": "2026-11-04",
                "title": RULES["R4"]["title"], "actual": 5.5, "limit": 6.0,
                "longestRest": 5.5,
                "restPeriods": [
                    {"start": "2026-11-04T20:30", "end": "2026-11-05T02:00", "hours": 5.5,
                     "label": "11-04 20:30–11-05 02:00"},
                    {"start": "2026-11-05T02:30", "end": "2026-11-05T08:00", "hours": 5.5,
                     "label": "11-05 02:30–11-05 08:00"},
                    {"start": "2026-11-05T12:00", "end": "2026-11-05T13:00", "hours": 1.0,
                     "label": "11-05 12:00–11-05 13:00"},
                ],
                "window": {
                    "start": "2026-11-04T16:00", "end": "2026-11-05T16:00",
                    "label": "11-04 16:00 → 11-05 16:00",
                },
            },
        )
        self.assert_text(violation)
        self.assertIn("完整连续休息段最长仅 5.5h", violation["text"])
        self.assertIn("不裁剪窗口两端的休息段", violation["text"])

    def test_deterministic_random_schedules_match_oracle(self):
        rng = random.Random(20261130)
        months = [(2026, 2, 0.12), (2024, 2, 0.30), (2026, 4, 0.48),
                  (2026, 11, 0.62), (2026, 12, 0.78)]
        for case in range(20):
            year, month, work_probability = months[case % len(months)]
            days = calendar.monthrange(year, month)[1]
            rows = {}
            for day in range(1, days + 1):
                slots = []
                for _ in range(48):
                    if rng.random() < work_probability:
                        slots.append("X" if rng.random() < 0.2 else "V")
                    else:
                        slots.append("0")
                rows[day] = "".join(slots)
            state = make_state(make_crew(sheet=f"R{case:02d}", name=f"RANDOM {case}",
                                         rows=rows), year=year, month=month)
            with self.subTest(case=case, year=year, month=month, p=work_probability):
                self.assert_matches_oracle(state)


if __name__ == "__main__":
    unittest.main()
