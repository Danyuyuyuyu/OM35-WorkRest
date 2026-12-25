#!/usr/bin/env python3
"""Read the November reference into a private local JSON file using xlrd."""
from __future__ import annotations

import calendar
import json
import re
import sys
from pathlib import Path

import xlrd

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "reference" / "OM35-original-sample.xls"
OUT = ROOT / "private-backups" / "reference-2026-11.json"

YEAR, MONTH = 2026, 11
NDAYS = calendar.monthrange(YEAR, MONTH)[1]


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
    for ws in wb.sheets():
        sheet = ws.name
        if sheet.strip().upper() in {"PAGE 1", "PAGE 3"}:
            continue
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
    OUT.parent.mkdir(exist_ok=True, mode=0o700)
    with OUT.open("x", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False, indent=2)
    print(f"wrote {OUT} ({len(crew)} crew, {NDAYS} days)")


if __name__ == "__main__":
    sys.exit(main())
