"""Shared constants for the OM35 work/rest checker (v2.1, R1/R2/R4/R5)."""
from __future__ import annotations

MONTH_NAMES = [
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
    "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
]
MONTH_NAMES_CN = [
    "1月", "2月", "3月", "4月", "5月", "6月",
    "7月", "8月", "9月", "10月", "11月", "12月",
]
WEEKDAYS_CN = ["一", "二", "三", "四", "五", "六", "日"]

# Positions exactly as listed on PAGE 1 of OM 35.  ``sheet`` is the default
# short name used for the person's worksheet.
RANKS = [
    {"label": "MASTER", "sheet": "MASTER"},
    {"label": "C/O", "sheet": "CO"},
    {"label": "2/O", "sheet": "2O"},
    {"label": "3/O", "sheet": "3O"},
    {"label": "C/E", "sheet": "CE"},
    {"label": "2/E", "sheet": "2E"},
    {"label": "3/E", "sheet": "3E"},
    {"label": "EE", "sheet": "EE"},
    {"label": "J/O", "sheet": "JO"},
    {"label": "OS", "sheet": "OS"},
    {"label": "D/C", "sheet": "DC"},
    {"label": "BSN", "sheet": "BSN"},
    {"label": "BOSUN", "sheet": "BSN"},
    {"label": "AB", "sheet": "AB"},
    {"label": "AB1", "sheet": "AB1"},
    {"label": "AB2", "sheet": "AB2"},
    {"label": "AB3", "sheet": "AB3"},
    {"label": "FITTER", "sheet": "FITTER"},
    {"label": "OLR", "sheet": "OLR"},
    {"label": "E/C1", "sheet": "EC1"},
    {"label": "E/C2", "sheet": "EC2"},
    {"label": "C/COOK", "sheet": "COOK"},
]

# Map free-text rank entries to a default worksheet base name.
RANK_SHEET_BASE = {r["label"]: r["sheet"] for r in RANKS}
for _alias, _base in {
    "BOSUN": "BSN", "AB": "AB", "C/COOK": "COOK", "D/C": "DC",
    "MASTER": "MASTER",
}.items():
    RANK_SHEET_BASE.setdefault(_alias, _base)

# v2.1 approved rule constants: all rest is checked in rolling windows that
# stay inside the entered month.  There are no independent work-hour limits.
# R3 ("at most two rest periods per 24 h") was removed by user decision.
LIMITS = {
    "rest24": 10.0,          # R1: minimum rest in any rolling 24 h
    "rest7d": 77.0,          # R2: minimum rest in any rolling 7 days
    "longRest": 6.0,         # R4: at least one complete rest span >= 6 h per 24 h
    "gapRest": 14.0,         # R5: max work gap between consecutive rest spans
}

RULES = {
    "R1": {"short": "24h 休息 ≥10h", "title": "24小时休息不足"},
    "R2": {"short": "7天 休息 ≥77h", "title": "7天休息不足"},
    "R4": {"short": "一段连续休息 ≥6h", "title": "24小时内没有连续 6 小时休息"},
    "R5": {"short": "相邻休息段工作间隔 ≤14h", "title": "相邻休息段间隔超过 14 小时"},
}

# Worksheet names reserved by the template.
RESERVED_SHEETS = {"PAGE 1", "PAGE 3"}
