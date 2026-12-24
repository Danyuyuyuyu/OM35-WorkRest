"""Validation and canonical monthly input for drafts, checks and export."""
from __future__ import annotations

import calendar
import json
import math
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from app.constants import CREW_FIELDS, EVENT_FIELDS, MAX_CREW, MAX_EVENTS, MAX_REMARK, SHIP_FIELDS
from app.page1 import Page1Error, normalize_page1

SLOTS_PER_DAY = 48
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
    updated = _clean_text(raw.get("updated", ""), "排班表更新日期", 10, allow_empty=True)
    if updated:
        try:
            updated = datetime.strptime(updated, "%Y-%m-%d").date().isoformat()
        except ValueError:
            raise ValidationError("排班表更新日期必须是有效的 YYYY-MM-DD 日期") from None
    return {
        "updated": updated,
        "name": _clean_text(raw.get("name", ""), "船名", SHIP_FIELDS["name"], allow_empty=True),
        "imo": _clean_text(raw.get("imo", ""), "IMO 编号", SHIP_FIELDS["imo"], allow_empty=True),
        "flag": _clean_text(raw.get("flag", ""), "船旗", SHIP_FIELDS["flag"], allow_empty=True),
    }


def _normalise_sheet(raw: Any, label: str) -> str:
    name = _clean_text(raw, f"{label}的工作表名", CREW_FIELDS["sheet"])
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
        text = _clean_text(value, f"{label} 第 {day} 日备注", MAX_REMARK, allow_empty=True)
        if text:
            result[str(day)] = text
    return dict(sorted(result.items(), key=lambda item: int(item[0])))


EVENT_TYPES = {
    "callout": ("召回", "Call-out"), "emergency": ("应急", "Emergency"),
    "drill": ("演习", "Drill"), "exception": ("协议例外", "Exception"),
    "clock": ("调钟", "Clock change"),
}


def _event_time(value: Any, label: str) -> str:
    text = _clean_text(value, label, 16, allow_empty=True)
    if not text:
        return ""
    try:
        moment = datetime.strptime(text, "%Y-%m-%dT%H:%M")
    except ValueError:
        raise ValidationError(f"{label}应为有效的船时日期和时间") from None
    if moment.minute not in (0, 30):
        raise ValidationError(f"{label}必须对齐半小时")
    return moment.isoformat(timespec="minutes")


def _events(raw: Any, label: str, dim: int) -> list[dict]:
    if not isinstance(raw, list) or len(raw) > MAX_EVENTS:
        raise ValidationError(f"{label}的事件应为列表，每月最多 {MAX_EVENTS} 条")
    result = []
    for i, item in enumerate(raw):
        title = f"{label}第 {i+1} 条事件"
        if not isinstance(item, dict) or not isinstance(item.get("type"), str) or item["type"] not in EVENT_TYPES:
            raise ValidationError(title + "的类型无效")
        day = _as_int(item.get("day"), title + "日期", 1, dim)
        start = _as_int(item.get("startSlot"), title + "起始时刻", 0, 47)
        end = _as_int(item.get("endSlot"), title + "截止时刻", start + 1, 48)
        rest_start = _event_time(item.get("restStart"), title + "补休开始")
        rest_end = _event_time(item.get("restEnd"), title + "补休结束")
        if bool(rest_start) != bool(rest_end) or (rest_start and rest_end <= rest_start):
            raise ValidationError(title + "需成对填写补休起止时间，且结束晚于开始")
        event = dict(type=item["type"], day=day, startSlot=start, endSlot=end,
                     restStart=rest_start, restEnd=rest_end)
        for key, size in EVENT_FIELDS.items():
            event[key] = _clean_text(item.get(key), title, size, allow_empty=key != "detail")
        result.append(event)
    return result


def normalize_crew(raw: Any, index: int, dim: int) -> dict[str, Any]:
    label = f"第 {index + 1} 位人员"
    if not isinstance(raw, dict):
        raise ValidationError(f"{label}的数据格式不正确")
    sheet = _normalise_sheet(raw.get("sheet", ""), label)
    label = f"第 {index + 1} 位人员（{sheet}）"
    rank = _clean_text(raw.get("rank", ""), f"{label}的职位", CREW_FIELDS["rank"])
    name = _clean_text(raw.get("name", ""), f"{label}的姓名", CREW_FIELDS["name"])
    watchkeeper = _normalise_watchkeeper(
        raw.get("watchkeeper", False), f"{label}的 WatchKeeper 标记"
    )
    start = _as_int(raw.get("startDay", 1), f"{label}的起始日", 1, dim)
    end = _as_int(raw.get("endDay", dim), f"{label}的截止日", start, dim)
    start_slot = _as_int(raw.get("startSlot", 0), f"{label}的起始时刻", 0, 47)
    end_slot = _as_int(raw.get("endSlot", 48), f"{label}的截止时刻", 1, 48)
    if start == end and start_slot >= end_slot:
        raise ValidationError(f"{label}的截止时刻必须晚于起始时刻")
    crew_id = _clean_text(raw.get("crewId", ""), f"{label}的船员编号", CREW_FIELDS["crewId"], allow_empty=True)
    marks = _normalise_marks(raw.get("marks"), label, dim)
    remarks = _normalise_remarks(raw.get("remarks"), label, dim)
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": watchkeeper,
        "crewId": crew_id,
        "startSlot": start_slot,
        "endSlot": end_slot,
        "startDay": start,
        "endDay": end,
        "marks": marks,
        "remarks": remarks,
        "events": _events(raw.get("events", []), label, dim),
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
    if len(crew_raw) > MAX_CREW:
        raise ValidationError(f"人员数量不能超过 {MAX_CREW} 人")
    crew: list[dict[str, Any]] = []
    seen: dict[str, str] = {}
    identifiers = set()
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
        identifier = person["crewId"].casefold()
        if identifier and identifier in identifiers:
            raise ValidationError("船员编号重复，请为每位船员填写不同的编号")
        identifiers.add(identifier)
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


def halfhour_label(offset: int) -> str:
    """Format a half-hour offset from midnight as HH:MM."""
    return f"{offset // 2:02d}:{('30' if offset % 2 else '00')}"
