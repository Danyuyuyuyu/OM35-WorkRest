"""Assemble worksheets and package parts for one validated month."""
from __future__ import annotations

import calendar
import io
import re
import zipfile
from pathlib import Path

from .crew_sheet import _rewrite_crew_sheet
from .package import (
    WorkbookError, _OutputSheet, _clone_sheet_rels, _new_zipinfo, _rebuild_content_types,
    _rebuild_workbook_rels, _rebuild_workbook_xml, _rels_path_for, _serialize_xml,
)
from .page1 import _rewrite_page1
from .sanitize import _purge_personal_data
from .template import _read_template


_SHEET_PART_RE = re.compile(r"^xl/worksheets/sheet(\d+)\.xml$")
_DRAWING_PART_RE = re.compile(r"^xl/drawings/drawing(\d+)\.xml$")


def build_month(state: dict, template_path: Path) -> bytes:
    year = int(state["year"])
    month = int(state["month"])
    dim = calendar.monthrange(year, month)[1]
    crew_list = list(state["crew"])
    template = _read_template(template_path)
    _purge_personal_data(template)
    original_sheets = template.sheets
    page1, master, page3 = original_sheets
    targets = [str(person["sheet"]) for person in crew_list]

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

    output: list[_OutputSheet] = [
        _OutputSheet(
            name=page1.name,
            source=page1,
            part=page1.part,
            rels_part=page1.rels_part,
            drawing_part=page1.drawing_part,
            sheet_id=page1.sheet_id,
            rid=page1.rid,
        )
    ]

    # Every person, regardless of rank or roster size (1–80), gets a fresh
    # clone of the one blank MASTER sheet.  The template MASTER itself is never
    # emitted as a crew worksheet.
    for target in targets:
        while f"rId{next_rid_num}" in used_rids:
            next_rid_num += 1
        rid = f"rId{next_rid_num}"
        used_rids.add(rid)
        next_rid_num += 1
        sheet_part = f"xl/worksheets/sheet{next_sheet_num}.xml"
        next_sheet_num += 1
        rels_part = _rels_path_for(sheet_part) if master.rels_part is not None else None
        drawing_part: str | None = None
        if master.drawing_part is not None:
            drawing_part = f"xl/drawings/drawing{next_drawing_num}.xml"
            next_drawing_num += 1
        output.append(
            _OutputSheet(
                name=target,
                source=master,
                part=sheet_part,
                rels_part=rels_part,
                drawing_part=drawing_part,
                sheet_id=str(next_sheet_id),
                rid=rid,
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
        )
    )

    # The template MASTER (part, rels, drawing) is never emitted directly: its
    # content lives on only through the newly named clone parts.  PAGE 1 and
    # PAGE 3 keep their original parts and drawings.
    used_sheet_parts = {rec.part for rec in output}
    active_drawings = {rec.drawing_part for rec in output if rec.drawing_part}
    removed_parts: set[str] = set()
    for sheet in original_sheets:
        if sheet.part not in used_sheet_parts:
            removed_parts.add(sheet.part)
            if sheet.rels_part is not None:
                removed_parts.add(sheet.rels_part)
            if (
                sheet.drawing_part is not None
                and sheet.drawing_part not in active_drawings
            ):
                removed_parts.add(sheet.drawing_part)
                drawing_rels = _rels_path_for(sheet.drawing_part)
                if drawing_rels in template.parts:
                    removed_parts.add(drawing_rels)

    out_parts: dict[str, bytes] = {
        name: data for name, data in template.parts.items() if name not in removed_parts
    }

    # PAGE 1 and PAGE 3 keep their original sheet part names.
    masters = [p["name"] for p in crew_list if p["rank"].upper() == "MASTER"]
    out_parts[page1.part] = _rewrite_page1(
        template.parts[page1.part],
        state["ship"],
        state["page1"],
        masters[0] if len(masters) == 1 else "",
        template.shared_strings,
    )

    new_part_names: list[str] = []
    for out_index, (rec, person) in enumerate(
        zip(output[1:-1], crew_list), start=1
    ):
        out_parts[rec.part] = _rewrite_crew_sheet(
            template.parts[master.part],
            person,
            state,
            dim,
            tab_selected=(out_index == 1),
        )
        if rec.rels_part is not None:
            assert master.rels_part is not None
            source_rels = template.parts.get(master.rels_part)
            if source_rels is None:
                raise WorkbookError("模板缺少母版工作表的绘图关系文件")
            out_parts[rec.rels_part] = _clone_sheet_rels(
                source_rels,
                rec.part,
                rec.drawing_part,
            )
            new_part_names.append(rec.rels_part)
        if rec.drawing_part is not None:
            assert master.drawing_part is not None
            out_parts[rec.drawing_part] = template.parts[master.drawing_part]
            new_part_names.append(rec.drawing_part)
        new_part_names.append(rec.part)

    # Capture originals that _rebuild_workbook_xml needs before mutating.
    orig_sheet_elements = [sheet.sheet_element for sheet in original_sheets]
    original_sheet_rids = {sheet.rid for sheet in original_sheets}
    source_rel_types = {sheet.rid: sheet.rel_type for sheet in original_sheets}

    _rebuild_workbook_xml(template.workbook_root, orig_sheet_elements, output)
    out_parts["xl/workbook.xml"] = _serialize_xml(
        template.workbook_root, template.parts["xl/workbook.xml"]
    )

    _rebuild_workbook_rels(
        template.workbook_rels_root,
        original_sheet_rids,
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


def month_filename(state: dict) -> str:
    ship = re.sub(
        r"[^0-9A-Za-z\u4e00-\u9fff_-]+", "_", state["ship"].get("name", "")
    ).strip("_")
    base = f"OM35_工时检查_{state['year']}-{state['month']:02d}"
    if ship:
        base += f"_{ship[:24]}"
    return base + ".xlsx"
