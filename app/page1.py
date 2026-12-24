"""PAGE 1 work-hours template: defaults, parsing, validation and helpers.

The PAGE 1 sheet lists, in rows 21-40, one planned daily schedule at sea and
one in port for each rank.  The application treats this sheet as an editable
roster template: its rows can be used to prefill a crew member's V/X marks,
but the compliance checks always run on the final V/X marks themselves.

Schedules use half-hour slots. Intervals accept HHMM-HHMM, HH:MM, whole
hours (8-12), or eight digits (08001200). Intervals may cross midnight. An
empty schedule means no planned work (a full day of rest).
"""
from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE_PATH = ROOT / "app" / "assets" / "template.xlsx"
SLOTS_PER_DAY = 48
MAX_INTERVALS = 12

# (template row, rank label, watchkeeping).  Rows 21..40 are fixed by PAGE 1.
PAGE1_SPECS: tuple[tuple[int, str, bool], ...] = (
    (21, "MASTER", False),
    (22, "C/O", True),
    (23, "2/O", True),
    (24, "3/O", True),
    (25, "C/E", False),
    (26, "2/E", False),
    (27, "3/E", False),
    (28, "EE", False),
    (29, "J/O", False),
    (30, "OS", False),
    (31, "D/C", False),
    (32, "BOSUN", False),
    (33, "AB1", True),
    (34, "AB2", True),
    (35, "AB3", True),
    (36, "FITTER", False),
    (37, "OLR", False),
    (38, "E/C1", False),
    (39, "E/C2", False),
    (40, "C/COOK", False),
)

# Shipped fallbacks, also used by the tests to verify template synchronisation.
DEFAULT_ROWS: tuple[tuple[str, bool, str, str], ...] = (
    ("MASTER", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("C/O", True, "0400-0800 1600-2000", "0400-0800 1600-2000"),
    ("2/O", True, "0000-0400 1200-1600", "0000-0400 1200-1600"),
    ("3/O", True, "0800-1200 2000-2400", "0800-1200 2000-2400"),
    ("C/E", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("2/E", False, "0800-1200 1400-1700 2100-2200", "0800-1200 1400-1700 2100-2200"),
    ("3/E", False, "0800-1200 1400-1700 2100-2200", "0800-1200 1400-1700 2100-2200"),
    ("EE", False, "0800-1200 1400-1700 2100-2200", "0800-1200 1400-1700 2100-2200"),
    ("J/O", False, "0800-1200 1300-1700", "0400-0800 1600-2000"),
    ("OS", False, "0800-1200 1300-1700", "0000-0400 1200-1600"),
    ("D/C", False, "0800-1200 1300-1700", "0800-1200 2000-2400"),
    ("BOSUN", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("AB1", True, "0800-1200 2000-2400", "0800-1200 2000-2400"),
    ("AB2", True, "0000-0400 1200-1600", "0000-0400 1200-1600"),
    ("AB3", True, "0400-0800 1600-2000", "0400-0800 1600-2000"),
    ("FITTER", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("OLR", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("E/C1", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("E/C2", False, "0800-1200 1300-1700", "0800-1200 1300-1700"),
    ("C/COOK", False, "0600-0800 1000-1200 1400-1800", "0600-0800 1000-1200 1400-1800"),
)


class Page1Error(ValueError):
    """Raised for an invalid PAGE 1 schedule or page1 payload."""


@dataclass(frozen=True)
class Interval:
    """One parsed work interval on a 24-hour clock."""

    start: int          # minutes after midnight, 0..1410
    end: int            # minutes after midnight, 0..1440 (1440 = 24:00)
    duration: int       # minutes, always a positive multiple of 30

    @property
    def start_slot(self) -> int:
        return self.start // 30

    @property
    def slot_count(self) -> int:
        return self.duration // 30

    @property
    def wraps(self) -> bool:
        return self.start + self.duration > 1440

    def slots(self) -> set[int]:
        a = self.start_slot
        return {(a + i) % SLOTS_PER_DAY for i in range(self.slot_count)}

    def text(self) -> str:
        return f"{_clock_text(self.start)}-{_clock_text(self.end)}"


_CLOCK_RE = re.compile(r"^(?:(\d{1,2}):(\d{2})|(\d{1,4}))$")
_INTERVAL_RE = re.compile(
    r"(?P<compact>\d{8})|(?P<start>\d{1,2}:\d{2}|\d{1,4})\s*[-–—~～至]\s*"
    r"(?P<end>\d{1,2}:\d{2}|\d{1,4})"
)
_SEPARATORS = " \t\r\n,，;；、"


def _clock_text(minutes: int) -> str:
    if minutes == 1440:
        return "2400"
    return f"{minutes // 60:02d}{minutes % 60:02d}"


def _parse_clock(token: str, *, is_end: bool) -> int:
    match = _CLOCK_RE.match(token)
    if not match:
        raise Page1Error(f"时间“{token}”格式不正确，请用 HHMM 或 HH:MM，例如 0800-1200")
    if match.group(1) is not None:
        hour = int(match.group(1))
        minute = int(match.group(2))
    else:
        digits = match.group(3)
        if len(digits) <= 2:
            hour, minute = int(digits), 0
        else:
            hour, minute = int(digits[:-2]), int(digits[-2:])
    if minute >= 60:
        raise Page1Error(f"时间“{token}”的分钟数无效")
    if hour > 24 or (hour == 24 and (minute != 0 or not is_end)):
        raise Page1Error(f"时间“{token}”超出范围（00:00–24:00，且 2400 只能作为结束时间）")
    if minute not in (0, 30):
        raise Page1Error(f"时间“{token}”须按 30 分钟对齐（分钟只能是 00 或 30）")
    return hour * 60 + minute


def parse_schedule(text: Any) -> tuple[Interval, ...]:
    """Parse one schedule into intervals, rejecting overlaps and bad syntax.

    Whitespace (or commas/semicolons/newlines) separate intervals.  Raises
    Page1Error with a user-facing Chinese reason on malformed input.
    """
    if not isinstance(text, str):
        raise Page1Error("工作时间段必须是文本")
    raw = text.strip()
    if not raw:
        return ()
    intervals: list[Interval] = []
    occupied: set[int] = set()
    pos = 0
    for match in _INTERVAL_RE.finditer(raw):
        between = raw[pos:match.start()]
        if between.strip(_SEPARATORS):
            raise Page1Error(f"无法识别“{between.strip()}”；时间段请用空格、逗号或分号分隔")
        if intervals and not between:
            raise Page1Error("相邻的工作时间段之间请用空格、逗号或分号分隔")
        compact = match.group("compact")
        start = _parse_clock(compact[:4] if compact else match.group("start"), is_end=False)
        end = _parse_clock(compact[4:] if compact else match.group("end"), is_end=True)
        if start == end:
            raise Page1Error(f"时间段“{match.group(0)}”的开始与结束时间相同，不能为零时长")
        if end > start:
            duration = end - start
        elif end == 1440:
            duration = 1440 - start
        else:
            duration = end + 1440 - start
        interval = Interval(start=start, end=end, duration=duration)
        used = interval.slots()
        overlap = used & occupied
        if overlap:
            raise Page1Error(f"时间段“{match.group(0)}”与之前的时间段重叠")
        occupied |= used
        intervals.append(interval)
        if len(intervals) > MAX_INTERVALS:
            raise Page1Error(f"每个排班最多填写 {MAX_INTERVALS} 个工作时段")
        pos = match.end()
    trailing = raw[pos:]
    if trailing.strip(_SEPARATORS):
        raise Page1Error(f"无法识别“{trailing.strip()}”；请使用 HHMM-HHMM，例如 0800-1200")
    if not intervals:
        raise Page1Error("未找到有效的时间段，请填写 HHMM-HHMM，例如 0800-1200")
    return tuple(intervals)


def canonical_schedule(text: Any) -> str:
    """Validate and return canonical ``HHMM-HHMM`` text, single-space joined."""
    return " ".join(interval.text() for interval in parse_schedule(text))


def schedule_slots(text: Any) -> set[int]:
    """Return the set of occupied half-hour slots (0..47) for a schedule."""
    slots: set[int] = set()
    for interval in parse_schedule(text):
        slots |= interval.slots()
    return slots


def schedule_hours(text: Any) -> tuple[float, float]:
    """Return ``(work_hours, rest_hours)`` for a schedule, rounded to .5."""
    work = len(schedule_slots(text)) / 2.0
    return work, 24.0 - work


def hours_text(hours: float) -> str:
    """Format whole or half hours without a trailing ``.0``."""
    value = float(hours)
    if value.is_integer():
        return str(int(value))
    return f"{value:g}"


def default_rows() -> list[tuple[str, bool, str, str]]:
    """Return the PAGE 1 defaults as shipped in this application."""
    return list(DEFAULT_ROWS)


@lru_cache(maxsize=2)
def _read_template_defaults(template_path: str) -> tuple[tuple[str, bool, str, str], ...]:
    """Read the planned rows 21..40 from the bundled template PAGE 1."""
    path = Path(template_path)
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    try:
        with zipfile.ZipFile(path) as archive:
            shared_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            sheet_root = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
    except (OSError, KeyError, zipfile.BadZipFile, ET.ParseError) as exc:
        raise Page1Error(f"无法读取 PAGE 1 模板：{exc}") from None
    shared: list[str] = []
    for item in shared_root.findall(ns + "si"):
        shared.append("".join(node.text or "" for node in item.iter(ns + "t")))
    cells: dict[str, ET.Element] = {}
    for cell in sheet_root.iter(ns + "c"):
        ref = cell.get("r")
        if ref:
            cells[ref] = cell

    def cell_text(ref: str) -> str:
        cell = cells.get(ref)
        if cell is None:
            return ""
        kind = cell.get("t")
        if kind == "s":
            value = cell.find(ns + "v")
            if value is None or value.text is None:
                return ""
            try:
                return shared[int(value.text)]
            except (ValueError, IndexError):
                return ""
        if kind == "inlineStr":
            inline = cell.find(ns + "is")
            if inline is None:
                return ""
            return "".join(node.text or "" for node in inline.iter(ns + "t"))
        value = cell.find(ns + "v")
        return (value.text or "") if value is not None else ""

    rows: list[tuple[str, bool, str, str]] = []
    for row, rank, watchkeeping in PAGE1_SPECS:
        label = cell_text(f"B{row}").strip()
        if label != rank:
            raise Page1Error(
                f"PAGE 1 模板第 {row} 行职位应为 {rank}，实际为“{label}”，模板结构不符合预期"
            )
        sea_col, port_col = ("E", "Q") if watchkeeping else ("K", "W")
        try:
            sea = canonical_schedule(cell_text(f"{sea_col}{row}"))
            port = canonical_schedule(cell_text(f"{port_col}{row}"))
        except Page1Error as exc:
            raise Page1Error(f"PAGE 1 模板第 {row} 行（{rank}）排班无效：{exc}") from None
        rows.append((rank, watchkeeping, sea, port))
    return tuple(rows)


def default_page1(template_path: str | Path | None = None) -> list[dict[str, Any]]:
    """Return a fresh canonical copy of the PAGE 1 template rows."""
    source = str(Path(template_path) if template_path is not None else TEMPLATE_PATH)
    rows = _read_template_defaults(source)
    return [
        {"rank": rank, "watchkeeping": watchkeeping, "sea": sea, "port": port}
        for rank, watchkeeping, sea, port in rows
    ]


def normalize_page1(raw: Any) -> list[dict[str, Any]]:
    """Validate a submitted PAGE 1 payload (``None`` -> template defaults)."""
    if raw is None:
        return default_page1()
    if not isinstance(raw, list):
        raise Page1Error("PAGE 1 排班数据格式不正确（应为 20 行数组）")
    if len(raw) != len(PAGE1_SPECS):
        raise Page1Error(f"PAGE 1 排班数据必须包含全部 {len(PAGE1_SPECS)} 个职位行")
    rows: list[dict[str, Any]] = []
    for index, ((_row, rank, watchkeeping), item) in enumerate(
        zip(PAGE1_SPECS, raw)
    ):
        if not isinstance(item, dict):
            raise Page1Error(f"PAGE 1 第 {index + 1} 行（{rank}）格式不正确")
        supplied_rank = item.get("rank")
        if supplied_rank is not None and str(supplied_rank).strip().upper() != rank:
            raise Page1Error(
                f"PAGE 1 第 {index + 1} 行职位应为 {rank}，实际为“{supplied_rank}”"
            )
        canonical: dict[str, str] = {}
        for key, label in (("sea", "海上排班"), ("port", "在港排班")):
            if key not in item:
                raise Page1Error(f"PAGE 1 第 {index + 1} 行（{rank}）缺少{label}")
            if not isinstance(item[key], str):
                raise Page1Error(
                    f"PAGE 1 第 {index + 1} 行（{rank}）的{label}格式不正确：工作时间段必须是文本"
                )
            try:
                canonical[key] = canonical_schedule(item[key])
            except Page1Error as exc:
                raise Page1Error(
                    f"PAGE 1 第 {index + 1} 行（{rank}）的{label}格式不正确：{exc}"
                ) from None
        rows.append({
            "rank": rank,
            "watchkeeping": watchkeeping,
            "sea": canonical["sea"],
            "port": canonical["port"],
        })
    return rows
