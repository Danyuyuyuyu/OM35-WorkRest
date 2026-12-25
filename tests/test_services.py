"""Contract, orchestration and capacity tests without an HTTP listener."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tests.testdata import load_sample
from app import checker, constants, drafts, page1, records, services, workbook


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.state = load_sample()
        self.state["crew"] = self.state["crew"][:2]

    def test_stateless_analysis_never_reads_saved_months(self):
        with patch.object(drafts, "read_month", side_effect=AssertionError):
            self.assertEqual(services.analyze_month(self.state), checker.check_all(self.state))

    def test_incremental_checks_match_full_review(self):
        cache = checker.CrewCheckCache()
        first, second = self.state["crew"]

        def verify(expected, **options):
            with patch.object(checker, "analyze_crew", wraps=checker.analyze_crew) as check:
                result = services.analyze_month(self.state, cache=cache, **options)
                self.assertEqual([call.args[0]["sheet"] for call in check.call_args_list], expected)
            self.assertEqual(result, checker.check_all(self.state))

        both = [first["sheet"], second["sheet"]]
        verify(both)
        first["remarks"] = {"1": "AT SEA"}
        verify([])
        first["marks"][0] = "X" * 48
        verify(both[:1])
        first["marks"][0] = "0" * 48
        second["marks"][0] = "V" * 48
        verify(both)
        verify(both, force=True)
        verify(both, vessel="other")

    def test_cached_checks_reconsider_neighbor_and_identity_changes(self):
        cache = checker.CrewCheckCache()
        current = records.normalize_state(self.state)
        previous = records.normalize_state(dict(self.state, month=10))
        for month in (current, previous):
            for c in month["crew"]:
                c.update(crewId="", startDay=1, startSlot=0, endSlot=48, endDay=31 if month is previous else 30)
        def verify(count):
            with patch.object(checker, "analyze_crew", wraps=checker.analyze_crew) as check:
                result = checker.check_month(current, adjacent=[previous], same_vessel=True, cache=cache)
                self.assertEqual(check.call_count, count)
            self.assertEqual(result, checker.check_month(current, adjacent=[previous], same_vessel=True))
        verify(2)
        previous["crew"][0]["marks"][-1] = "X" * 48
        verify(1)
        current["crew"][0]["name"] = current["crew"][1]["name"]
        verify(2)

    def test_analysis_validates_each_month_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "db"
            for month in (10, 12):
                drafts.save_month(path, dict(self.state, month=month), 0, 0)
            with patch.object(records, "normalize_state", wraps=records.normalize_state) as normalize:
                services.analyze_month(self.state, draft_path=path)
                self.assertEqual([c.args[0]["month"] for c in normalize.call_args_list], [11, 10, 12])

    def test_export_validates_once_and_matches_public_api(self):
        with patch.object(records, "normalize_state", wraps=records.normalize_state) as normalize:
            name, data = services.export_month(self.state)
            normalize.assert_called_once_with(self.state)
        self.assertEqual(name, workbook.export_filename(self.state))
        self.assertEqual(data, workbook.build_workbook(self.state))

    def test_limits_and_utf8_capacity_before_save(self):
        limits = services.input_contract()
        self.assertEqual(limits["maxCrew"], constants.MAX_CREW)
        self.assertEqual(limits["maxEvents"], constants.MAX_EVENTS)
        self.assertLess(limits["maxMonthBytes"], constants.MAX_BODY)
        self.state["crew"][0]["remarks"] = {"1": "值班"}
        size = len(json.dumps(self.state, ensure_ascii=False, separators=(",", ":")).encode())
        with tempfile.TemporaryDirectory() as tmp, patch.object(drafts, "MAX_MONTH_BYTES", size):
            path = Path(tmp) / "db"
            drafts.save_month(path, self.state, 0, 0)
            self.state["crew"][0]["remarks"]["1"] += "甲"
            with self.assertRaisesRegex(records.ValidationError, "容量"):
                drafts.save_month(path, self.state, 0, 1)
            self.assertEqual(drafts.read_month(path)["revision"], 1)

    def test_shared_input_cases(self):
        cases = json.loads((Path(__file__).parent / "fixtures/input.json").read_text(encoding="utf-8"))
        for text, expected in cases["schedules"]:
            with self.subTest(text=text):
                if expected is None:
                    with self.assertRaises(page1.Page1Error):
                        page1.canonical_schedule(text)
                else:
                    self.assertEqual(page1.canonical_schedule(text), expected)
        for field, a, b, valid in cases["identifiers"]:
            with self.subTest(field=field, a=a, b=b):
                crew = [dict(person, **{field: value}) for person, value in zip(self.state["crew"], (a, b))]
                if valid:
                    records.normalize_state(dict(self.state, crew=crew))
                else:
                    with self.assertRaises(records.ValidationError):
                        records.normalize_state(dict(self.state, crew=crew))
