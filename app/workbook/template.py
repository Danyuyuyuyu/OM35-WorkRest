"""Read and validate the controlled three-sheet template."""
from __future__ import annotations

import copy
import posixpath
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from .package import (
    NS_DOC_REL, WorkbookError, _TemplatePackage, _TemplateSheet, _local, _m, _rels_path_for,
    _resolve_target,
)


# The template is PAGE 1 + a single blank crew master + PAGE 3.  Names are
# checked explicitly so a stale multi-sheet template cannot be mis-exported.
MASTER_SHEET_NAME = "MASTER"
TEMPLATE_SHEET_NAMES = ["PAGE 1", MASTER_SHEET_NAME, "PAGE 3"]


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

    if [sheet.name for sheet in sheets] != list(TEMPLATE_SHEET_NAMES):
        raise WorkbookError(
            "模板工作表必须依次为 PAGE 1、MASTER、PAGE 3 三张表"
        )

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
