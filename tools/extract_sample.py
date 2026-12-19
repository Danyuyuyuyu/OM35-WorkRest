#!/usr/bin/env python3
"""Extract the demo roster and V/X marks from the converted source workbook.

Source: app/assets/template.xlsx (converted from the original .xls with the
original 14 crew sheets still present).  Output: app/assets/sample.json.

Only used to build the bundled demo; the app itself never parses this file.
"""
from __future__ import annotations

import calendar
import json
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "app" / "assets" / "template.xlsx"
OUT = ROOT / "app" / "assets" / "sample.json"

YEAR, MONTH = 2026, 11
NDAYS = calendar.monthrange(YEAR, MONTH)[1]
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
    wb = openpyxl.load_workbook(TEMPLATE, data_only=False)
    wbv = openpyxl.load_workbook(TEMPLATE, data_only=True)

    p1 = wb["PAGE 1"]
    ship_name = re.sub(r"^Name of Ship\s*:\s*", "", str(p1["B7"].value or "")).strip()
    imo = re.sub(r"^IMO Number\s*:\s*", "", str(p1["X7"].value or "")).strip()
    flag = re.sub(r"^Flag of Ship\s*:\s*", "", str(p1["AT7"].value or "")).strip()

    crew = []
    for sheet in CREW_SHEETS:
        ws = wb[sheet]
        wsv = wbv[sheet]
        rank = str(ws["AA5"].value or "").strip()
        name = str(ws["AM5"].value or "").strip()
        wk_raw = str(ws["BC5"].value or "")
        watchkeeper = wk_raw.strip()[-1].upper() == "Y" if wk_raw.strip() else False
        date_raw = str(ws["BA5"].value or "").strip()
        date_day = int(date_raw.split("/")[0]) if date_raw else NDAYS

        dates = {}
        for row in range(8, 40):
            v = ws.cell(row, 1).value
            if isinstance(v, (int, float)) and float(v).is_integer():
                dates[int(v)] = row
        days = sorted(dates)
        start_day = days[0]
        end_day = min(days[-1], NDAYS)
        service_days = [d for d in days if 1 <= d <= NDAYS]

        marks = []
        remarks = {}
        for d in range(1, NDAYS + 1):
            row = d + 7
            if d in service_days:
                chars = []
                for col in range(3, 51):
                    v = ws.cell(row, col).value
                    if v is None or v == "":
                        chars.append("0")
                    elif str(v).strip().upper() == "V":
                        chars.append("V")
                    elif str(v).strip().upper() == "X":
                        chars.append("X")
                    else:
                        raise SystemExit(f"unexpected value {v!r} at {sheet}!{ws.cell(row, col).coordinate}")
                marks.append("".join(chars))
                rem = ws.cell(row, 55).value
                if rem is not None and str(rem).strip():
                    remarks[str(d)] = str(rem)
            else:
                marks.append("0" * 48)

        crew.append(
            {
                "sheet": sheet,
                "rank": rank,
                "name": name,
                "watchkeeper": watchkeeper,
                "startDay": start_day,
                "endDay": end_day,
                "marks": marks,
                "remarks": remarks,
                "_sourceDays": days,
                "_dateCell": date_raw,
                "_dateDay": date_day,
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
            f"wk={'Y' if c['watchkeeper'] else 'N'} days={c['startDay']}-{c['endDay']} "
            f"sourceDays={c['_sourceDays']} dateCell={c['_dateCell']!r}"
        )


if __name__ == "__main__":
    sys.exit(main())
