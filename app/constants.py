"""Shared constants for the OM35 work/rest checker."""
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

LIMITS = {
    "rest24": 10.0,      # A: minimum rest in any rolling 24 h
    "rest7d": 77.0,      # B: minimum rest in any rolling 7 days
    "work24": 14.0,      # C: maximum work in any rolling 24 h
    "work7d": 72.0,      # D: maximum work in any rolling 7 days
    "longRest": 6.0,     # E: at least one of the two main rest periods
    "mainRestTotal": 10.0,  # E: minimum rest that must fit into <=2 periods
    "workStretch": 14.0,  # E: maximum continuous work / gap between rests
}

RULES = {
    "A": {"short": "24h 休息 ≥ 10h", "title": "24小时休息不足"},
    "B": {"short": "7天 休息 ≥ 77h", "title": "7天休息不足"},
    "C": {"short": "24h 工作 ≤ 14h", "title": "24小时工作超时"},
    "D": {"short": "7天 工作 ≤ 72h", "title": "7天工作超时"},
    "E": {"short": "分段/连续工作", "title": "休息分段或连续工作不合规"},
}

# Worksheet names reserved by the template.
RESERVED_SHEETS = {"PAGE 1", "PAGE 3"}
