"""Work/rest validation rules R1/R2/R4/R5 for the OM35 checker (v2.1).

All rules use integer half-hour slots (48 per day), derived only from the
V/X marks: V = normal work, X = overtime work, 0 or blank = rest.  Every
rolling window is fully inside the entered month; window start t is a
half-hour offset from local month-start midnight.  One violation is kept
per rule per anchor day (the day of window start, except R5 whose anchor
is the gap start day).  R4 compares the longest complete rest span that
intersects a 24 h window (never a fragment clipped at a window edge).
R3 (at most two rest periods per 24 h) was removed in v2.1.  The PAGE 1
template is validated and carried in the state for export/prefill only; it
never feeds the compliance checks, which use the final V/X marks.
"""
from __future__ import annotations

import calendar
import json
import math
import re
from bisect import bisect_left, bisect_right
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app.constants import LIMITS, RULES
from app.page1 import Page1Error, normalize_page1

SLOTS_PER_DAY = 48
HOURS_PER_DAY = 24
WEEK_DAYS = 7
WEEK_SLOTS = SLOTS_PER_DAY * WEEK_DAYS
RULE_ORDER = {"R1": 0, "R2": 1, "R4": 2, "R5": 3}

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
    number: int | None = None
    if isinstance(value, int):
        number = value
    elif isinstance(value, float):
        if math.isfinite(value) and value.is_integer():
            number = int(value)
    elif isinstance(value, str):
        try:
            number = int(value.strip())
        except ValueError:
            number = None
    if number is None:
        raise ValidationError(f"{field} 必须是整数")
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


def _normalise_watchkeeper(value: Any, field: str) -> bool:
    """Coerce only unambiguous booleans (never bool("false") == True)."""
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value == 0:
            return False
        if value == 1:
            return True
    if isinstance(value, str):
        token = value.strip().casefold()
        if token in {"true", "1", "yes", "y", "on"}:
            return True
        if token in {"false", "0", "no", "n", "off", ""}:
            return False
    raise ValidationError(f"{field}必须为 true 或 false")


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
    """Canonicalise marks to 31 rows of 48 slots.

    Only trailing whitespace is tolerated: leading whitespace must not shift
    V/X slots (it remains and is rejected as an illegal mark).  Rows shorter
    than 48 slots are right-padded with 0 (rest).
    """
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
        row = row.rstrip().upper()
        if len(row) < SLOTS_PER_DAY:
            row = row.ljust(SLOTS_PER_DAY, "0")
        elif len(row) > SLOTS_PER_DAY:
            raise ValidationError(f"{label} 第 {day} 日超过 48 个半小时格")
        bad = sorted(set(row) - {"0", "V", "X"})
        if bad:
            raise ValidationError(
                f"{label} 第 {day} 日含有非法标记 {''.join(bad)!r}，只允许 V、X 或 0（休息）"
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
        if isinstance(key, bool):
            raise ValidationError(f"{label}的备注日期不正确")
        if isinstance(key, float) and (not math.isfinite(key) or not key.is_integer()):
            raise ValidationError(f"{label}的备注日期不正确")
        try:
            day = int(key)
        except (TypeError, ValueError, OverflowError):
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
    watchkeeper = _normalise_watchkeeper(
        raw.get("watchkeeper", False), f"{label}的 WatchKeeper 标记"
    )
    marks = _normalise_marks(raw.get("marks"), label, dim)
    remarks = _normalise_remarks(raw.get("remarks"), label, dim)
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": watchkeeper,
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
    try:
        page1 = normalize_page1(raw.get("page1"))
    except Page1Error as exc:
        raise ValidationError(str(exc)) from None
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
        # Excel strips surrounding spaces from sheet titles; compare on the
        # stripped, case-folded name so "AB " and "AB" collide.
        key = person["sheet"].strip().casefold()
        if key in seen:
            raise ValidationError(
                f"工作表名重复：{person['sheet']!r}（第 {seen[key]} 和第 {i + 1} 位人员）；"
                "每位人员的工作表名必须唯一"
            )
        seen[key] = str(i + 1)
        crew.append(person)
    return {
        "ship": ship,
        "year": year,
        "month": month,
        "page1": page1,
        "crew": crew,
    }


def load_sample(path: str | Path | None = None) -> dict[str, Any]:
    """Return the bundled original workbook sample in canonical form."""
    source = Path(path) if path is not None else DEFAULT_SAMPLE_PATH
    with source.open("r", encoding="utf-8") as handle:
        raw = json.load(handle)
    return normalize_state(raw)


# ---------------------------------------------------------------------------
# Span / window helpers
# ---------------------------------------------------------------------------

def halfhour_label(offset: int) -> str:
    """Format a half-hour offset from midnight as HH:MM."""
    return f"{offset // 2:02d}:{('30' if offset % 2 else '00')}"


def _work_sequence(crew: dict[str, Any], dim: int) -> list[int]:
    marks = crew["marks"]
    seq: list[int] = []
    for day in range(1, dim + 1):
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


def _hours(slots: int) -> float:
    return round(slots / 2.0, 1)


def _period_payloads(
    periods: list[tuple[int, int]], base: datetime
) -> list[dict[str, Any]]:
    """Describe complete half-open rest spans with full clock labels."""
    payload: list[dict[str, Any]] = []
    for a, b in periods:
        start = base + timedelta(minutes=30 * a)
        end = base + timedelta(minutes=30 * b)
        payload.append({
            "start": _iso(start),
            "end": _iso(end),
            "hours": _hours(b - a),
            "label": f"{start:%m-%d %H:%M}–{end:%m-%d %H:%M}",
        })
    return payload


def _periods_text(payload: list[dict[str, Any]]) -> str:
    if not payload:
        return "无休息段"
    return "、".join(
        f"{item['label']}（{item['hours']:.1f}h）" for item in payload
    )


def _overlapping_rest_spans(
    rest_starts: list[int], rest_ends: list[int], start: int, end: int
) -> list[tuple[int, int]]:
    """Return complete month rest spans that intersect the half-open window.

    Unlike the old clipped-window helper, both endpoints always remain the
    full month span endpoints, even when a span extends past the window.
    """
    lo = bisect_right(rest_ends, start)  # first span with end > start
    hi = bisect_left(rest_starts, end)   # spans with start < end
    return [(rest_starts[i], rest_ends[i]) for i in range(lo, hi)]


# ---------------------------------------------------------------------------
# Analysis for one crew member
# ---------------------------------------------------------------------------

def analyze_crew(crew: dict[str, Any], year: int, month: int) -> dict[str, Any]:
    """Run R1/R2/R4/R5 for one person and return canonical violation details."""
    dim = days_in_month(year, month)
    base = datetime(year, month, 1, 0, 0)

    def moment(offset: int) -> datetime:
        return base + timedelta(minutes=30 * offset)

    def anchor_date(day: int) -> str:
        return (base + timedelta(days=day - 1)).date().isoformat()

    work_seq = _work_sequence(crew, dim)
    total_slots = dim * SLOTS_PER_DAY
    work_slots = sum(work_seq)
    ot_slots = sum(
        1 for day in range(dim) for ch in crew["marks"][day] if ch == "X"
    )
    rest_slots = total_slots - work_slots

    rest_flags = [1 - value for value in work_seq]
    rest_spans = _spans(rest_flags, 1)
    rest_starts = [a for a, _b in rest_spans]
    rest_ends = [b for _a, b in rest_spans]
    rest_prefix = [0] * (total_slots + 1)
    for i, flag in enumerate(rest_flags):
        rest_prefix[i + 1] = rest_prefix[i] + flag

    rest24_limit = int(round(float(LIMITS["rest24"]) * 2))
    rest7d_limit = int(round(float(LIMITS["rest7d"]) * 2))
    long_rest_limit = int(round(float(LIMITS["longRest"]) * 2))
    gap_limit = int(round(float(LIMITS["gapRest"]) * 2))

    # Per-anchor-day best values.  t is visited in ascending order, and only
    # a strictly better value replaces the incumbent, so ties keep earliest t.
    best_rest24: dict[int, tuple[int, int]] = {}
    best_longest24: dict[int, tuple[int, int]] = {}
    for t in range(0, total_slots - SLOTS_PER_DAY + 1):
        day = t // SLOTS_PER_DAY + 1
        rest = rest_prefix[t + SLOTS_PER_DAY] - rest_prefix[t]
        current = best_rest24.get(day)
        if current is None or rest < current[0]:
            best_rest24[day] = (rest, t)
        overlapping = _overlapping_rest_spans(
            rest_starts, rest_ends, t, t + SLOTS_PER_DAY
        )
        longest = max((b - a for a, b in overlapping), default=0)
        current = best_longest24.get(day)
        if current is None or longest < current[0]:
            best_longest24[day] = (longest, t)

    best_rest7d: dict[int, tuple[int, int]] = {}
    for t in range(0, total_slots - WEEK_SLOTS + 1):
        day = t // SLOTS_PER_DAY + 1
        rest = rest_prefix[t + WEEK_SLOTS] - rest_prefix[t]
        current = best_rest7d.get(day)
        if current is None or rest < current[0]:
            best_rest7d[day] = (rest, t)

    violations: list[dict[str, Any]] = []

    # R1: minimum rest in a rolling 24 h window, one per anchor day.
    for day in sorted(best_rest24):
        rest, t = best_rest24[day]
        if rest >= rest24_limit:
            continue
        actual = _hours(rest)
        limit = LIMITS["rest24"]
        window = _window_dict(moment(t), moment(t + SLOTS_PER_DAY))
        violations.append({
            "rule": "R1",
            "kind": "rest24",
            "day": day,
            "date": anchor_date(day),
            "title": RULES["R1"]["title"],
            "actual": actual,
            "limit": limit,
            "window": window,
            "text": (
                f"24小时窗口 {window['label']} 内休息 {actual:.1f}h，"
                f"低于 {limit:.1f}h 下限。"
            ),
        })

    # R2: minimum rest in a rolling 168 h window, one per anchor day.
    for day in sorted(best_rest7d):
        rest, t = best_rest7d[day]
        if rest >= rest7d_limit:
            continue
        actual = _hours(rest)
        limit = LIMITS["rest7d"]
        window = _window_dict(moment(t), moment(t + WEEK_SLOTS))
        violations.append({
            "rule": "R2",
            "kind": "rest7d",
            "day": day,
            "date": anchor_date(day),
            "title": RULES["R2"]["title"],
            "actual": actual,
            "limit": limit,
            "window": window,
            "text": (
                f"7天窗口 {window['label']} 内休息 {actual:.1f}h，"
                f"低于 {limit:.1f}h 下限。"
            ),
        })

    # R4: smallest longest complete rest span intersecting a 24 h window, one
    # per anchor day.  A span extending outside the window keeps its full
    # month endpoints, so normal overnight rest is never split at a window edge.
    for day in sorted(best_longest24):
        longest, t = best_longest24[day]
        if longest >= long_rest_limit:
            continue
        overlapping = _overlapping_rest_spans(
            rest_starts, rest_ends, t, t + SLOTS_PER_DAY
        )
        payload = _period_payloads(overlapping, base)
        actual = _hours(longest)
        limit = LIMITS["longRest"]
        window = _window_dict(moment(t), moment(t + SLOTS_PER_DAY))
        violations.append({
            "rule": "R4",
            "kind": "longestRest24",
            "day": day,
            "date": anchor_date(day),
            "title": RULES["R4"]["title"],
            "actual": actual,
            "limit": limit,
            "longestRest": actual,
            "restPeriods": payload,
            "window": window,
            "text": (
                f"24小时窗口 {window['label']} 内，与其相交的完整连续休息段最长仅 "
                f"{actual:.1f}h，低于 {limit:.1f}h 下限；完整休息段："
                f"{_periods_text(payload)}（不裁剪窗口两端的休息段）。"
            ),
        })

    # R5: one violation per offending work gap between consecutive rest spans.
    all_gaps = [
        (rest_spans[i][1], rest_spans[i + 1][0])
        for i in range(len(rest_spans) - 1)
    ]
    for gap_start, gap_end in all_gaps:
        gap = gap_end - gap_start
        if gap <= gap_limit:
            continue
        day = gap_start // SLOTS_PER_DAY + 1
        actual = _hours(gap)
        limit = LIMITS["gapRest"]
        window = _window_dict(moment(gap_start), moment(gap_end))
        violations.append({
            "rule": "R5",
            "kind": "restGap",
            "day": day,
            "date": anchor_date(day),
            "title": RULES["R5"]["title"],
            "actual": actual,
            "limit": limit,
            "window": window,
            "text": (
                f"相邻休息段之间连续工作 {actual:.1f}h，"
                f"超过 {limit:.1f}h 上限；工作间隔 {window['label']}。"
            ),
        })

    violations.sort(
        key=lambda v: (v["day"], RULE_ORDER[v["rule"]], v["window"]["start"])
    )
    row_rule_sets: dict[int, set[str]] = {}
    for violation in violations:
        row_rule_sets.setdefault(violation["day"], set()).add(violation["rule"])
    row_rules = {
        str(day): sorted(rules, key=lambda code: RULE_ORDER[code])
        for day, rules in sorted(row_rule_sets.items())
    }

    max_gap = None
    if all_gaps:
        max_gap = _hours(max(b - a for a, b in all_gaps))

    return {
        "sheet": crew["sheet"],
        "rank": crew["rank"],
        "name": crew["name"],
        "watchkeeper": crew["watchkeeper"],
        "ok": not violations,
        "violations": violations,
        "rowRules": row_rules,
        "stats": {
            "minRest24": _hours(min(value for value, _t in best_rest24.values())),
            "minRest7d": _hours(min(value for value, _t in best_rest7d.values())),
            "minLongestRest24": _hours(
                min(value for value, _t in best_longest24.values())
            ),
            "maxRestGap": max_gap,
            "totals": {
                "work": _hours(work_slots),
                "overtime": _hours(ot_slots),
                "rest": _hours(rest_slots),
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
