"""Shared constants for the OM35 work/rest checker."""
from __future__ import annotations

VERSION = "2.12.0"
MAX_BODY = 8 * 1024 * 1024
# Space for the save envelope, including selection and revision numbers.
MAX_MONTH_BYTES = MAX_BODY - 128
MAX_CREW = 80
MAX_EVENTS = 100
MAX_REMARK = 500
CREW_FIELDS = {"rank": 24, "name": 40, "sheet": 31, "crewId": 40}
SHIP_FIELDS = {"name": 60, "imo": 24, "flag": 40}
EVENT_FIELDS = {"detail": 200, "basis": 150, "reviewer": 40, "conclusion": 150}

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

# Liberia MLC-003 §§3.3.1–3.3.3, ordinary minimum rest (no exceptions).
LIMITS = {
    "rest24": 10.0,          # R1: minimum rest in any rolling 24 h
    "rest7d": 77.0,          # R2: minimum rest in any rolling 7 days
    "longRest": 6.0,         # R4: at least one in-window rest span >= 6 h per 24 h
    "gapRest": 14.0,         # R5: max work gap between consecutive rest spans
}

RULE_PROFILE = {
    "version": "LR-2025.04/2.5",
    "basis": "利比里亚 MLC-003（04/25）§§3.3.1–3.3.5",
    "scope": "全员按常规最低休息要求初筛，不自动适用例外。",
}

RULES = {
    "R1": {"short": f"24h 休息 ≥{LIMITS['rest24']:g}h", "title": "24小时休息不足",
           "description": f"逐半小时检查连续 24 小时，休息合计至少 {LIMITS['rest24']:g} 小时。"},
    "R2": {"short": f"7天 休息 ≥{LIMITS['rest7d']:g}h", "title": "7天休息不足",
           "description": f"每个完整的 168 小时窗口内，休息合计至少 {LIMITS['rest7d']:g} 小时。"},
    "R3": {"short": f"两段休息合计 ≥{LIMITS['rest24']:g}h", "title": "24小时内最长两段休息合计不足",
           "description": f"复工后 24 小时内，最长两段休息合计至少 {LIMITS['rest24']:g} 小时。允许额外休息。若总量已不足，由 R1 提示。"},
    "R4": {"short": f"一段连续休息 ≥{LIMITS['longRest']:g}h",
           "title": f"24小时内没有连续 {LIMITS['longRest']:g} 小时休息",
           "description": f"复工后 24 小时内，至少一段连续休息达到 {LIMITS['longRest']:g} 小时。只计算落在窗口内的部分。"},
    "R5": {"short": f"相邻休息段间隔 ≤{LIMITS['gapRest']:g}h",
           "title": f"相邻休息段间隔超过 {LIMITS['gapRest']:g} 小时",
           "description": f"相邻两段休息之间的间隔不得超过 {LIMITS['gapRest']:g} 小时。"},
}

# Worksheet names reserved by the template.
RESERVED_SHEETS = {"PAGE 1", "PAGE 3"}
