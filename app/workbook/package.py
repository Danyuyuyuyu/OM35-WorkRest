"""Shared XML, cell, ZIP and relationship operations for the OM 35 package."""
from __future__ import annotations

import copy
import io
import posixpath
import re
import threading
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass


NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
NS_XML = "http://www.w3.org/XML/1998/namespace"

_NS_LOCK = threading.Lock()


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


def _new_zipinfo(name: str, date_time: tuple[int, int, int, int, int, int]) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=date_time)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o600 << 16
    return info


def _clone_sheet_rels(
    rels_bytes: bytes,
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
) -> None:
    """Rewrite sheet list, local defined names and calculation settings."""
    sheets_el = wb_root.find(_m("sheets"))
    if sheets_el is None:
        raise WorkbookError("模板文件缺少 sheets 定义")

    # Group defined names by the template sheet they belong to.  Every clone
    # inherits its source sheet's names and points them at the new tab name.
    dn_el = wb_root.find(_m("definedNames"))
    global_names: list[ET.Element] = []
    names_by_source: dict[int, list[ET.Element]] = {}
    if dn_el is not None:
        for name_el in list(dn_el):
            local = name_el.get("localSheetId")
            try:
                local_index = int(local) if local is not None else None
            except ValueError:
                local_index = None
            if local_index is None:
                global_names.append(copy.deepcopy(name_el))
            else:
                names_by_source.setdefault(local_index, []).append(
                    copy.deepcopy(name_el)
                )

    for child in list(sheets_el):
        sheets_el.remove(child)
    for rec in output:
        element = copy.deepcopy(orig_sheet_elements[rec.source.original_index])
        element.set("name", rec.name)
        element.set("sheetId", rec.sheet_id)
        element.set("{" + NS_DOC_REL + "}id", rec.rid)
        element.attrib.pop("state", None)  # exported sheets stay visible
        sheets_el.append(element)

    # PAGE 1 is the first cover page and output index 1 is the first cloned
    # crew worksheet (also the only tabSelected sheet).
    for workbook_view in wb_root.iter(_m("workbookView")):
        workbook_view.set("activeTab", "1")

    if dn_el is not None:
        for child in list(dn_el):
            dn_el.remove(child)
        dn_el.text = None
        for name_el in global_names:
            dn_el.append(copy.deepcopy(name_el))
        for out_index, rec in enumerate(output):
            for template_name in names_by_source.get(
                rec.source.original_index, []
            ):
                clone = copy.deepcopy(template_name)
                clone.set("localSheetId", str(out_index))
                old_text = clone.text or ""
                if rec.name != rec.source.name and "!" in old_text:
                    suffix = old_text.split("!", 1)[1]
                    clone.text = (
                        "'" + rec.name.replace("'", "''") + "'!" + suffix
                    )
                dn_el.append(clone)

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
    output: list[_OutputSheet],
    source_rel_types: dict[str, str],
) -> None:
    keep_rids = {rec.rid for rec in output}
    existing_rids: set[str] = set()
    for rel in list(rels_root):
        if _local(rel.tag) != "Relationship":
            continue
        rid = rel.get("Id", "")
        if rid in original_sheet_rids and rid not in keep_rids:
            rels_root.remove(rel)
        else:
            existing_rids.add(rid)

    for rec in output:
        if rec.rid in existing_rids:
            continue
        rel_type = source_rel_types.get(rec.source.rid, "")
        if not rel_type:
            raise WorkbookError("模板缺少克隆工作表的关系类型定义")
        rel = ET.SubElement(rels_root, "{" + NS_PKG_REL + "}Relationship")
        rel.set("Id", rec.rid)
        rel.set("Type", rel_type)
        rel.set("Target", posixpath.relpath(rec.part, "xl"))
        existing_rids.add(rec.rid)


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
        new_parts: list[tuple[str, str]] = [
            (rec.part, original_content_types.get(rec.source.part, ""))
        ]
        if rec.drawing_part is not None:
            new_parts.append(
                (
                    rec.drawing_part,
                    original_content_types.get(rec.source.drawing_part or "", ""),
                )
            )
        for part, content_type in new_parts:
            part_name = "/" + part
            if part_name in existing:
                continue
            if not content_type:
                raise WorkbookError("模板缺少克隆部件的 ContentType 定义")
            override = ET.SubElement(ct_root, "{" + NS_CONTENT_TYPES + "}Override")
            override.set("PartName", part_name)
            override.set("ContentType", content_type)
            existing.add(part_name)
