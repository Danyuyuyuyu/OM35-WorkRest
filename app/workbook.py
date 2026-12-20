"""Build the downloadable OM 35 workbook from the application state.

The XLSX template is treated as a byte-preserving OOXML package: this module
only edits the approved data cells of crew sheets, the three ship cells on
PAGE 1, and the package wiring needed to select / clone / rename the crew
worksheets.  Formulas, conditional formatting, protection, print settings,
merged cells, drawings, PAGE 3 and all unrelated parts are left untouched.

Only the Python standard library is used for reading and writing the package
(zipfile + xml.etree.ElementTree); the template file itself is never written.
"""
from __future__ import annotations

import calendar
import copy
import io
import posixpath
import re
import threading
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.checker import normalize_state
from app.page1 import canonical_schedule, hours_text, schedule_hours

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE_PATH = ROOT / "app" / "assets" / "template.xlsx"

# Kept for callers / tests that used to inspect these names.  The actual values
# are read from the template workbook so a reordered template cannot silently
# desynchronise this module.
TEMPLATE_CREW_SHEETS = [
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
TEMPLATE_CREW_COUNT = len(TEMPLATE_CREW_SHEETS)
RESERVED_SHEETS = {"PAGE 1", "PAGE 3"}

FIRST_DAY_ROW = 8          # day 1 sits in row 8
LAST_DAY_ROW = 39          # row 39 = day 32 (spare row in the form)
TOTAL_ROW = 40
MARK_FIRST_COL = 3         # C
MARK_LAST_COL = 50         # AX
REMARK_COL = 55            # BC
SLOTS_PER_DAY = 48
WATCHKEEPER_PREFIX = "WatchKeeper       "
# Excel stores only 15 significant decimal digits; longer numeric identifiers
# are kept as literal text so leading digits / trailing digits are never lost.
MAX_EXACT_NUMERIC_DIGITS = 15

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
NS_XML = "http://www.w3.org/XML/1998/namespace"

_NS_LOCK = threading.Lock()
_SHEET_PART_RE = re.compile(r"^xl/worksheets/sheet(\d+)\.xml$")
_DRAWING_PART_RE = re.compile(r"^xl/drawings/drawing(\d+)\.xml$")


class WorkbookError(ValueError):
    """Raised when the workbook cannot be produced from a state."""


@dataclass(eq=False)
class _TemplateSheet:
    name: str
    sheet_id: str
    rid: str
    rel_type: str
    part: str
    rels_part: str | None
    drawing_part: str | None
    original_index: int
    sheet_element: ET.Element


@dataclass(eq=False)
class _OutputSheet:
    name: str
    source: _TemplateSheet
    part: str
    rels_part: str | None
    drawing_part: str | None
    sheet_id: str
    rid: str
    is_clone: bool


@dataclass
class _TemplatePackage:
    infos: list[zipfile.ZipInfo]
    parts: dict[str, bytes]
    sheets: list[_TemplateSheet]
    workbook_root: ET.Element
    workbook_rels_root: ET.Element
    content_types_root: ET.Element
    workbook_rels: dict[str, ET.Element]
    content_types: dict[str, str]
    shared_strings: list[str]


def _m(tag: str) -> str:
    return "{" + NS_MAIN + "}" + tag


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _register_namespaces(source_xml: bytes) -> None:
    for _event, (prefix, uri) in ET.iterparse(
        io.BytesIO(source_xml), events=("start-ns",)
    ):
        try:
            ET.register_namespace(prefix, uri)
        except ValueError:
            # ElementTree reserves prefixes such as "ns0"; template XML emits
            # normal prefixes anyway, so skipping a reserved one is harmless.
            continue


def _serialize_xml(root: ET.Element, original: bytes) -> bytes:
    """Serialize *root* keeping the original XML declaration and prefixes."""
    declaration = b'<?xml version="1.0" encoding="UTF-8"?>'
    match = re.match(rb"^\s*(<\?xml[^>]*\?>)\s*", original)
    if match:
        declaration = match.group(1)
    with _NS_LOCK:
        _register_namespaces(original)
        body = ET.tostring(root, encoding="utf-8", xml_declaration=False)
    return declaration + b"\n" + body


def _resolve_target(target: str, base_dir: str) -> str:
    if target.startswith("/"):
        return posixpath.normpath(target.lstrip("/"))
    return posixpath.normpath(posixpath.join(base_dir, target))


def _rels_path_for(part: str) -> str:
    directory, name = posixpath.split(part)
    return posixpath.join(directory, "_rels", name + ".rels")


def _read_shared_strings(raw: bytes) -> list[str]:
    root = ET.fromstring(raw)
    values: list[str] = []
    for item in root:
        if _local(item.tag) != "si":
            continue
        values.append("".join(node.text or "" for node in item.iter(_m("t"))))
    return values


def _read_template(template_path: Path) -> _TemplatePackage:
    if not template_path.exists():
        raise WorkbookError("找不到模板文件 app/assets/template.xlsx")
    try:
        with zipfile.ZipFile(template_path, "r") as archive:
            infos = archive.infolist()
            parts = {info.filename: archive.read(info.filename) for info in infos}
    except (OSError, zipfile.BadZipFile, RuntimeError) as exc:
        raise WorkbookError(f"无法读取模板文件：{template_path}") from exc

    try:
        workbook_root = ET.fromstring(parts["xl/workbook.xml"])
        workbook_rels_root = ET.fromstring(parts["xl/_rels/workbook.xml.rels"])
        content_types_root = ET.fromstring(parts["[Content_Types].xml"])
        shared_strings = _read_shared_strings(parts["xl/sharedStrings.xml"])
    except (KeyError, ET.ParseError, ValueError) as exc:
        raise WorkbookError("模板文件无效或结构不完整") from exc

    workbook_rels = {rel.get("Id", ""): rel for rel in workbook_rels_root}
    content_types = {
        el.get("PartName", "").lstrip("/"): el.get("ContentType", "")
        for el in content_types_root
        if _local(el.tag) == "Override"
    }

    sheets_el = workbook_root.find(_m("sheets"))
    if sheets_el is None:
        raise WorkbookError("模板文件缺少 sheets 定义")
    sheets: list[_TemplateSheet] = []
    for index, sheet_el in enumerate(list(sheets_el)):
        name = sheet_el.get("name", "")
        sheet_id = sheet_el.get("sheetId", "")
        rid = sheet_el.get("{" + NS_DOC_REL + "}id", "")
        rel = workbook_rels.get(rid)
        if rel is None:
            raise WorkbookError(f"模板工作表 {name!r} 缺少关系定义")
        rel_type = rel.get("Type", "")
        part = _resolve_target(rel.get("Target", ""), "xl")
        if part not in parts:
            raise WorkbookError(f"模板缺少工作表文件：{part}")
        rels_part = _rels_path_for(part)
        rels_bytes = parts.get(rels_part)
        drawing_part: str | None = None
        if rels_bytes is not None:
            rels_root = ET.fromstring(rels_bytes)
            for sheet_rel in rels_root:
                if _local(sheet_rel.tag) != "Relationship":
                    continue
                target = sheet_rel.get("Target", "")
                if not sheet_rel.get("Type", "").endswith("/drawing"):
                    continue
                resolved = _resolve_target(target, posixpath.dirname(part))
                if resolved in parts:
                    drawing_part = resolved
                    break
        sheets.append(
            _TemplateSheet(
                name=name,
                sheet_id=sheet_id,
                rid=rid,
                rel_type=rel_type,
                part=part,
                rels_part=rels_part if rels_bytes is not None else None,
                drawing_part=drawing_part,
                original_index=index,
                sheet_element=copy.deepcopy(sheet_el),
            )
        )

    if not sheets or sheets[0].name != "PAGE 1" or sheets[-1].name != "PAGE 3":
        raise WorkbookError("模板工作表顺序不符合 PAGE 1 … PAGE 3 的预期结构")
    crew_source_names = [sheet.name for sheet in sheets[1:-1]]
    if crew_source_names != list(TEMPLATE_CREW_SHEETS):
        raise WorkbookError("模板的船员工作表列表与预期不一致")

    return _TemplatePackage(
        infos=infos,
        parts=parts,
        sheets=sheets,
        workbook_root=workbook_root,
        workbook_rels_root=workbook_rels_root,
        content_types_root=content_types_root,
        workbook_rels=workbook_rels,
        content_types=content_types,
        shared_strings=shared_strings,
    )


def _cell_map(root: ET.Element) -> dict[str, ET.Element]:
    return {cell.get("r", ""): cell for cell in root.iter(_m("c"))}


def _require_cell(cells: dict[str, ET.Element], ref: str) -> ET.Element:
    cell = cells.get(ref)
    if cell is None:
        raise WorkbookError(f"模板缺少需要的单元格 {ref}")
    return cell


def _set_inline_string(cell: ET.Element, text: str) -> None:
    for child in list(cell):
        cell.remove(child)
    cell.set("t", "inlineStr")
    is_el = ET.SubElement(cell, _m("is"))
    text_el = ET.SubElement(is_el, _m("t"))
    text_el.set("{" + NS_XML + "}space", "preserve")
    text_el.text = text


def _set_number(cell: ET.Element, value: int | float) -> None:
    for child in list(cell):
        cell.remove(child)
    cell.set("t", "n")
    value_el = ET.SubElement(cell, _m("v"))
    value_el.text = str(value)


def _set_blank(cell: ET.Element) -> None:
    for child in list(cell):
        cell.remove(child)
    cell.attrib.pop("t", None)


def _cell_text(cell: ET.Element, shared_strings: list[str]) -> str:
    cell_type = cell.get("t")
    if cell_type == "s":
        value = cell.find(_m("v"))
        if value is None or value.text is None:
            return ""
        try:
            return shared_strings[int(value.text)]
        except (ValueError, IndexError):
            return ""
    if cell_type == "inlineStr":
        inline = cell.find(_m("is"))
        if inline is None:
            return ""
        return "".join(node.text or "" for node in inline.iter(_m("t")))
    value = cell.find(_m("v"))
    return value.text or "" if value is not None else ""


def _labeled_prefix(text: str) -> str:
    match = re.match(r"^(\s*[^:：]*[:：]\s*)", text)
    return match.group(1) if match else ""


def _rewrite_page1(
    raw: bytes,
    ship: dict[str, Any],
    schedules: list[dict[str, Any]],
    shared_strings: list[str],
) -> bytes:
    root = ET.fromstring(raw)
    cells = _cell_map(root)
    for ref, field in (("B7", "name"), ("X7", "imo"), ("AT7", "flag")):
        cell = _require_cell(cells, ref)
        prefix = _labeled_prefix(_cell_text(cell, shared_strings))
        _set_inline_string(cell, prefix + str(ship.get(field, "") or ""))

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


def _imo_cell_value(imo: str) -> int | str:
    text = str(imo or "").strip()
    if (
        text
        and text.isascii()
        and text.isdigit()
        and not text.startswith("0")
        and len(text) <= MAX_EXACT_NUMERIC_DIGITS
    ):
        return int(text)
    return text


def _rewrite_crew_sheet(
    raw: bytes,
    crew: dict[str, Any],
    state: dict[str, Any],
    dim: int,
    tab_selected: bool,
) -> bytes:
    root = ET.fromstring(raw)
    cells = _cell_map(root)
    ship = state["ship"]

    # Exactly one crew worksheet is the selected tab.  The template marks
    # MASTER as selected; for a dynamic roster the first exported crew is the
    # equivalent "home" tab instead.  This also clears the copied flag on
    # cloned MASTER sheets so extra crew do not all open as a selected group.
    selected = "true" if tab_selected else "false"
    for sheet_view in root.iter(_m("sheetView")):
        sheet_view.set("tabSelected", selected)

    # Header fields: only the value portion of each template field changes.
    _set_inline_string(_require_cell(cells, "B5"), " " + str(ship.get("name", "")))
    imo = _imo_cell_value(ship.get("imo", ""))
    if imo == "":
        _set_blank(_require_cell(cells, "Q5"))
    elif isinstance(imo, int):
        _set_number(_require_cell(cells, "Q5"), imo)
    else:
        _set_inline_string(_require_cell(cells, "Q5"), imo)
    _set_inline_string(_require_cell(cells, "AA5"), str(crew.get("rank", "")))
    _set_inline_string(_require_cell(cells, "AM5"), str(crew.get("name", "")))
    date_text = f"{dim:02d}/{int(state['month']):02d}/{int(state['year'])}"
    _set_inline_string(_require_cell(cells, "BA5"), date_text)
    watch_text = WATCHKEEPER_PREFIX + ("Y" if crew.get("watchkeeper") else "N")
    _set_inline_string(_require_cell(cells, "BC5"), watch_text)

    marks = crew.get("marks") or []
    remarks = crew.get("remarks") or {}
    mark_columns = list(range(MARK_FIRST_COL, MARK_LAST_COL + 1))

    # Rows 8..39 are day 1..32.  Every real day is overwritten from state; the
    # spare rows beyond the selected month are cleared but keep their formulas.
    for day in range(1, LAST_DAY_ROW - FIRST_DAY_ROW + 2):
        row = day + 7
        if day <= dim:
            _set_number(_require_cell(cells, f"A{row}"), day)
            day_marks = marks[day - 1] if day - 1 < len(marks) else ""
            day_marks = str(day_marks or "")
            for offset, column in enumerate(mark_columns):
                ref = _column_letter(column) + str(row)
                cell = _require_cell(cells, ref)
                char = day_marks[offset] if offset < len(day_marks) else "0"
                if char in ("V", "X"):
                    _set_inline_string(cell, char)
                else:
                    _set_blank(cell)
            remark = str(remarks.get(str(day), "") or "")
            remark_cell = _require_cell(cells, f"BC{row}")
            if remark:
                _set_inline_string(remark_cell, remark)
            else:
                _set_blank(remark_cell)
        else:
            _set_blank(_require_cell(cells, f"A{row}"))
            for column in mark_columns:
                _set_blank(_require_cell(cells, _column_letter(column) + str(row)))
            _set_blank(_require_cell(cells, f"BC{row}"))

    # Template formulas stay byte-for-byte the same text.  Cached results from
    # the old sample are removed so Excel cannot display stale values; the
    # workbook-level calcPr below forces a recalculation on load.
    for cell in root.iter(_m("c")):
        if cell.find(_m("f")) is None:
            continue
        for cached in list(cell.findall(_m("v"))):
            cell.remove(cached)

    return _serialize_xml(root, raw)


def _column_letter(number: int) -> str:
    """1-based column number -> Excel column name (3 -> C, 50 -> AX, 55 -> BC)."""
    letters = ""
    while number:
        number, remainder = divmod(number - 1, 26)
        letters = chr(65 + remainder) + letters
    return letters


def _assign_sources(
    targets: list[str], crew_sources: list[_TemplateSheet]
) -> list[_TemplateSheet | None]:
    """Match normalized crew sheets to unused template crew sheets.

    Exact and case-insensitive matches are resolved for *all* targets before
    any fallback assignment, so an arbitrary new sheet name earlier in the
    roster cannot steal the template sheet belonging to a later named crew.
    Unmatched names then take the remaining template sources in template
    order; any further names are cloned.
    """
    available = list(crew_sources)
    result: list[_TemplateSheet | None] = [None] * len(targets)

    # Pass 1: exact (post-normalization) name matches.
    for index, target in enumerate(targets):
        match: _TemplateSheet | None = None
        for source in available:
            if source.name == target:
                match = source
                break
        if match is not None:
            result[index] = match
            available.remove(match)

    # Pass 2: trimmed / case-folded name matches (e.g. template's trailing
    # spaces, mixed-case state names).
    for index, target in enumerate(targets):
        if result[index] is not None:
            continue
        folded = target.strip().casefold()
        for source in available:
            if source.name.strip().casefold() == folded:
                result[index] = source
                available.remove(source)
                break

    # Pass 3: arbitrary new crew names consume whatever template sources are
    # still unused (in template order); beyond that the caller clones.
    next_available = iter(available)
    for index in range(len(result)):
        if result[index] is None:
            result[index] = next(next_available, None)
    return result


def _new_zipinfo(name: str, date_time: tuple[int, int, int, int, int, int]) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=date_time)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o600 << 16
    return info


def _clone_sheet_rels(
    rels_bytes: bytes,
    source_drawing_part: str | None,
    new_sheet_part: str,
    new_drawing_part: str | None,
) -> bytes:
    root = ET.fromstring(rels_bytes)
    new_target = None
    if new_drawing_part is not None:
        new_target = posixpath.relpath(
            new_drawing_part, posixpath.dirname(new_sheet_part)
        )
    for rel in root:
        if _local(rel.tag) != "Relationship":
            continue
        if rel.get("TargetMode") == "External":
            continue
        if not rel.get("Type", "").endswith("/drawing"):
            raise WorkbookError("模板船员工作表包含不支持克隆的关系类型")
        if new_target is None:
            raise WorkbookError("克隆船员工作表时缺少绘图目标")
        rel.set("Target", new_target)
    return _serialize_xml(root, rels_bytes)


def _rebuild_workbook_xml(
    wb_root: ET.Element,
    orig_sheet_elements: list[ET.Element],
    output: list[_OutputSheet],
    sheet_order: list[int],
) -> None:
    """Rewrite sheet list, defined names and calculation settings."""
    sheets_el = wb_root.find(_m("sheets"))
    if sheets_el is None:
        raise WorkbookError("模板文件缺少 sheets 定义")

    # Capture defined names and their original sheet index before mutating.
    dn_el = wb_root.find(_m("definedNames"))
    named_entries: list[tuple[ET.Element, int | None]] = []
    if dn_el is not None:
        for name_el in list(dn_el):
            local = name_el.get("localSheetId")
            try:
                local_index = int(local) if local is not None else None
            except ValueError:
                local_index = None
            named_entries.append((copy.deepcopy(name_el), local_index))

    for child in list(sheets_el):
        sheets_el.remove(child)
    for rec in output:
        element = copy.deepcopy(orig_sheet_elements[rec.source.original_index])
        element.set("name", rec.name)
        element.set("sheetId", rec.sheet_id)
        element.set("{" + NS_DOC_REL + "}id", rec.rid)
        sheets_el.append(element)

    # PAGE 1 and PAGE 3 are covers/print pages; the first exported crew sheet
    # (output index 1) is the active tab.  The template value happens to be 1
    # too, but derive it explicitly so a reordered roster cannot leave
    # activeTab pointing at a different sheet than the selected tab above.
    for workbook_view in wb_root.iter(_m("workbookView")):
        workbook_view.set("activeTab", "1")

    if dn_el is not None:
        for child in list(dn_el):
            dn_el.remove(child)
        dn_el.text = None

        reused_by_original: dict[int, _OutputSheet] = {}
        for rec in output:
            if not rec.is_clone:
                reused_by_original[rec.source.original_index] = rec

        def append_name(
            template_name: ET.Element, rec: _OutputSheet, index: int
        ) -> None:
            # A defined name is local to its sheet; its reference must point at
            # the *new* sheet name when the sheet was renamed.
            clone = copy.deepcopy(template_name)
            clone.set("localSheetId", str(index))
            old_text = clone.text or ""
            if rec.name != rec.source.name and "!" in old_text:
                suffix = old_text.split("!", 1)[1]
                clone.text = "'" + rec.name.replace("'", "''") + "'!" + suffix
            if dn_el is not None:
                dn_el.append(clone)

        # Keep the original order for reused sheets; then append names for the
        # cloned extra crew sheets (copied from the clone source sheet).
        for template_name, local_index in named_entries:
            if local_index is None:
                # The template has no global names; preserve one unchanged if
                # it ever appears (global names do not depend on local index).
                if dn_el is not None:
                    dn_el.append(copy.deepcopy(template_name))
                continue
            rec = reused_by_original.get(local_index)
            if rec is None:
                continue
            append_name(template_name, rec, sheet_order[output.index(rec)])

        for rec in output:
            if not rec.is_clone:
                continue
            index = sheet_order[output.index(rec)]
            for template_name, local_index in named_entries:
                if local_index == rec.source.original_index:
                    append_name(template_name, rec, index)

    calc = wb_root.find(_m("calcPr"))
    if calc is None:
        calc = ET.Element(_m("calcPr"))
        ext_lst = wb_root.find(_m("extLst"))
        children = list(wb_root)
        if ext_lst is not None:
            wb_root.insert(children.index(ext_lst), calc)
        else:
            wb_root.append(calc)
    calc.set("calcMode", "auto")
    calc.set("fullCalcOnLoad", "1")


def _rebuild_workbook_rels(
    rels_root: ET.Element,
    original_sheet_rids: set[str],
    reused_rids: set[str],
    output: list[_OutputSheet],
    source_rel_types: dict[str, str],
) -> None:
    for rel in list(rels_root):
        if _local(rel.tag) != "Relationship":
            continue
        rid = rel.get("Id", "")
        if rid in original_sheet_rids and rid not in reused_rids:
            rels_root.remove(rel)

    for rec in output:
        if not rec.is_clone:
            continue
        rel = ET.SubElement(rels_root, "{" + NS_PKG_REL + "}Relationship")
        rel.set("Id", rec.rid)
        rel.set("Type", source_rel_types.get(rec.source.rid, ""))
        rel.set("Target", posixpath.relpath(rec.part, "xl"))


def _rebuild_content_types(
    ct_root: ET.Element,
    removed_parts: set[str],
    original_content_types: dict[str, str],
    output: list[_OutputSheet],
) -> None:
    for override in list(ct_root):
        if _local(override.tag) != "Override":
            continue
        part = override.get("PartName", "").lstrip("/")
        if part in removed_parts:
            ct_root.remove(override)

    existing = {
        el.get("PartName", "")
        for el in ct_root
        if _local(el.tag) == "Override"
    }
    for rec in output:
        if not rec.is_clone:
            continue
        new_parts: list[tuple[str, str]] = []
        sheet_type = original_content_types.get(rec.source.part, "")
        new_parts.append((rec.part, sheet_type))
        if rec.drawing_part is not None:
            drawing_type = original_content_types.get(rec.source.drawing_part or "", "")
            new_parts.append((rec.drawing_part, drawing_type))
        for part, content_type in new_parts:
            if not content_type:
                raise WorkbookError("模板缺少克隆部件的 ContentType 定义")
            part_name = "/" + part
            if part_name in existing:
                continue
            override = ET.SubElement(ct_root, "{" + NS_CONTENT_TYPES + "}Override")
            override.set("PartName", part_name)
            override.set("ContentType", content_type)
            existing.add(part_name)


def build_workbook(state: Any) -> bytes:
    """Return the finished .xlsx file as bytes for a raw or normalized state."""
    state = normalize_state(state)
    year = int(state["year"])
    month = int(state["month"])
    dim = calendar.monthrange(year, month)[1]
    crew_list = list(state["crew"])
    n = len(crew_list)
    if n == 0 or n > 80:
        raise WorkbookError("船员人数必须在 1–80 之间")

    template = _read_template(Path(TEMPLATE_PATH))
    original_sheets = template.sheets
    page1 = original_sheets[0]
    page3 = original_sheets[-1]
    crew_sources = original_sheets[1:-1]
    targets = [str(person["sheet"]) for person in crew_list]

    matched_sources = _assign_sources(targets, crew_sources)

    used_sheet_ids = {int(sheet.sheet_id) for sheet in original_sheets}
    used_rids = set(template.workbook_rels)
    used_sheet_nums = [
        int(match.group(1))
        for name in template.parts
        if (match := _SHEET_PART_RE.match(name))
    ]
    used_drawing_nums = [
        int(match.group(1))
        for name in template.parts
        if (match := _DRAWING_PART_RE.match(name))
    ]
    next_sheet_id = max(used_sheet_ids) + 1
    next_sheet_num = max(used_sheet_nums) + 1
    next_drawing_num = max(used_drawing_nums) + 1
    numeric_rids = [
        int(match.group(1))
        for rid in used_rids
        if (match := re.fullmatch(r"rId(\d+)", rid))
    ]
    next_rid_num = max(numeric_rids, default=0) + 1

    clone_source: _TemplateSheet | None = None
    if any(source is None for source in matched_sources):
        clone_source = next(
            (s for s in crew_sources if s.name.strip().casefold() == "master"),
            crew_sources[0],
        )

    output: list[_OutputSheet] = [
        _OutputSheet(
            name=page1.name,
            source=page1,
            part=page1.part,
            rels_part=page1.rels_part,
            drawing_part=page1.drawing_part,
            sheet_id=page1.sheet_id,
            rid=page1.rid,
            is_clone=False,
        )
    ]

    for target, source in zip(targets, matched_sources):
        if source is not None:
            output.append(
                _OutputSheet(
                    name=target,
                    source=source,
                    part=source.part,
                    rels_part=source.rels_part,
                    drawing_part=source.drawing_part,
                    sheet_id=source.sheet_id,
                    rid=source.rid,
                    is_clone=False,
                )
            )
            continue

        # Extra crew beyond the 14 template crew sheets: clone the template
        # master sheet (new sheet part, drawing part, rels, ids and CT entry).
        assert clone_source is not None
        while f"rId{next_rid_num}" in used_rids:
            next_rid_num += 1
        rid = f"rId{next_rid_num}"
        used_rids.add(rid)
        next_rid_num += 1
        sheet_part = f"xl/worksheets/sheet{next_sheet_num}.xml"
        next_sheet_num += 1
        drawing_part = None
        rels_part = None
        if clone_source.drawing_part is not None:
            drawing_part = f"xl/drawings/drawing{next_drawing_num}.xml"
            next_drawing_num += 1
            rels_part = _rels_path_for(sheet_part)
        output.append(
            _OutputSheet(
                name=target,
                source=clone_source,
                part=sheet_part,
                rels_part=rels_part,
                drawing_part=drawing_part,
                sheet_id=str(next_sheet_id),
                rid=rid,
                is_clone=True,
            )
        )
        next_sheet_id += 1

    output.append(
        _OutputSheet(
            name=page3.name,
            source=page3,
            part=page3.part,
            rels_part=page3.rels_part,
            drawing_part=page3.drawing_part,
            sheet_id=page3.sheet_id,
            rid=page3.rid,
            is_clone=False,
        )
    )

    # Determine which original template parts are no longer referenced.
    used_original_sheet_parts = {rec.part for rec in output if not rec.is_clone}
    active_original_drawings = {
        rec.drawing_part for rec in output if not rec.is_clone and rec.drawing_part
    }
    removed_parts: set[str] = set()
    for sheet in original_sheets:
        if sheet.part not in used_original_sheet_parts:
            removed_parts.add(sheet.part)
            if sheet.rels_part is not None:
                removed_parts.add(sheet.rels_part)
            if (
                sheet.drawing_part is not None
                and sheet.drawing_part not in active_original_drawings
            ):
                removed_parts.add(sheet.drawing_part)
                drawing_rels = _rels_path_for(sheet.drawing_part)
                if drawing_rels in template.parts:
                    removed_parts.add(drawing_rels)

    out_parts: dict[str, bytes] = {
        name: data for name, data in template.parts.items() if name not in removed_parts
    }

    # PAGE 1 and PAGE 3 keep their original sheet part names.
    out_parts[page1.part] = _rewrite_page1(
        template.parts[page1.part],
        state["ship"],
        state["page1"],
        template.shared_strings,
    )

    new_part_names: list[str] = []
    for out_index, (rec, person) in enumerate(
        zip(output[1:-1], crew_list), start=1
    ):
        out_parts[rec.part] = _rewrite_crew_sheet(
            template.parts[rec.source.part],
            person,
            state,
            dim,
            tab_selected=(out_index == 1),
        )
        if rec.rels_part is not None and rec.is_clone:
            source_rels = template.parts.get(
                rec.source.rels_part or "", b""
            )
            out_parts[rec.rels_part] = _clone_sheet_rels(
                source_rels,
                rec.source.drawing_part,
                rec.part,
                rec.drawing_part,
            )
            new_part_names.append(rec.rels_part)
        if rec.drawing_part is not None and rec.is_clone:
            assert rec.source.drawing_part is not None
            out_parts[rec.drawing_part] = template.parts[rec.source.drawing_part]
            new_part_names.append(rec.drawing_part)
        if rec.is_clone:
            new_part_names.append(rec.part)

    # Capture originals that _rebuild_workbook_xml needs before mutating.
    orig_sheet_elements = [sheet.sheet_element for sheet in original_sheets]
    original_sheet_rids = {sheet.rid for sheet in original_sheets}
    reused_rids = {rec.rid for rec in output if not rec.is_clone}
    source_rel_types = {sheet.rid: sheet.rel_type for sheet in original_sheets}
    sheet_order = list(range(len(output)))

    _rebuild_workbook_xml(
        template.workbook_root, orig_sheet_elements, output, sheet_order
    )
    out_parts["xl/workbook.xml"] = _serialize_xml(
        template.workbook_root, template.parts["xl/workbook.xml"]
    )

    _rebuild_workbook_rels(
        template.workbook_rels_root,
        original_sheet_rids,
        reused_rids,
        output,
        source_rel_types,
    )
    out_parts["xl/_rels/workbook.xml.rels"] = _serialize_xml(
        template.workbook_rels_root, template.parts["xl/_rels/workbook.xml.rels"]
    )

    _rebuild_content_types(
        template.content_types_root,
        removed_parts,
        template.content_types,
        output,
    )
    out_parts["[Content_Types].xml"] = _serialize_xml(
        template.content_types_root, template.parts["[Content_Types].xml"]
    )

    # Write the package preserving original entries and order; deterministic
    # timestamps for newly created parts make repeated builds byte-identical.
    date_time = template.infos[0].date_time if template.infos else (1980, 1, 1, 0, 0, 0)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for info in template.infos:
            if info.filename in out_parts:
                archive.writestr(info, out_parts[info.filename])
        for name in new_part_names:
            archive.writestr(_new_zipinfo(name, date_time), out_parts[name])
    return buffer.getvalue()


def export_filename(state: Any) -> str:
    state = normalize_state(state)
    ship = re.sub(
        r"[^0-9A-Za-z\u4e00-\u9fff_-]+", "_", state["ship"].get("name", "")
    ).strip("_")
    base = f"OM35_工时检查_{state['year']}-{state['month']:02d}"
    if ship:
        base += f"_{ship[:24]}"
    return base + ".xlsx"
