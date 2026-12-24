#!/usr/bin/env python3
"""Extract the demo roster and V/X marks from the original .xls reference file.

Source: reference/OM35-original-sample.xls (the user-supplied workbook, kept
read-only and never used at runtime).  Output: app/assets/sample.json.

Only used to rebuild the bundled demo data; the app itself never parses .xls.
Requires the third-party `xlrd` package (pip install xlrd).
"""
from __future__ import annotations

import calendar
import json
import re
import sys
from pathlib import Path

import xlrd

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "reference" / "OM35-original-sample.xls"
OUT = ROOT / "app" / "assets" / "sample.json"

YEAR, MONTH = 2026, 11
NDAYS = calendar.monthrange(YEAR, MONTH)[1]
# Sheet names retain the trailing spaces present in the source workbook.
CREW_SHEETS = [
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


def main() -> None:
    wb = xlrd.open_workbook(str(SOURCE))
    p1 = wb.sheet_by_name("PAGE 1")

    def header_text(row: int, col: int, label: str) -> str:
        value = str(p1.cell_value(row, col) or "")
        return re.sub(label + r"\s*:\s*", "", value).strip()

    ship_name = header_text(6, 1, "Name of Ship")
    imo = header_text(6, 23, "IMO Number")
    flag = header_text(6, 45, "Flag of Ship")

    crew = []
    for sheet in CREW_SHEETS:
        ws = wb.sheet_by_name(sheet)
        rank = str(ws.cell_value(4, 26) or "").strip()      # AA5
        name = str(ws.cell_value(4, 38) or "").strip()      # AM5
        wk_raw = str(ws.cell_value(4, 54) or "")            # BC5
        watchkeeper = wk_raw.strip()[-1].upper() == "Y" if wk_raw.strip() else False
        dated = [d for d in range(1, NDAYS + 1) if ws.cell_value(d + 6, 0) == d]
        if not dated or dated != list(range(dated[0], dated[-1] + 1)):
            raise ValueError(f"{sheet!r} 缺少连续的有效日期")
        marks = []
        remarks = {}
        for d in range(1, NDAYS + 1):
            row = d + 6                                    # Excel row d+7, zero-based
            chars = []
            for col in range(2, 50):                       # C..AX
                v = ws.cell_value(row, col)
                if v is None or v == "":
                    chars.append("0")
                elif str(v).strip().upper() == "V":
                    chars.append("V")
                elif str(v).strip().upper() == "X":
                    chars.append("X")
                else:
                    raise SystemExit(
                        f"unexpected value {v!r} at {sheet}!r{row + 1}c{col + 1}"
                    )
            marks.append("".join(chars))
            rem = ws.cell_value(row, 54)                   # BC
            if rem is not None and str(rem).strip():
                remarks[str(d)] = str(rem)

        crew.append(
            {
                "sheet": sheet,
                "rank": rank,
                "name": name,
                "watchkeeper": watchkeeper,
                "startDay": dated[0],
                "endDay": dated[-1],
                "marks": marks,
                "remarks": remarks,
            }
        )

    data = {
        "ship": {"name": ship_name, "imo": imo, "flag": flag},
        "year": YEAR,
        "month": MONTH,
        "crew": crew,
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"wrote {OUT} ({len(crew)} crew, {NDAYS} days)")
    for c in crew:
        print(
            f"  {c['sheet']!r:10} rank={c['rank']!r:7} name={c['name']!r:16} "
            f"wk={'Y' if c['watchkeeper'] else 'N'} marks={len(c['marks'])} "
            f"remarks={len(c['remarks'])}"
        )


if __name__ == "__main__":
    sys.exit(main())
