"""Write vessel details and schedules to PAGE 1."""
from __future__ import annotations

import xml.etree.ElementTree as ET
from datetime import date
from typing import Any

from app.constants import MONTH_NAMES
from app.page1 import canonical_schedule, hours_text, schedule_hours

from .package import (
    _cell_map, _cell_text, _labeled_prefix, _require_cell, _serialize_xml, _set_blank,
    _set_inline_string,
)


def _rewrite_page1(
    raw: bytes,
    ship: dict[str, Any],
    schedules: list[dict[str, Any]],
    master_name: str,
    shared_strings: list[str],
) -> bytes:
    root = ET.fromstring(raw)
    cells = _cell_map(root)
    for ref, field in (("B7", "name"), ("X7", "imo"), ("AT7", "flag")):
        cell = _require_cell(cells, ref)
        prefix = _labeled_prefix(_cell_text(cell, shared_strings))
        _set_inline_string(cell, prefix + str(ship.get(field, "") or ""))

    if master_name:
        _set_inline_string(_require_cell(cells, "AY42"), master_name)
    if ship["updated"]:
        updated = date.fromisoformat(ship["updated"])
        cell = _require_cell(cells, "B8")
        label = _labeled_prefix(_cell_text(cell, shared_strings))
        _set_inline_string(cell, f"{label}{updated.day:02d}-{MONTH_NAMES[updated.month - 1]}-{updated.year}")

    # Rows 21..40 of PAGE 1: only cells whose planned schedule differs from
    # the submitted template are rewritten.  An untouched default export
    # therefore keeps the original template cells (shared strings, spacing,
    # and line breaks) byte-for-byte.  Watchkeepers use sea=E / port=Q;
    # non-watchkeeping ranks use sea=K / port=W.  AY/AZ hold planned
    # work/rest totals for the at-sea / in-port schedule respectively.
    for offset, row in enumerate(schedules):
        excel_row = 21 + offset
        watchkeeping = bool(row.get("watchkeeping"))
        for key, column in (
            ("sea", "E" if watchkeeping else "K"),
            ("port", "Q" if watchkeeping else "W"),
        ):
            target = str(row[key])
            ref = f"{column}{excel_row}"
            cell = _require_cell(cells, ref)
            try:
                same = canonical_schedule(_cell_text(cell, shared_strings)) == target
            except Exception:
                same = False
            if same:
                continue
            if target:
                _set_inline_string(cell, target)
            else:
                _set_blank(cell)
        for key, column in (("sea", "AY"), ("port", "AZ")):
            work, rest = schedule_hours(str(row[key]))
            target = f"{hours_text(work)}h/{hours_text(rest)}h"
            cell = _require_cell(cells, f"{column}{excel_row}")
            if _cell_text(cell, shared_strings).strip() != target:
                _set_inline_string(cell, target)
    return _serialize_xml(root, raw)
