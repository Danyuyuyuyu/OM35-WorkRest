"""Application operations shared by the HTTP handlers and offline callers."""
from __future__ import annotations

import sys
from datetime import datetime
from functools import lru_cache
from pathlib import Path

from app import checker, constants, drafts, page1, records, workbook


@lru_cache(maxsize=1)
def input_contract() -> dict:
    """Share limits and Python's Unicode comparisons with the offline client."""
    # JS has no casefold(). A sparse map keeps sheet names and IDs consistent
    # even when the browser and the packaged Python use different Unicode data.
    folding = {}
    decimals = {}
    for code in range(sys.maxunicode + 1):
        char = chr(code)
        folded = char.casefold()
        if folded != char:
            folding[char] = folded
        if char.isdecimal() and not char.isascii():
            decimals[char] = str(int(char))
    return {
        "maxMonthBytes": constants.MAX_MONTH_BYTES,
        "maxCrew": constants.MAX_CREW,
        "maxEvents": constants.MAX_EVENTS,
        "maxRemark": constants.MAX_REMARK,
        "maxIntervals": page1.MAX_INTERVALS,
        "crewFields": constants.CREW_FIELDS,
        "shipFields": constants.SHIP_FIELDS,
        "eventFields": constants.EVENT_FIELDS,
        "caseFold": folding,
        "decimalDigits": decimals,
    }


def build_bootstrap() -> dict:
    now = datetime.now()
    return {
        "sample": records.load_sample(),
        "ranks": constants.RANKS,
        "rules": constants.RULES,
        "ruleProfile": constants.RULE_PROFILE,
        "eventTypes": {k: labels[0] for k, labels in records.EVENT_TYPES.items()},
        "limits": constants.LIMITS,
        "input": input_contract(),
        "page1": page1.default_page1(),
        "version": constants.VERSION,
        "today": {"year": now.year, "month": now.month},
    }


def analyze_month(raw: dict, *, draft_path: Path | None = None, vessel=None,
                  cache=None, force=False) -> dict:
    """Stateless and demo requests omit the path and never read local drafts."""
    current = records.normalize_state(raw)
    adjacent = []
    if draft_path is not None:
        for period in checker.neighbor_periods(current["year"], current["month"]):
            if 200001 <= period <= 210012:
                record = drafts.read_month(draft_path, period, vessel)
                if record:
                    adjacent.append(record["data"])
    return checker.check_month(current, adjacent=adjacent, same_vessel=vessel is not None and draft_path is not None,
                               cache=cache, vessel=vessel, force=force)


def export_month(raw: dict) -> tuple[str, bytes]:
    current = records.normalize_state(raw)
    return workbook.month_filename(current), workbook.build_month(current, workbook.TEMPLATE_PATH)
