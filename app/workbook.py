"""Build the downloadable OM 35 workbook from the application state.

The original workbook is used as a formatting template: PAGE 1 and PAGE 3 are
kept from the template, while each crew member gets a full worksheet filled
with the dates, V/X marks, remarks and formulas from the application state.

Only the ship name / IMO / flag fields of PAGE 1 are written automatically;
the rest of PAGE 1 is left for manual editing (as requested by the user).
"""
from __future__ import annotations

import copy
import io
import re
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.formatting.formatting import ConditionalFormattingList
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.styles import Font

from app.checker import normalize_state

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE_PATH = ROOT / "app" / "assets" / "template.xlsx"

TEMPLATE_CREW_SHEETS = [
    "MASTER ",
    "CO",
    "2O",
    "3O ",
    "JO",
    "BSN ",
    "AB HE",
    "AB XING ",
    "AB DING",
    "AB QI",
    "OS ZHANG",
    "DC ZHANG",
    "DC DUAN",
    "COOK",
]
TEMPLATE_CREW_COUNT = len(TEMPLATE_CREW_SHEETS)
RESERVED_SHEETS = {"PAGE 1", "PAGE 3"}

FIRST_DAY_ROW = 8          # day 1 sits in row 8
LAST_DAY_ROW = 39          # row 39 = day 32 (spare row in the form)
TOTAL_ROW = 40
MARK_FIRST_COL = 3         # C
MARK_LAST_COL = 50         # AX
REMARK_COL = 55            # BC
ROW_FOR_DAY = {d: d + 7 for d in range(0, 33)}


class WorkbookError(ValueError):
    """Raised when the workbook cannot be produced from a state."""


def _set_value(ws, coord: str, value: Any) -> None:
    ws[coord] = value


def _replace_labeled(ws, coord: str, value: str) -> None:
    """Keep the label prefix/spacing of a PAGE 1 field, replace its value."""
    raw = ws[coord].value
    text = "" if raw is None else str(raw)
    match = re.match(r"^(\s*[^:：]*[:：]\s*)", text)
    prefix = match.group(1) if match else ""
    ws[coord] = prefix + value


def _add_conditional_formatting(ws) -> None:
    """Reset the conversion-generated rules to the three original rules."""
    ws.conditional_formatting = ConditionalFormattingList()
    ws.conditional_formatting.add(
        "C8:AX39",
        CellIsRule(
            operator="equal",
            formula=['"X"'],
            font=Font(color="FF0000FF", bold=True),
        ),
    )
    ws.conditional_formatting.add(
        "BB8:BB39",
        FormulaRule(formula=["BB8<77"], font=Font(color="FFFF0000", bold=True)),
    )
    ws.conditional_formatting.add(
        "AZ8:AZ39",
        FormulaRule(formula=["AZ8<10"], font=Font(color="FFFF0000", bold=True)),
    )


def _apply_print_layout(ws) -> None:
    ws.print_area = "A1:BC53"
    ws.print_title_rows = "1:28"


def _clear_old_content(ws) -> None:
    """Remove dates, marks, remarks and formulas from the day rows."""
    for row in range(FIRST_DAY_ROW, LAST_DAY_ROW + 1):
        ws.cell(row, 1).value = None
        for col in range(MARK_FIRST_COL, MARK_LAST_COL + 1):
            ws.cell(row, col).value = None
        ws.cell(row, REMARK_COL).value = None
        for col in (51, 52, 53, 54):  # AY, AZ, BA, BB
            ws.cell(row, col).value = None
    # Total row: restore the original labels and formulas.
    ws.cell(TOTAL_ROW, 1).value = "TOTAL"
    ws.cell(TOTAL_ROW, 51).value = "=SUM(AY8:AY39)"
    ws.cell(TOTAL_ROW, 52).value = "=SUM(AZ8:AZ39)"
    ws.cell(TOTAL_ROW, 53).value = "=SUM(BA8:BA39)"
    ws.cell(TOTAL_ROW, 54).value = None


def _window_bounds(day: int, start: int, end: int) -> tuple[int, int]:
    """7-day daytime rows used by BB for a given day (inclusive)."""
    n = end - start + 1
    if n < 7:
        return ROW_FOR_DAY[start], ROW_FOR_DAY[end]
    if day + 6 <= end:
        return ROW_FOR_DAY[day], ROW_FOR_DAY[day + 6]
    # The forward window would leave the service period: use the trailing
    # 7-day window ending on the last service day (fixes the original form's
    # bug where days at the end of the month included blank rows).
    return ROW_FOR_DAY[end - 6], ROW_FOR_DAY[end]


def _fill_formulas(ws, start: int, end: int) -> None:
    for day in range(1, 33):
        row = ROW_FOR_DAY[day]
        own = f"COUNTBLANK(C{row}:AX{row})"
        ws.cell(row, 51).value = f'=IF({own}=48,"",COUNTIF(C{row}:AX{row},"X")/2)'
        ws.cell(row, 52).value = f'=IF({own}=48,"",COUNTBLANK(C{row}:AX{row})/2)'
        ws.cell(row, 53).value = f'=IF({own}=48,"",(48-COUNTBLANK(C{row}:AX{row}))/2)'
        if start <= day <= end:
            first, last = _window_bounds(day, start, end)
            ws.cell(row, 54).value = (
                f'=IF({own}=48,"",COUNTBLANK(C{first}:AX{last})/2)'
            )
        else:
            # Inactive rows are blank; this formula simply keeps the cell blank.
            ws.cell(row, 54).value = f'=IF({own}=48,"",COUNTBLANK(C{row}:AX{row})/2)'


def _fill_sheet(ws, crew: dict[str, Any], state: dict[str, Any]) -> None:
    ship = state["ship"]
    dim = state["daysInMonth"]
    start = int(crew["startDay"])
    end = int(crew["endDay"])
    marks = crew["marks"]
    remarks = crew.get("remarks") or {}

    _clear_old_content(ws)
    _fill_formulas(ws, start, end)

    # Header (row 5).
    ws["A5"] = "M.V. "
    ws["B5"] = " " + ship.get("name", "")
    ws["N5"] = "IMO No. "
    imo = str(ship.get("imo", "")).strip()
    # Keep the original numeric style for normal 7-digit IMOs, but preserve
    # leading zeros / non-numeric identifiers as text instead of dropping zeros.
    ws["Q5"] = int(imo) if imo.isdigit() and not imo.startswith("0") else imo
    ws["Z5"] = "Rank:"
    ws["AA5"] = crew["rank"]
    ws["AL5"] = "Name:"
    ws["AM5"] = crew["name"]
    ws["AY5"] = "Date (Month / Year):"
    ws["BA5"] = f"{min(end, dim):02d}/{state['month']:02d}/{state['year']}"
    ws["BC5"] = "WatchKeeper       " + ("Y" if crew.get("watchkeeper") else "N")

    for day in range(1, dim + 1):
        if not (start <= day <= end):
            continue
        row = ROW_FOR_DAY[day]
        ws.cell(row, 1).value = day
        day_marks = marks[day - 1] if day - 1 < len(marks) else ""
        for offset, ch in enumerate(day_marks[:48]):
            if ch in ("V", "X"):
                ws.cell(row, MARK_FIRST_COL + offset).value = ch
            else:
                ws.cell(row, MARK_FIRST_COL + offset).value = None
        text = str(remarks.get(str(day), "") or "").strip()
        if text:
            ws.cell(row, REMARK_COL).value = text


def _clone_crew_sheet(wb, source):
    """Clone an original crew worksheet, restoring layout lost by openpyxl."""
    ws = wb.copy_worksheet(source)
    ws.print_area = "A1:BC53"
    ws.print_title_rows = "1:28"
    try:
        ws.page_setup = copy.copy(source.page_setup)
        ws.page_margins = copy.copy(source.page_margins)
        ws.print_options = copy.copy(source.print_options)
        ws.sheet_properties.pageSetUpPr = copy.copy(source.sheet_properties.pageSetUpPr)
        ws.sheet_view = copy.copy(source.sheet_view)
    except Exception:
        # Layout extras are best-effort; the essential CF / print settings are
        # reapplied below.
        pass
    _apply_print_layout(ws)
    _add_conditional_formatting(ws)
    return ws


def build_workbook(state: Any) -> bytes:
    """Return the finished .xlsx file as bytes for a (raw or normalized) state."""
    state = normalize_state(state)
    state = dict(state)
    state["daysInMonth"] = len(state["crew"][0]["marks"]) if state["crew"] else 30
    # normalize_state keeps days; compute actual month length for safety.
    import calendar

    state["daysInMonth"] = calendar.monthrange(state["year"], state["month"])[1]

    if not TEMPLATE_PATH.exists():
        raise WorkbookError("找不到模板文件 app/assets/template.xlsx")

    wb = openpyxl.load_workbook(TEMPLATE_PATH)
    crew = state["crew"]
    n = len(crew)
    if n == 0:
        raise WorkbookError("至少需要一名船员")

    # PAGE 1: only ship name / IMO / flag (the rest is left for manual editing).
    p1 = wb["PAGE 1"]
    _replace_labeled(p1, "B7", state["ship"].get("name", ""))
    _replace_labeled(p1, "X7", state["ship"].get("imo", ""))
    _replace_labeled(p1, "AT7", state["ship"].get("flag", ""))

    source = wb["MASTER "]

    # Clone additional worksheets before any renaming/deleting (names may clash).
    reuse = list(TEMPLATE_CREW_SHEETS[: min(n, TEMPLATE_CREW_COUNT)])
    extras = []
    for _ in range(max(0, n - TEMPLATE_CREW_COUNT)):
        extras.append(_clone_crew_sheet(wb, source))

    used_names = reuse + [ws.title for ws in extras]
    # Give every used sheet a unique temporary name so the target sheet names
    # can be assigned without collisions (e.g. a new crew named "COOK").
    for idx, old in enumerate(used_names):
        wb[old].title = f"__om35_crew_{idx}"

    # Delete unused original crew sheets and any leftover copy of a template.
    for old in TEMPLATE_CREW_SHEETS[TEMPLATE_CREW_COUNT:] + reuse:
        if old in wb.sheetnames:
            del wb[old]
    # `source` was renamed to a temp sheet if it was reused; remove by temp id
    # only when it is not part of the target roster.
    keep_temps = {f"__om35_crew_{i}" for i in range(len(used_names))}
    for name in list(wb.sheetnames):
        if name not in keep_temps and name not in RESERVED_SHEETS:
            del wb[name]

    # Reorder and rename into final output order.
    output_sheets = [wb["PAGE 1"]]
    for i, crew_member in enumerate(crew):
        ws = wb[f"__om35_crew_{i}"]
        ws.title = crew_member["sheet"]
        _fill_sheet(ws, crew_member, state)
        _add_conditional_formatting(ws)
        output_sheets.append(ws)
    output_sheets.append(wb["PAGE 3"])
    wb._sheets = output_sheets

    wb.calculation.fullCalcOnLoad = True
    wb.calculation.calcMode = "auto"
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def export_filename(state: Any) -> str:
    state = normalize_state(state)
    ship = re.sub(r"[^0-9A-Za-z\u4e00-\u9fff_-]+", "_", state["ship"].get("name", "")).strip("_")
    base = f"OM35_工时检查_{state['year']}-{state['month']:02d}"
    if ship:
        base += f"_{ship[:24]}"
    return base + ".xlsx"
