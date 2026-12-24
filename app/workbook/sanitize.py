"""Remove example identities from exported and distributed workbooks."""
from __future__ import annotations

import io
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from .package import (
    WorkbookError, _TemplatePackage, _cell_map, _cell_text, _labeled_prefix, _m,
    _require_cell, _serialize_xml, _set_blank, _set_inline_string,
)
from .template import _read_shared_strings, _read_template


def _purge_personal_data(template: _TemplatePackage) -> None:
    """Remove example headers, metadata and orphan strings before cloning.

    Keep shared rich text and its formatting. Renumber only references to
    retained items, in original SST order. Operate on the in-memory package.
    """
    parts = template.parts
    roots = {sheet.part: ET.fromstring(parts[sheet.part]) for sheet in template.sheets}
    header = _cell_map(roots[template.sheets[0].part])
    for ref in ("B7", "X7", "AT7", "B8"):
        cell = _require_cell(header, ref)
        _set_inline_string(cell, _labeled_prefix(_cell_text(cell, template.shared_strings)))
    _set_blank(_require_cell(header, "AY42"))
    sst_name = "xl/sharedStrings.xml"
    sst = ET.fromstring(parts[sst_name])
    entries = sst.findall(_m("si"))
    references = []
    for root in roots.values():
        for cell in root.iter(_m("c")):
            if cell.get("t") != "s":
                continue
            value = cell.find(_m("v"))
            if value is None or not (value.text or "").isdigit() or int(value.text) >= len(entries):
                raise WorkbookError("模板共享字符串索引无效")
            references.append(value)
    used = sorted({int(v.text) for v in references})
    indices = {old: str(new) for new, old in enumerate(used)}
    for value in references:
        value.text = indices[int(value.text)]
    sst[:] = [entries[i] for i in used]
    # Optional totals from the three-sheet template become stale when
    # personnel sheets are cloned or a schedule is replaced by inline text.
    sst.attrib.pop("uniqueCount", None)
    sst.attrib.pop("count", None)
    parts[sst_name] = _serialize_xml(sst, parts[sst_name])
    template.shared_strings = _read_shared_strings(parts[sst_name])
    for part, root in roots.items():
        parts[part] = _serialize_xml(root, parts[part])
    if "docProps/core.xml" in parts:
        parts["docProps/core.xml"] = (
            b'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>'
        )


def sanitized_template(path: Path) -> bytes:
    """Prepare a standalone, anonymous template for the distribution."""
    template = _read_template(path)
    _purge_personal_data(template)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for info in template.infos:
            archive.writestr(info, template.parts[info.filename])
    return buf.getvalue()
