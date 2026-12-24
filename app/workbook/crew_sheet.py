"""Populate one cloned crew worksheet, including formulas and cached values."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from typing import Any

from app.records import EVENT_TYPES, halfhour_label

from .package import (
    WorkbookError, _cell_map, _m, _require_cell, _serialize_xml, _set_blank,
    _set_inline_string, _set_number,
)


FIRST_DAY_ROW = 8          # day 1 sits in row 8
LAST_DAY_ROW = 39          # row 39 = day 32 (spare row in the form)
TOTAL_ROW = 40
MARK_FIRST_COL = 3         # C
MARK_LAST_COL = 50         # AX
REMARK_COL = 55            # BC
SLOTS_PER_DAY = 48
WATCHKEEPER_PREFIX = "WatchKeeper       "
# Excel stores only 15 significant decimal digits; longer numeric identifiers
# are kept as literal text so leading digits / trailing digits are never lost.
MAX_EXACT_NUMERIC_DIGITS = 15


def _imo_cell_value(imo: str) -> int | str:
    text = str(imo or "").strip()
    if (
        text
        and text.isascii()
        and text.isdigit()
        and not text.startswith("0")
        and len(text) <= MAX_EXACT_NUMERIC_DIGITS
    ):
        return int(text)
    return text


def _interval(start: int, end: int) -> str:
    return f"{halfhour_label(start)}-{halfhour_label(end)}"


def _event_text(event: dict) -> str:
    parts = [EVENT_TYPES[event["type"]][1], _interval(event["startSlot"], event["endSlot"]),
             event["detail"]]
    if event["restStart"]:
        parts.append(f"Comp. rest {event['restStart']} to {event['restEnd']}")
    elif event["type"] in ("callout", "emergency"):
        parts.append("Comp. rest to verify")
    for key, label in (("basis", "Ref"), ("reviewer", "Reviewer"), ("conclusion", "Review")):
        if event[key]:
            parts.append(label + " " + event[key])
    if not event["reviewer"] or not event["conclusion"]:
        parts.append("Pending review")
    return " / ".join(parts)


def _day_details(crew, day, first, stop):
    # Retain the V/X-only grid. List the precise exclusions in BC so a
    # blank outside the counted rest ranges can be interpreted on paper.
    parts = []
    if first or stop < 48:
        parts.append("On board " + _interval(first, stop))
    for event in crew["events"]:
        if event["day"] == day and first <= event["startSlot"] and event["endSlot"] <= stop:
            parts.append(_event_text(event))
    if remark := crew["remarks"].get(str(day)):
        parts.append(remark)
    text = " | ".join(parts)
    if len(text.encode("utf-16-le")) > 65534:
        raise WorkbookError(f"{crew['sheet']} 第 {day} 日事件与备注超出 Excel 单格容量，请缩短")
    return text


def _rest_formula(row: int, first: int, active: str) -> str:
    left = _column_letter(MARK_FIRST_COL + first)
    right = _column_letter(MARK_FIRST_COL + first + len(active) - 1)
    return f"COUNTBLANK({left}{row}:{right}{row})/2"


def _cache_formula(cells: dict, ref: str, value: float | None) -> None:
    """Write the current result without replacing the editable Excel formula."""
    cell = _require_cell(cells, ref)
    if cell.find(_m("f")) is None:
        raise WorkbookError(f"模板缺少 {ref} 公式")
    for old in cell.findall(_m("v")):
        cell.remove(old)
    cached = ET.SubElement(cell, _m("v"))
    if value is None:
        cell.set("t", "str")  # Excel formula returned the empty string
    else:
        cell.attrib.pop("t", None)
        cached.text = f"{value:g}"


def _rewrite_crew_sheet(
    raw: bytes,
    crew: dict[str, Any],
    state: dict[str, Any],
    dim: int,
    tab_selected: bool,
) -> bytes:
    root = ET.fromstring(raw)
    cells = _cell_map(root)
    ship = state["ship"]

    # Exactly one crew worksheet is the selected tab.  The template marks
    # MASTER as selected; for a dynamic roster the first exported crew is the
    # equivalent "home" tab instead.  This also clears the copied flag on
    # cloned MASTER sheets so extra crew do not all open as a selected group.
    selected = "true" if tab_selected else "false"
    for sheet_view in root.iter(_m("sheetView")):
        sheet_view.set("tabSelected", selected)

    # Header fields: only the value portion of each template field changes.
    _set_inline_string(_require_cell(cells, "B5"), " " + str(ship.get("name", "")))
    imo = _imo_cell_value(ship.get("imo", ""))
    if imo == "":
        _set_blank(_require_cell(cells, "Q5"))
    elif isinstance(imo, int):
        _set_number(_require_cell(cells, "Q5"), imo)
    else:
        _set_inline_string(_require_cell(cells, "Q5"), imo)
    _set_inline_string(_require_cell(cells, "AA5"), str(crew.get("rank", "")))
    _set_inline_string(_require_cell(cells, "AM5"), str(crew.get("name", "")))
    start_day, end_day = crew["startDay"], crew["endDay"]
    date_text = f"{end_day:02d}/{int(state['month']):02d}/{int(state['year'])}"
    _set_inline_string(_require_cell(cells, "BA5"), date_text)
    watch_text = WATCHKEEPER_PREFIX + ("Y" if crew.get("watchkeeper") else "N")
    _set_inline_string(_require_cell(cells, "BC5"), watch_text)

    marks = crew.get("marks") or []
    incomplete, special = set(), set()
    # AY/AZ/BA use half-hour counts. Mirror the template's blank guards
    # for inactive rows and the special rest expressions on partial days.
    daily = {col: {} for col in ("AY", "AZ", "BA")}
    weekly = {}
    mark_columns = list(range(MARK_FIRST_COL, MARK_LAST_COL + 1))

    # Rows 8..39 are day 1..32.  Every real day is overwritten from state; the
    # spare rows beyond the selected month are cleared but keep their formulas.
    for day in range(1, LAST_DAY_ROW - FIRST_DAY_ROW + 2):
        row = day + 7
        if start_day <= day <= end_day:
            _set_number(_require_cell(cells, f"A{row}"), day)
            day_marks = marks[day - 1] if day - 1 < len(marks) else ""
            day_marks = str(day_marks or "")
            first_slot = crew["startSlot"] if day == start_day else 0
            stop_slot = crew["endSlot"] if day == end_day else 48
            for offset, column in enumerate(mark_columns):
                ref = _column_letter(column) + str(row)
                cell = _require_cell(cells, ref)
                char = day_marks[offset]
                if first_slot <= offset < stop_slot and char in ("V", "X"):
                    _set_inline_string(cell, char)
                else:
                    _set_blank(cell)
            active = day_marks[first_slot:stop_slot]
            worked = active.count("V") + active.count("X")
            if worked:
                daily["AY"][row] = active.count("X") / 2
                daily["BA"][row] = worked / 2
            daily["AZ"][row] = active.count("0") / 2
            if len(active) != 48:
                incomplete.add(row)
            if row in incomplete or not active.strip("0"):
                special.add(row)
                _require_cell(cells, f"AZ{row}").find(_m("f")).text = _rest_formula(row, first_slot, active)
            remark = _day_details(crew, day, first_slot, stop_slot)
            remark_cell = _require_cell(cells, f"BC{row}")
            if remark:
                _set_inline_string(remark_cell, remark)
            else:
                _set_blank(remark_cell)
        else:
            _set_blank(_require_cell(cells, f"A{row}"))
            for column in mark_columns:
                _set_blank(_require_cell(cells, _column_letter(column) + str(row)))
            _set_blank(_require_cell(cells, f"BC{row}"))

    # BB normally starts a week on this row. At a month or service boundary
    # prefer a week ending here. For short tours the only complete week may
    # straddle this row. Never include absent dates, partial days or gaps.
    first_row, last_row = start_day + 7, end_day + 7
    week_starts = [r for r in range(first_row, last_row - 5)
                   if incomplete.isdisjoint(range(r, r + 7))]
    for row in range(first_row, last_row + 1):
        formula = _require_cell(cells, f"BB{row}").find(_m("f"))
        if formula is None:
            raise WorkbookError(f"模板缺少 BB{row} 七日公式")
        first = row if row in week_starts else next(
            (r for r in week_starts if r <= row <= r + 6), None)
        if first is None:
            formula.text = '""'
            continue
        last = first + 6
        week = range(first, last + 1)
        # The original 31-day form switches direction after day 25.
        template_first = row if row <= 32 else row - 6
        if first != template_first:
            formula.text = f'IF(COUNT(AZ{first}:AZ{last})=7,SUM(AZ{first}:AZ{last}),"")'
        elif not special.isdisjoint(week):
            formula.text = f'SUM(AZ{first}:AZ{last})'
        weekly[row] = sum(daily["AZ"][i] for i in week)

    # Populate all 131 results, including explicit blanks. Desktop Excel
    # still recalculates on open, while previewers can read the same values.
    for col, values in daily.items():
        _cache_formula(cells, f"{col}40", sum(values.values()))
    for row in range(FIRST_DAY_ROW, LAST_DAY_ROW + 1):
        for col, values in daily.items():
            _cache_formula(cells, f"{col}{row}", values.get(row))
        _cache_formula(cells, f"BB{row}", weekly.get(row))

    return _serialize_xml(root, raw)


def _column_letter(number: int) -> str:
    """1-based column number -> Excel column name (3 -> C, 50 -> AX, 55 -> BC)."""
    letters = ""
    while number:
        number, remainder = divmod(number - 1, 26)
        letters = chr(65 + remainder) + letters
    return letters
