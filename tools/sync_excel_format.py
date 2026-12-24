"""Refresh the three-sheet OM35 template from a trusted Excel-native form.

Development only. Keep the app's existing package wiring, approved static
text and individual formulas. Never copy a roster, cached results, printer
driver data, calculation chain or document properties from the filled form.
"""
from __future__ import annotations

import argparse
import io
from pathlib import Path
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import workbook as wb  # noqa: E402
from app.workbook.package import _m  # noqa: E402

RID = "{" + wb.NS_DOC_REL + "}id"
IGNORABLE = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Ignorable"


def _native_xml(source, path):
    original = source.read(path)
    root = ET.fromstring(original)
    # Excel adds references to unused extension prefixes that ElementTree
    # drops when serializing. These pages have no corresponding extensions.
    root.attrib.pop(IGNORABLE, None)
    return original, root


def _styles(source, master):
    original, styles = _native_xml(source, "xl/styles.xml")
    dxfs = styles.find(_m("dxfs"))
    rules = list(master.iter(_m("cfRule")))
    if len(rules) != 375 or rules[0].findtext(_m("formula")) != '"X"':
        raise ValueError("请选择具有完整 X 条件格式的 MASTER 母版")
    # Use the original priority/stopIfTrue. Only renumber the dxf pointers.
    dxfs[:] = [dxfs[int(rule.attrib["dxfId"])] for rule in rules]
    dxfs.set("count", str(len(rules)))
    for i, rule in enumerate(rules):
        rule.set("dxfId", str(i))
    return wb._serialize_xml(styles, original)


def sync_format(source_path: Path, shell_path: Path) -> bytes:
    from openpyxl import load_workbook  # read shared formulas, never re-save

    template = wb._read_template(shell_path)
    wb._purge_personal_data(template)
    parts = template.parts
    book = load_workbook(source_path, read_only=True)
    try:
        if [book.sheetnames[i].strip() for i in (0, 1, -1)] != wb.TEMPLATE_SHEET_NAMES:
            raise ValueError("所选工作簿的首页、首位人员或尾页不符")
        formulas = {c.coordinate: c.value[1:] for row in book.worksheets[1]
                    for c in row if c.data_type == "f"}
        last = len(book.sheetnames)
    finally:
        book.close()

    with ZipFile(source_path) as source:
        sst = source.read("xl/sharedStrings.xml")
        strings = wb._read_shared_strings(sst)
        for sheet, number in zip(template.sheets, (1, 2, last)):
            old = wb._cell_map(ET.fromstring(parts[sheet.part]))
            original, page = _native_xml(source, f"xl/worksheets/sheet{number}.xml")
            cells = wb._cell_map(page)
            if number == 2:
                parts["xl/styles.xml"] = _styles(source, page)
                page.find(_m("sheetViews"))[0].set("tabSelected", "true")
                expected = {ref: c.findtext(_m("f")) for ref, c in old.items()
                            if c.find(_m("f")) is not None}
                if len(formulas) != 131 or formulas != expected:
                    raise ValueError("人员页公式与 OM35 母版不符")
            elif page.find(".//" + _m("f")) is not None:
                raise ValueError("首页和尾页不应包含公式")

            for ref, cell in cells.items():
                prior = old.get(ref)
                if number == 2 and ref in formulas:
                    wb._set_blank(cell)
                    ET.SubElement(cell, _m("f")).text = formulas[ref]
                elif number == 1 and ref in {"B7", "X7", "AT7", "B8"}:
                    wb._set_inline_string(cell, wb._cell_text(old[ref], template.shared_strings))
                elif prior is None or not len(prior):
                    wb._set_blank(cell)
                elif wb._cell_text(cell, strings) != wb._cell_text(prior, template.shared_strings):
                    raise ValueError(f"{sheet.name} {ref} 固定文字有变动，请人工核实")
            if any(ref not in cells and len(c) for ref, c in old.items()):
                raise ValueError(f"{sheet.name} 缺少原模板的固定内容")

            setup = page.find(_m("pageSetup"))
            setup.attrib.pop(RID, None)
            setup.set("fitToWidth", "1")
            drawing = page.find(_m("drawing"))
            if drawing is not None:
                drawing.set(RID, "rId1")
            parts[sheet.part] = wb._serialize_xml(page, original)

        parts["xl/sharedStrings.xml"] = sst
        template.shared_strings = strings
        for path in ("xl/theme/theme1.xml", "xl/media/image1.jpeg", "xl/drawings/drawing1.xml"):
            parts[path] = source.read(path)
        parts["xl/drawings/drawing15.xml"] = source.read(f"xl/drawings/drawing{last-1}.xml")

    wb._purge_personal_data(template)
    buf = io.BytesIO()
    with ZipFile(buf, "w") as result:
        for info in template.infos:
            result.writestr(info, parts[info.filename])
    return buf.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--shell", type=Path, default=wb.TEMPLATE_PATH)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("不能覆盖参考原件")
    args.output.write_bytes(sync_format(args.source, args.shell))
