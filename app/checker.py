"""Work/rest validation rules A-E for the OM35 checker.

All rules use half-hour slots (48 per day), derived only from the V/X marks:
    V = normal work, X = overtime work, blank = rest.
"""
from __future__ import annotations

import calendar
import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from app.constants import LIMITS, RULES

SLOTS_PER_DAY = 48
HOURS_PER_DAY = 24
WEEK_DAYS = 7
WEEK_SLOTS = SLOTS_PER_DAY * WEEK_DAYS

SHEET_INVALID = re.compile(r"[\[\]:*?/\\]")
CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SAMPLE_PATH = ROOT / "app" / "assets" / "sample.json"


class ValidationError(ValueError):
    """Raised when submitted state cannot be accepted."""


def days_in_month(year: int, month: int) -> int:
    return calendar.monthrange(year, month)[1]


def _as_int(value: Any, field: str, low: int, high: int) -> int:
    if isinstance(value, bool):
        raise ValidationError(f"{field} 必须是整数")
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ValidationError(f"{field} 必须是整数") from None
    if number < low or number > high:
        raise ValidationError(f"{field} 必须在 {low}–{high} 之间")
    return number


def _clean_text(value: Any, field: str, max_len: int, allow_empty: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        value = str(value)
    value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if CONTROL_CHARS.search(value):
        raise ValidationError(f"{field} 含有不可见控制字符")
    if len(value) > max_len:
        raise ValidationError(f"{field} 不能超过 {max_len} 个字符")
    if not allow_empty and not value:
        raise ValidationError(f"{field} 不能为空")
    return value


# ---------------------------------------------------------------------------
# State validation / normalisation
# ---------------------------------------------------------------------------

def normalize_ship(raw: Any) -> dict[str, str]:
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValidationError("船舶信息格式不正确")
    return {
        "name": _clean_text(raw.get("name", ""), "船名", 60, allow_empty=True),
        "imo": _clean_text(raw.get("imo", ""), "IMO 编号", 24, allow_empty=True),
        "flag": _clean_text(raw.get("flag", ""), "船旗", 40, allow_empty=True),
    }


def _normalise_sheet(raw: Any, label: str) -> str:
    name = _clean_text(raw, f"{label}的工作表名", 31)
    if SHEET_INVALID.search(name):
        raise ValidationError(f"{label}的工作表名不能包含 : \\ / ? * [ ] 等字符")
    if name.startswith("'") or name.endswith("'"):
        raise ValidationError(f"{label}的工作表名不能以单引号开头或结尾")
    if name.casefold() in {"page 1", "page 3"}:
        raise ValidationError(f"{label}的工作表名不能使用保留名称 PAGE 1 / PAGE 3")
    if name.startswith("__"):
        raise ValidationError(f"{label}的工作表名不能以 __ 开头")
    return name


def _normalise_marks(raw: Any, label: str, dim: int) -> list[str]:
    if raw is None:
        raw = []
    if not isinstance(raw, list):
        raise ValidationError(f"{label}的 V/X 数据格式不正确")
    rows: list[str] = ["0" * SLOTS_PER_DAY] * 31
    for day in range(1, dim + 1):
        if day > len(raw):
            break
        row = raw[day - 1]
        if row is None:
            continue
        if isinstance(row, (list, tuple)):
            row = "".join(str(ch) for ch in row)
        if not isinstance(row, str):
            raise ValidationError(f"{label} 第 {day} 日的 V/X 数据格式不正确")
        row = row.strip().upper()
        if len(row) < SLOTS_PER_DAY:
            row = row.ljust(SLOTS_PER_DAY, "0")
        elif len(row) > SLOTS_PER_DAY:
            raise ValidationError(f"{label} 第 {day} 日超过 48 个半小时格")
        bad = sorted(set(row) - {"0", "V", "X"})
        if bad:
            raise ValidationError(
                f"{label} 第 {day} 日含有非法标记 {''.join(bad)!r}，只允许 V、X 或空白"
            )
        rows[day - 1] = row
    return rows


def _normalise_remarks(raw: Any, label: str, dim: int) -> dict[str, str]:
    if raw is None:
        raw = {}
    if not isinstance(raw, dict):
        raise ValidationError(f"{label}的备注数据格式不正确")
    result: dict[str, str] = {}
    for key, value in raw.items():
        try:
            day = int(key)
        except (TypeError, ValueError):
            raise ValidationError(f"{label}的备注日期不正确") from None
        if day < 1 or day > dim:
            continue
        if value is None:
            continue
        text = _clean_text(value, f"{label} 第 {day} 日备注", 500, allow_empty=True)
        if text:
            result[str(day)] = text
    return dict(sorted(result.items(), key=lambda item: int(item[0])))


def normalize_crew(raw: Any, index: int, dim: int) -> dict[str, Any]:
    label = f"第 {index + 1} 位人员"
    if not isinstance(raw, dict):
        raise ValidationError(f"{label}的数据格式不正确")
    sheet = _normalise_sheet(raw.get("sheet", ""), label)
    label = f"第 {index + 1} 位人员（{sheet}）"
    rank = _clean_text(raw.get("rank", ""), f"{label}的职位", 24)
    name = _clean_text(raw.get("name", ""), f"{label}的姓名", 40)
    start_day = _as_int(raw.get("startDay", 1), f"{label}的上船日", 1, dim)
    end_day = _as_int(raw.get("endDay", dim), f"{label}的下船日", 1, dim)
    if start_day > end_day:
        raise ValidationError(f"{label}的上船日不能晚于下船日")
    watchkeeper = bool(raw.get("watchkeeper", False))
    marks = _normalise_marks(raw.get("marks"), label, dim)
    remarks = _normalise_remarks(raw.get("remarks"), label, dim)
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": watchkeeper,
        "startDay": start_day,
        "endDay": end_day,
        "marks": marks,
        "remarks": remarks,
    }


def normalize_state(raw: Any) -> dict[str, Any]:
    """Validate and canonicalise a submitted state object.

    Raises ValidationError with a user-facing Chinese message on bad input.
    """
    if not isinstance(raw, dict):
        raise ValidationError("提交的数据格式不正确")
    year = _as_int(raw.get("year", 0), "年份", 2000, 2100)
    month = _as_int(raw.get("month", 0), "月份", 1, 12)
    dim = days_in_month(year, month)
    ship = normalize_ship(raw.get("ship"))
    crew_raw = raw.get("crew")
    if not isinstance(crew_raw, list):
        raise ValidationError("人员列表格式不正确")
    if not crew_raw:
        raise ValidationError("至少需要 1 名人员")
    if len(crew_raw) > 80:
        raise ValidationError("人员数量不能超过 80 人")
    crew: list[dict[str, Any]] = []
    seen: dict[str, str] = {}
    for i, item in enumerate(crew_raw):
        person = normalize_crew(item, i, dim)
        # openpyxl/Excel strip surrounding spaces from sheet titles; use the
        # stripped, case-folded name for uniqueness so "AB " and "AB" collide.
        key = person["sheet"].strip().casefold()
        if key in seen:
            raise ValidationError(
                f"工作表名重复：{person['sheet']!r}（第 {seen[key]} 和第 {i + 1} 位人员）；"
                "每位人员的工作表名必须唯一"
            )
        seen[key] = str(i + 1)
        crew.append(person)
    return {"ship": ship, "year": year, "month": month, "crew": crew}


def load_sample(path: str | Path | None = None) -> dict[str, Any]:
    """Return the bundled original workbook sample in canonical form."""
    source = Path(path) if path is not None else DEFAULT_SAMPLE_PATH
    with source.open("r", encoding="utf-8") as handle:
        raw = json.load(handle)
    return normalize_state(raw)


# ---------------------------------------------------------------------------
# Span helpers
# ---------------------------------------------------------------------------

def halfhour_label(offset: int) -> str:
    """Format a half-hour offset from midnight as HH:MM."""
    return f"{offset // 2:02d}:{('30' if offset % 2 else '00')}"


def _work_sequence(crew: dict[str, Any]) -> list[int]:
    marks = crew["marks"]
    seq: list[int] = []
    for day in range(crew["startDay"], crew["endDay"] + 1):
        row = marks[day - 1]
        seq.extend(1 if ch in "VX" else 0 for ch in row)
    return seq


def _spans(seq: list[int], want: int) -> list[tuple[int, int]]:
    """Return half-open (start, end) half-hour spans where seq == want."""
    spans: list[tuple[int, int]] = []
    start: int | None = None
    for i, value in enumerate(seq):
        if value == want:
            if start is None:
                start = i
        elif start is not None:
            spans.append((start, i))
            start = None
    if start is not None:
        spans.append((start, len(seq)))
    return spans


def _window_label(start: datetime, end: datetime) -> str:
    return f"{start:%m-%d %H:%M} → {end:%m-%d %H:%M}"


def _iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M")


def _window_dict(start: datetime, end: datetime) -> dict[str, str]:
    return {
        "start": _iso(start),
        "end": _iso(end),
        "label": _window_label(start, end),
    }


# ---------------------------------------------------------------------------
# Analysis for one crew member
# ---------------------------------------------------------------------------

def analyze_crew(crew: dict[str, Any], year: int, month: int) -> dict[str, Any]:
    """Run rules A-E for one person and return canonical violation details."""
    start_day = crew["startDay"]
    end_day = crew["endDay"]
    base = datetime(year, month, start_day, 0, 0)

    def moment(offset: int) -> datetime:
        return base + timedelta(minutes=30 * offset)

    seq = _work_sequence(crew)
    total_slots = len(seq)
    ot_slots = sum(
        1
        for day in range(start_day, end_day + 1)
        for ch in crew["marks"][day - 1]
        if ch == "X"
    )
    work_slots = sum(seq)
    rest_slots = total_slots - work_slots

    violations: list[dict[str, Any]] = []
    row_rules: dict[str, set[str]] = {}

    def remember(rule: str, day: date) -> None:
        row_rules.setdefault(str(day.day), set()).add(rule)

    # ---- A (rest >= 10h / 24h) and C (work <= 14h / 24h) -----------------
    # The two are complements on the same windows; we keep the worst window
    # per anchor date (maximum work = minimum rest).
    worst24: dict[date, tuple[int, int]] = {}
    if total_slots >= SLOTS_PER_DAY:
        for t in range(0, total_slots - SLOTS_PER_DAY + 1):
            work = sum(seq[t : t + SLOTS_PER_DAY])
            anchor = moment(t).date()
            previous = worst24.get(anchor)
            if previous is None or work > previous[0]:
                worst24[anchor] = (work, t)
    max_work24 = 0
    min_rest24 = 24.0
    for anchor in sorted(worst24):
        work, t = worst24[anchor]
        rest = SLOTS_PER_DAY - work
        max_work24 = max(max_work24, work)
        min_rest24 = min(min_rest24, rest / 2)
        window = _window_dict(moment(t), moment(t + SLOTS_PER_DAY))
        if rest < int(LIMITS["rest24"] * 2):
            remember("A", anchor)
            violations.append(
                {
                    "rule": "A",
                    "kind": "rest24",
                    "day": anchor.day,
                    "date": anchor.isoformat(),
                    "title": RULES["A"]["title"],
                    "actual": rest / 2,
                    "limit": LIMITS["rest24"],
                    "window": window,
                    "text": (
                        f"24小时窗口 {window['label']} 内休息 {rest / 2:.1f}h，"
                        f"低于 {LIMITS['rest24']:.0f}h 下限"
                    ),
                }
            )
        if work > int(LIMITS["work24"] * 2):
            remember("C", anchor)
            violations.append(
                {
                    "rule": "C",
                    "kind": "work24",
                    "day": anchor.day,
                    "date": anchor.isoformat(),
                    "title": RULES["C"]["title"],
                    "actual": work / 2,
                    "limit": LIMITS["work24"],
                    "window": window,
                    "text": (
                        f"24小时窗口 {window['label']} 内工作 {work / 2:.1f}h，"
                        f"超过 {LIMITS['work24']:.0f}h 上限"
                    ),
                }
            )

    # ---- B (rest >= 77h / 7d) and D (work <= 72h / 7d) ------------------
    worst7: dict[date, tuple[int, int]] = {}
    if total_slots >= WEEK_SLOTS:
        for t in range(0, total_slots - WEEK_SLOTS + 1):
            work = sum(seq[t : t + WEEK_SLOTS])
            anchor = moment(t).date()
            previous = worst7.get(anchor)
            if previous is None or work > previous[0]:
                worst7[anchor] = (work, t)
    max_work7d: float | None = None
    min_rest7d: float | None = None
    for anchor in sorted(worst7):
        work, t = worst7[anchor]
        rest = WEEK_SLOTS - work
        if max_work7d is None or work / 2 > max_work7d:
            max_work7d = work / 2
        if min_rest7d is None or rest / 2 < min_rest7d:
            min_rest7d = rest / 2
        window = _window_dict(moment(t), moment(t + WEEK_SLOTS))
        if rest < int(LIMITS["rest7d"] * 2):
            remember("B", anchor)
            violations.append(
                {
                    "rule": "B",
                    "kind": "rest7d",
                    "day": anchor.day,
                    "date": anchor.isoformat(),
                    "title": RULES["B"]["title"],
                    "actual": rest / 2,
                    "limit": LIMITS["rest7d"],
                    "window": window,
                    "text": (
                        f"7天窗口 {window['label']} 内休息 {rest / 2:.1f}h，"
                        f"低于 {LIMITS['rest7d']:.0f}h 下限"
                    ),
                }
            )
        if work > int(LIMITS["work7d"] * 2):
            remember("D", anchor)
            violations.append(
                {
                    "rule": "D",
                    "kind": "work7d",
                    "day": anchor.day,
                    "date": anchor.isoformat(),
                    "title": RULES["D"]["title"],
                    "actual": work / 2,
                    "limit": LIMITS["work7d"],
                    "window": window,
                    "text": (
                        f"7天窗口 {window['label']} 内工作 {work / 2:.1f}h，"
                        f"超过 {LIMITS['work7d']:.0f}h 上限"
                    ),
                }
            )
        if max_work7d is None:
            max_work7d = work / 2

    # ---- E: continuous work stretch <= 14h (gap between rest periods) ----
    work_spans = _spans(seq, 1)
    rest_spans = _spans(seq, 0)
    max_work_stretch = 0.0
    worst_stretch: dict[date, tuple[int, int]] = {}
    for a, b in work_spans:
        length = b - a
        max_work_stretch = max(max_work_stretch, length / 2)
        if length > int(LIMITS["workStretch"] * 2):
            anchor = moment(a).date()
            previous = worst_stretch.get(anchor)
            if previous is None or length > previous[0]:
                worst_stretch[anchor] = (length, a)
    for anchor in sorted(worst_stretch):
        length, a = worst_stretch[anchor]
        window = _window_dict(moment(a), moment(a + length))
        remember("E", anchor)
        violations.append(
            {
                "rule": "E",
                "kind": "stretch",
                "day": anchor.day,
                "date": anchor.isoformat(),
                "title": "E 连续工作超时",
                "actual": length / 2,
                "limit": LIMITS["workStretch"],
                "window": window,
                "text": (
                    f"连续工作 {length / 2:.1f}h（要求 ≤{LIMITS['workStretch']:.0f}h），"
                    f"时段 {window['label']}"
                ),
            }
        )

    # ---- E: at least 10h rest, split into no more than two main periods ----
    # For every rolling 24h window, consider every continuous rest period that
    # overlaps the window, using its full length.  The two longest must add up
    # to >= 10h and the longest must be >= 6h.  This treats the regulation's
    # "hours of rest may be divided into no more than two periods" as a rule
    # about the two main rest periods; shorter extra breaks do not invalidate
    # an otherwise compliant window.
    worst_split: dict[date, dict[str, Any]] = {}
    if rest_spans:
        for t in range(0, total_slots - SLOTS_PER_DAY + 1):
            lengths = sorted(
                (b - a for a, b in rest_spans if a < t + SLOTS_PER_DAY and b > t),
                reverse=True,
            )
            top1 = lengths[0] if lengths else 0
            top2 = lengths[1] if len(lengths) > 1 else 0
            if top1 < int(LIMITS["longRest"] * 2) or (top1 + top2) < int(
                LIMITS["mainRestTotal"] * 2
            ):
                anchor = moment(t).date()
                score = (top1 + top2, top1)
                current = worst_split.get(anchor)
                if (
                    current is None
                    or score < current["score"]
                    or (score == current["score"] and t < current["t"])
                ):
                    worst_split[anchor] = {
                        "score": score,
                        "t": t,
                        "top1": top1,
                        "top2": top2,
                    }
    for anchor in sorted(worst_split):
        info = worst_split[anchor]
        t = info["t"]
        top1 = info["top1"] / 2
        top2 = info["top2"] / 2
        total = top1 + top2
        window = _window_dict(moment(t), moment(t + SLOTS_PER_DAY))
        remember("E", anchor)
        if info["top1"] < int(LIMITS["longRest"] * 2):
            detail = (
                f"最长一段连续休息仅 {top1:.1f}h（要求至少有一段 ≥{LIMITS['longRest']:.0f}h）；"
                f"最长两段合计 {total:.1f}h"
            )
        else:
            detail = (
                f"最长两段连续休息为 {top1:.1f}h + {top2:.1f}h = {total:.1f}h，"
                f"不足 {LIMITS['mainRestTotal']:.0f}h"
            )
        violations.append(
            {
                "rule": "E",
                "kind": "split",
                "day": anchor.day,
                "date": anchor.isoformat(),
                "title": "E 休息分段不合规",
                "actual": round(total, 1),
                "limit": LIMITS["mainRestTotal"],
                "top1": round(top1, 1),
                "top2": round(top2, 1),
                "window": window,
                "text": (
                    f"24小时窗口 {window['label']} 内，{detail}；"
                    "要求至少 10h 休息可由不超过两段组成，且其中一段 ≥6h"
                ),
            }
        )

    # Stable, intuitive ordering: anchor day, then rule, then kind.
    rule_order = {"A": 0, "B": 1, "C": 2, "D": 3, "E": 4}
    kind_order = {
        "rest24": 0, "rest7d": 1, "work24": 2, "work7d": 3, "split": 4, "stretch": 5,
    }
    violations.sort(
        key=lambda v: (v["day"], rule_order[v["rule"]], kind_order.get(v["kind"], 9))
    )

    return {
        "sheet": crew["sheet"],
        "rank": crew["rank"],
        "name": crew["name"],
        "watchkeeper": crew["watchkeeper"],
        "startDay": crew["startDay"],
        "endDay": crew["endDay"],
        "ok": not violations,
        "violations": violations,
        "rowRules": {day: sorted(rules, key=lambda r: rule_order[r]) for day, rules in row_rules.items()},
        "stats": {
            "minRest24": round(min_rest24, 1) if worst24 else None,
            "maxWork24": round(max_work24 / 2, 1) if worst24 else None,
            "minRest7d": round(min_rest7d, 1) if min_rest7d is not None else None,
            "maxWork7d": round(max_work7d, 1) if max_work7d is not None else None,
            "maxWorkStretch": round(max_work_stretch, 1),
            "totals": {
                "work": work_slots / 2,
                "overtime": ot_slots / 2,
                "rest": rest_slots / 2,
            },
        },
    }


def _crew_lookup(raw_crew: Any, index: int) -> dict[str, Any]:
    """Best-effort description of a crew item for error messages."""
    if isinstance(raw_crew, dict):
        name = raw_crew.get("name") or ""
        sheet = raw_crew.get("sheet") or ""
        return {"sheet": str(sheet).strip(), "name": str(name).strip()}
    return {"sheet": "", "name": ""}


def check_all(state: Any) -> dict[str, Any]:
    """Validate state and run the checks for every crew member."""
    normalized = normalize_state(state)
    year, month = normalized["year"], normalized["month"]
    dim = days_in_month(year, month)
    results: list[dict[str, Any]] = []
    total = 0
    crews_with_violations = 0
    for person in normalized["crew"]:
        result = analyze_crew(person, year, month)
        results.append(result)
        count = len(result["violations"])
        total += count
        if count:
            crews_with_violations += 1
    return {
        "ok": total == 0,
        "year": year,
        "month": month,
        "daysInMonth": dim,
        "totalViolations": total,
        "crewsWithViolations": crews_with_violations,
        "limits": LIMITS,
        "crew": results,
    }
