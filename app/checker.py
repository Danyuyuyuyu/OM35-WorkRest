"""Continuous ship-clock rest checks. Retain the public input helpers for callers."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import OrderedDict
from datetime import datetime, timedelta
from threading import Lock
from typing import Any

from app.constants import LIMITS, MAX_CREW, RULES
from app.records import (EVENT_TYPES, SLOTS_PER_DAY, ValidationError, days_in_month,
                         halfhour_label, load_sample, normalize_crew, normalize_ship, normalize_state)

WEEK_SLOTS = SLOTS_PER_DAY * 7
RULE_ORDER = {code: i for i, code in enumerate(RULES)}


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
# A day has 48 half-hours. Only the selected month contributes to totals.
# Neighbouring records provide context for windows touching the selected range.
def _active_marks(person: dict) -> str:
    days = "".join(person["marks"][person["startDay"] - 1:person["endDay"]])
    return days[person["startSlot"]:len(days) - 48 + person["endSlot"]]


def _touches(person, dim, side):
    if side == 0:
        return person["startDay"] == 1 and person["startSlot"] == 0
    return person["endDay"] == dim and person["endSlot"] == 48


def _identity(person: dict) -> tuple[str, str]:
    if person["crewId"]:
        return ("id", person["crewId"].casefold())
    return ("name", " ".join(person["name"].casefold().split()))


def _vessel(ship: dict) -> tuple[str, str]:
    if ship["imo"]:
        return ("imo", ship["imo"].casefold())
    return ("name", " ".join(ship["name"].casefold().split()))


def _unique_people(state: dict) -> dict:
    people = {}
    for person in state["crew"]:
        key = _identity(person)
        people[key] = None if key in people else person
    return people


def neighbor_periods(year: int, month: int) -> tuple[int, int]:
    start = datetime(year, month, 1)
    prev = start - timedelta(days=1)
    following = start + timedelta(days=days_in_month(year, month))
    return prev.year * 100 + prev.month, following.year * 100 + following.month


def _neighbors(current: dict, adjacent: list[dict], same_vessel=False) -> dict:
    vessel = _vessel(current["ship"])
    if not same_vessel and not vessel[1]:
        return {}
    allowed = neighbor_periods(current["year"], current["month"])
    result = {}
    for state in adjacent:
        period = state["year"] * 100 + state["month"]
        if period in allowed and (same_vessel or _vessel(state["ship"]) == vessel):
            result[period] = (_unique_people(state), days_in_month(state["year"], state["month"]))
    return result


def _context(person: dict, dim: int, periods: tuple[int, int], neighbors: dict) -> tuple[str, str, list[str]]:
    sides = ["", ""]
    notes = []
    for i, (period, label) in enumerate(zip(periods, ("上月", "下月"))):
        if not _touches(person, dim, i):
            continue
        people, length = neighbors.get(period, ({}, 0))
        other = people.get(_identity(person))
        if not other:
            notes.append(label + "无同船同人记录或身份不唯一")
        elif not _touches(other, length, 1 - i):
            notes.append(label + "记录不连续")
        else:
            marks = _active_marks(other)
            sides[i] = marks
            if len(marks) < WEEK_SLOTS - 1:
                notes.append(label + "有效记录不足七天，仅检查完整窗口")
    return sides[0], sides[1], notes


def _event_notes(person, year, month):
    base = datetime(year, month, 1)
    first = (person["startDay"] - 1) * 48 + person["startSlot"]
    stop = (person["endDay"] - 1) * 48 + person["endSlot"]
    marks = "".join(person["marks"])
    for event in person.get("events", []):
        day = event["day"]
        kind = event["type"]
        label = f"{day} 日 {halfhour_label(event['startSlot'])} {EVENT_TYPES[kind][0]}"
        start = (day - 1) * 48 + event["startSlot"]
        end = (day - 1) * 48 + event["endSlot"]
        issues = []
        if start < first or end > stop:
            yield label + "超出记录期，未导出该事件"
            continue
        if kind in ("callout", "emergency") and set(marks[start:end]) - {"V", "X"}:
            issues.append("与工时不符")
        if event["restStart"]:
            a, b = [int((datetime.fromisoformat(event[key])-base).total_seconds() // 1800)
                    for key in ("restStart", "restEnd")]
            if a < end:
                issues.append("补休早于事件结束")
            if a < first or b > stop:
                issues.append("补休超出本月记录期，须另行核实")
            elif marks[a:b].strip("0"):
                issues.append("补休与休息记录不符")
        elif kind in ("callout", "emergency"):
            issues.append("待核对补休")
        if kind == "exception" and not event["basis"]:
            issues.append("缺少协议或批准依据")
        if kind == "clock":
            issues.append("调钟须人工复算")
        if not event["conclusion"] or not event["reviewer"]:
            issues.append("待复核")
        if issues:
            yield label + "，" + "、".join(issues)


def analyze_crew(crew: dict, year: int, month: int, *,
                 before: str = "", after: str = "", notes: tuple = ()) -> dict:
    """Return the worst result per rule and anchor date, plus each long gap."""
    dim = days_in_month(year, month)
    if "startSlot" not in crew or "endSlot" not in crew:
        crew = normalize_crew(crew, 0, dim)
    active = _active_marks(crew)
    warnings = list(notes)
    warnings.extend(_event_notes(crew, year, month))
    left = len(before)
    right = left + len(active)
    base = datetime(year, month, crew["startDay"]) + timedelta(minutes=30 * (crew["startSlot"] - left))
    seq = before + active + after
    total = len(seq)
    rest = [int(c == "0") for c in seq]
    spans = _spans(rest, 1)
    starts = [a for a, _ in spans]
    ends = [b for _, b in spans]
    prefix = [0]
    for flag in rest:
        prefix.append(prefix[-1] + flag)

    def moment(t):
        return base + timedelta(minutes=30 * t)

    def clipped(t):
        stop = t + SLOTS_PER_DAY
        return [(max(a, t), min(b, stop))
                for a, b in _overlapping_rest_spans(starts, ends, t, stop)]

    def windows(width):
        # A strictly positive overlap excludes windows wholly in another month.
        return range(max(0, left - width + 1), min(right, total - width + 1))

    best = {code: {} for code in ("R1", "R2", "R3", "R4")}

    def keep(code, t, value):
        key = (t + crew["startSlot"] - left) // SLOTS_PER_DAY
        old = best[code].get(key)
        if old is None or value < old[0]:
            best[code][key] = (value, t)

    for t in windows(SLOTS_PER_DAY):
        count = prefix[t + SLOTS_PER_DAY] - prefix[t]
        # Retain the rolling total as a conservative screen. Assess the split
        # only at resumption of work, never halfway through a nightly rest.
        keep("R1", t, count)
        if seq[t] not in "VX" or (count and t > 0 and seq[t - 1] != "0"):
            continue
        lengths = sorted((b - a for a, b in clipped(t)), reverse=True)
        keep("R4", t, lengths[0] if lengths else 0)
        # If the total itself is insufficient, R1 already explains the deficit.
        if count >= LIMITS["rest24"] * 2:
            keep("R3", t, sum(lengths[:2]))
    for t in windows(WEEK_SLOTS):
        keep("R2", t, prefix[t + WEEK_SLOTS] - prefix[t])

    violations = []

    def finding(code, kind, start, stop, actual, limit, detail, **extra):
        begin = moment(start)
        window = _window_dict(begin, moment(stop))
        # Previous-month anchors keep their real date. The UI links to the
        # first visible slot, never to the same day number in the wrong month.
        day = moment(max(left, start)).day
        violations.append(dict(rule=code, kind=kind, day=day, date=begin.date().isoformat(),
                               title=RULES[code]["title"], actual=actual, limit=limit,
                               window=window, text=f"{window['label']}，{detail}", **extra))

    for code, kind, limit_key, label in (
        ("R1", "rest24", "rest24", "24小时休息合计"),
        ("R2", "rest7d", "rest7d", "7天休息合计"),
        ("R3", "twoRest24", "rest24", "24小时内最长两段合计"),
        ("R4", "longestRest24", "longRest", "24小时内最长连续休息"),
    ):
        limit = LIMITS[limit_key]
        for slots, t in best[code].values():
            actual = _hours(slots)
            if actual >= limit:
                continue
            extra = {}
            detail = f"{label} {actual:.1f}h，低于 {limit:.1f}h。"
            if code in ("R3", "R4"):
                periods = _period_payloads(clipped(t), base)
                extra["restPeriods"] = periods
                detail += "窗口内休息段：" + _periods_text(periods)
                if code == "R4":
                    extra["longestRest"] = actual
            finding(code, kind, t, t + (WEEK_SLOTS if code == "R2" else SLOTS_PER_DAY),
                    actual, limit, detail, **extra)

    gaps = []
    for a, b in zip(ends, starts[1:]):
        if b <= left or a >= right:
            continue
        actual = _hours(b - a)
        gaps.append(actual)
        limit = LIMITS["gapRest"]
        if actual > limit:
            finding("R5", "restGap", a, b, actual, limit,
                    f"相邻休息段之间连续工作 {actual:.1f}h，超过 {limit:.1f}h。")

    violations.sort(key=lambda v: (v["date"], RULE_ORDER[v["rule"]], v["window"]["start"]))
    row_rules = {}
    for v in violations:
        row_rules.setdefault(str(v["day"]), set()).add(v["rule"])

    def minimum(code):
        return min((n / 2 for n, _ in best[code].values()), default=None)

    if not best["R2"]:
        warnings.append("资料不足以形成完整 7 天窗口")
    if not best["R1"]:
        warnings.append("资料不足以形成完整 24 小时窗口")
    return {
        **{key: crew[key] for key in ("sheet", "rank", "name", "watchkeeper")},
        "ok": not violations,
        "coverage": {"previous": bool(before), "next": bool(after), "notes": warnings},
        "violations": violations,
        "rowRules": {d: sorted(codes) for d, codes in row_rules.items()},
        "stats": {
            "minRest24": minimum("R1"), "minRest7d": minimum("R2"),
            "minLongestRest24": minimum("R4"),
            "maxRestGap": max(gaps, default=None),
            "totals": {"work": (active.count("V") + active.count("X")) / 2,
                       "overtime": active.count("X") / 2, "rest": active.count("0") / 2},
        },
    }


def check_all(state: Any, *, adjacent=()) -> dict[str, Any]:
    """Validate standalone callers, including their optional adjacent months."""
    return check_month(normalize_state(state), adjacent=[normalize_state(raw) for raw in adjacent])


class CrewCheckCache:
    """Bounded, process-local reuse for the HTTP service. Results are read-only."""
    def __init__(self):
        self._entries = OrderedDict()
        self._lock = Lock()

    def check(self, person, year, month, before, after, notes, *, vessel, force):
        key = (vessel, year, month, person["sheet"])
        # Rebuild identity matches and both neighboring periods on every request.
        # Only free text remarks are independent of the rule and event checks.
        inputs = ({k: v for k, v in person.items() if k != "remarks"}, before, after, notes)
        with self._lock:
            entry = self._entries.get(key)
            if not force and entry and entry[0] == inputs:
                self._entries.move_to_end(key)
                return entry[1]
        result = analyze_crew(person, year, month, before=before, after=after, notes=notes)
        with self._lock:
            self._entries[key] = (inputs, result)
            self._entries.move_to_end(key)
            if len(self._entries) > 2 * MAX_CREW:
                self._entries.popitem(last=False)
        return result


def check_month(normalized: dict, *, adjacent=(), same_vessel=False, cache=None,
                vessel=None, force=False) -> dict[str, Any]:
    """Check canonical records already validated at input or draft load."""
    year, month = normalized["year"], normalized["month"]
    dim = days_in_month(year, month)
    periods = neighbor_periods(year, month)
    unique = _unique_people(normalized)
    neighbors = _neighbors(normalized, adjacent, same_vessel)
    results = []
    for person in normalized["crew"]:
        matches = neighbors if unique[_identity(person)] else {}
        before, after, notes = _context(person, dim, periods, matches)
        if cache is None:
            result = analyze_crew(person, year, month, before=before, after=after, notes=notes)
        else:
            result = cache.check(person, year, month, before, after, notes, vessel=vessel, force=force)
        results.append(result)
    total = sum(len(p["violations"]) for p in results)
    return {
        "ok": all(p["ok"] for p in results), "year": year, "month": month, "daysInMonth": dim,
        "totalViolations": total,
        "crewsWithViolations": sum(bool(p["violations"]) for p in results),
        "limits": LIMITS, "crew": results,
    }
