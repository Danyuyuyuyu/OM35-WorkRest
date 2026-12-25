"""Fidelity, dynamic-roster and data tests for the OM 35 workbook export.

The assertions deliberately mix raw OOXML comparisons (zip bytes and
ElementTree structure) with read-only openpyxl round-trips.  The exporter must
be a byte-preserving OOXML editor, so comparing only openpyxl values would
miss lost protection, conditional formatting, drawings or print settings.
"""
from __future__ import annotations

import copy
import hashlib
import io
import posixpath
import re
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest import mock

from openpyxl import load_workbook

from tests.testdata import load_sample
from app import checker, workbook
from app.checker import ValidationError
from app.page1 import default_page1

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "app" / "assets" / "template.xlsx"
TEMPLATE_SHA256 = "8400eb5583cdab7d70edcd1b4986c95d89a814b03d58106eee1dce927a9699a3"

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_XML = "http://www.w3.org/XML/1998/namespace"

TEMPLATE_SHEET_NAMES = ["PAGE 1", "MASTER", "PAGE 3"]
TEMPLATE_MASTER_PART = "xl/worksheets/sheet2.xml"
TEMPLATE_MASTER_DRAWING = "xl/drawings/drawing1.xml"
TEMPLATE_REMOVED_PARTS = {
    TEMPLATE_MASTER_PART,
    "xl/worksheets/_rels/sheet2.xml.rels",
    TEMPLATE_MASTER_DRAWING,
}
MASTER_CF_RULES = 375
MASTER_CF_BLOCKS = 78
MASTER_GRID_STYLE = "154"
MASTER_GRID_BORDER = "21"
# The six cells that used to differ between MASTER and the old CO/2O/JO
# worksheets. They now all carry the same bordered, centred X-highlight style.
FORMERLY_CLIPPED_CELLS = ("AD34", "V30", "Q20", "AG23", "AH23", "AI23")
HEADER_TARGETS = {"B5", "Q5", "AA5", "AM5", "BA5", "BC5"}
SHIP_TARGETS = {"B7", "X7", "AT7"}
PAGE1_PREFIX = {
    "B7": "Name of Ship :" + " " * 19,
    "X7": "IMO Number:" + " " * 17,
    "AT7": "Flag of Ship:" + " " * 13,
}
# openpyxl normalizes the absolute-reference dollars away from these read-only
# properties (the raw OOXML refs remain '$A$1:$BC$53' / '$1:$28').
PRINT_AREA = "A1:BC53"
PRINT_TITLES = "1:28"


def m(tag):
    return "{" + NS_MAIN + "}" + tag


def local(tag):
    return tag.rsplit("}", 1)[-1]


def blank_marks():
    return ["0" * 48 for _ in range(31)]


def make_person(sheet, *, rank="AB", name="AB SAILOR", watchkeeper=False,
                marks=None, remarks=None):
    return {
        "sheet": sheet,
        "rank": rank,
        "name": name,
        "watchkeeper": watchkeeper,
        "marks": copy.deepcopy(marks) if marks is not None else blank_marks(),
        "remarks": copy.deepcopy(remarks) if remarks is not None else {},
    }


def make_state(*, ship=None, year=2026, month=11, crew=None):
    return {
        "ship": ship or {"name": "TEST VESSEL", "imo": "1234567", "flag": "PANAMA"},
        "year": year,
        "month": month,
        "crew": crew if crew is not None else [make_person("ONE")],
    }


def sample_state():
    return copy.deepcopy(load_sample())


def build_package(state):
    raw = workbook.build_workbook(state)
    return raw, zipfile.ZipFile(io.BytesIO(raw))


def parse_xml(package, part):
    return ET.fromstring(package.read(part))


def resolve_target(target, base):
    if target.startswith("/"):
        return posixpath.normpath(target.lstrip("/"))
    return posixpath.normpath(posixpath.join(base, target))


def rels_path_for(part):
    directory, name = posixpath.split(part)
    return posixpath.join(directory, "_rels", name + ".rels")


def workbook_sheets(package):
    root = parse_xml(package, "xl/workbook.xml")
    rels = {
        rel.get("Id"): rel
        for rel in parse_xml(package, "xl/_rels/workbook.xml.rels")
    }
    records = []
    for element in root.find(m("sheets")):
        rid = element.get("{" + NS_DOC_REL + "}id")
        rel = rels[rid]
        records.append(
            {
                "name": element.get("name"),
                "sheetId": element.get("sheetId"),
                "rid": rid,
                "part": resolve_target(rel.get("Target", ""), "xl"),
            }
        )
    return records


def find_sheet(package, name):
    for record in workbook_sheets(package):
        if record["name"] == name:
            return record
    raise AssertionError("worksheet not found: " + repr(name))


def defined_names(package):
    root = parse_xml(package, "xl/workbook.xml")
    container = root.find(m("definedNames"))
    if container is None:
        return []
    records = []
    for element in container:
        local_index = element.get("localSheetId")
        records.append(
            {
                "name": element.get("name"),
                "local": int(local_index) if local_index is not None else None,
                "text": element.text or "",
            }
        )
    return records


def selection_info(package):
    workbook_root = parse_xml(package, "xl/workbook.xml")
    active = [view.get("activeTab") for view in workbook_root.iter(m("workbookView"))]
    selected = []
    for record in workbook_sheets(package):
        root = parse_xml(package, record["part"])
        for view in root.iter(m("sheetView")):
            if view.get("tabSelected") in ("true", "1"):
                selected.append(record["name"])
            break
    return active, selected


def related_parts(package, record):
    result = {record["part"]}
    rels_part = rels_path_for(record["part"])
    names = set(package.namelist())
    if rels_part not in names:
        return result
    result.add(rels_part)
    for rel in parse_xml(package, rels_part):
        if local(rel.tag) != "Relationship" or rel.get("TargetMode") == "External":
            continue
        target = resolve_target(
            rel.get("Target", ""), posixpath.dirname(record["part"])
        )
        result.add(target)
        drawing_rels = rels_path_for(target)
        if drawing_rels in names:
            result.add(drawing_rels)
    return result


def drawing_part_for_sheet(package, record):
    rels_part = rels_path_for(record["part"])
    if rels_part not in package.namelist():
        return None
    for rel in parse_xml(package, rels_part):
        if rel.get("Type", "").endswith("/drawing") and rel.get("TargetMode") != "External":
            return resolve_target(rel.get("Target", ""), posixpath.dirname(record["part"]))
    return None


def canonical(element):
    text = element.text
    if text is not None and not text.strip():
        text = None
    return (
        element.tag,
        tuple(sorted(element.attrib.items())),
        text,
        tuple(canonical(child) for child in element),
    )


def cell_map(root):
    return {cell.get("r"): cell for cell in root.iter(m("c"))}


def formula_cells(root):
    return {
        ref: cell
        for ref, cell in cell_map(root).items()
        if cell.find(m("f")) is not None
    }


def expected_formula(ref, text, person):
    """Read the original seven-day range instead of guessing from row number."""
    start, end = person.get("startDay", 1), person.get("endDay", 30)
    if ref.startswith("AZ"):
        day = int(ref[2:]) - 7
        if start <= day <= end and person["marks"][day-1] == "0" * 48:
            return f"COUNTBLANK(C{day+7}:AX{day+7})/2"
    if ref.startswith("BB"):
        day = int(ref[2:]) - 7
        first, last = map(int, re.findall(r"COUNTBLANK\(C(\d+):AX(\d+)\)", text)[-1])
        if start <= day <= end and last - 7 > end:
            # All sample tours have at least 14 days.
            return f'IF(COUNT(AZ{day+1}:AZ{day+7})=7,SUM(AZ{day+1}:AZ{day+7}),"")'
        if start <= day <= end and "0"*48 in person["marks"][first-8:last-7]:
            return f"SUM(AZ{first}:AZ{last})"
    return text


def formula_texts(root):
    return [
        (cell.get("r"), cell.find(m("f")).text)
        for cell in root.iter(m("c"))
        if cell.find(m("f")) is not None
    ]


def column_number(letters):
    number = 0
    for letter in letters:
        number = number * 26 + ord(letter) - 64
    return number


def is_managed_data_cell(ref):
    match = re.fullmatch(r"([A-Z]+)(\d+)", ref)
    if match is None:
        return False
    row = int(match.group(2))
    column = column_number(match.group(1))
    return 8 <= row <= 39 and (column == 1 or 3 <= column <= 50 or column == 55)


def print_range(ws):
    return str(ws.print_area).split("!")[-1].replace("$", "")


def title_rows(ws):
    return str(ws.print_title_rows).split("!")[-1].replace("$", "")


def clone_identity(index):
    """Return the allocated parts/ids for the 1-based *index*-th crew clone."""
    return {
        "part": f"xl/worksheets/sheet{16 + index}.xml",
        "rels": f"xl/worksheets/_rels/sheet{16 + index}.xml.rels",
        "drawing": f"xl/drawings/drawing{15 + index}.xml",
        "rid": f"rId{19 + index}",
        "sheetId": str(16 + index),
    }


def clone_parts(count):
    """All newly written parts for *count* crew cloned from MASTER."""
    names = set()
    for index in range(1, count + 1):
        identity = clone_identity(index)
        names.update((identity["part"], identity["rels"], identity["drawing"]))
    return names


def expected_export_parts(template_names, crew_count):
    return (set(template_names) - TEMPLATE_REMOVED_PARTS) | clone_parts(crew_count)


def assert_package_consistent(case, package):
    """Independent package-level integrity checks (relationships + CT + names)."""
    names = package.namelist()
    parts = set(names)
    case.assertIsNone(package.testzip())
    case.assertEqual(len(names), len(parts), "duplicate zip entry names")

    content_types = parse_xml(package, "[Content_Types].xml")
    overrides = {}
    defaults = {}
    for element in content_types:
        if local(element.tag) == "Override":
            overrides[element.get("PartName", "").lstrip("/")] = element.get(
                "ContentType", ""
            )
        elif local(element.tag) == "Default":
            defaults[element.get("Extension", "").lower()] = element.get(
                "ContentType", ""
            )
    for part_name, content_type in overrides.items():
        case.assertIn(part_name, parts, "dangling content-type " + part_name)
        case.assertTrue(content_type, "empty content-type for " + part_name)
    for name in names:
        if name == "[Content_Types].xml":
            continue
        extension = name.rsplit(".", 1)[-1].lower()
        case.assertTrue(
            name in overrides or extension in defaults,
            "missing content type for " + name,
        )

    # Every relationship target must exist (no dangling sheet/drawing/image).
    for name in names:
        if not name.endswith(".rels"):
            continue
        directory = posixpath.dirname(name)
        base = (
            posixpath.dirname(directory)
            if posixpath.basename(directory) == "_rels"
            else directory
        )
        for rel in parse_xml(package, name):
            if local(rel.tag) != "Relationship" or rel.get("TargetMode") == "External":
                continue
            target = resolve_target(rel.get("Target", ""), base)
            case.assertIn(target, parts, name + " -> " + rel.get("Target", ""))

    workbook_root = parse_xml(package, "xl/workbook.xml")
    wb_rels = {
        rel.get("Id"): rel
        for rel in parse_xml(package, "xl/_rels/workbook.xml.rels")
    }
    sheet_elements = list(workbook_root.find(m("sheets")))
    case.assertGreaterEqual(len(sheet_elements), 3)
    for sheet in sheet_elements:
        rid = sheet.get("{" + NS_DOC_REL + "}id")
        case.assertIn(rid, wb_rels)
        case.assertTrue(wb_rels[rid].get("Type", "").endswith("/worksheet"))
    sheet_targets = {
        resolve_target(rel.get("Target", ""), "xl")
        for rel in wb_rels.values()
        if rel.get("Type", "").endswith("/worksheet")
    }
    actual_sheet_parts = {
        part for part in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", part)
    }
    case.assertEqual(actual_sheet_parts, sheet_targets)
    for sheet_part in actual_sheet_parts:
        case.assertIn(sheet_part, overrides)

    drawing_parts = {
        part for part in names if re.fullmatch(r"xl/drawings/drawing\d+\.xml", part)
    }
    referenced_drawings = set()
    for name in names:
        if not name.endswith(".rels"):
            continue
        directory = posixpath.dirname(name)
        base = (
            posixpath.dirname(directory)
            if posixpath.basename(directory) == "_rels"
            else directory
        )
        for rel in parse_xml(package, name):
            if local(rel.tag) == "Relationship" and rel.get("Type", "").endswith("/drawing"):
                referenced_drawings.add(resolve_target(rel.get("Target", ""), base))
    case.assertEqual(drawing_parts, referenced_drawings)
    for drawing_part in drawing_parts:
        case.assertIn(drawing_part, overrides)

    names_list = defined_names(package)
    case.assertEqual(len(names_list), 3 * len(sheet_elements))
    indices = set()
    sheet_names = [element.get("name") for element in sheet_elements]
    for record in names_list:
        index = record["local"]
        case.assertIsNotNone(index)
        case.assertGreaterEqual(index, 0)
        case.assertLess(index, len(sheet_names))
        indices.add(index)
        prefix, separator, ref = record["text"].rpartition("!")
        case.assertEqual(separator, "!", record["text"])
        if prefix.startswith("'") and prefix.endswith("'"):
            prefix = prefix[1:-1].replace("''", "'")
        case.assertEqual(prefix, sheet_names[index], record["text"])
        if record["name"] in ("_xlnm.Print_Area", "_xlnm.Print_Titles"):
            # Print areas vary by template sheet (PAGE 1/PAGE 3 are larger),
            # so only require a non-empty absolute reference here.
            case.assertTrue(ref.startswith("$"), record["text"])
        elif record["name"] == "OLE_LINK1":
            # PAGE 1's legacy OLE link points at B2; all other template sheets
            # use D2. Both are original template quirks and are preserved.
            case.assertEqual(ref, "$B$2" if index == 0 else "$D$2")
    case.assertEqual(indices, set(range(len(sheet_names))))


class TemplateContractTests(unittest.TestCase):
    def test_template_contains_only_page1_blank_master_and_page3(self):
        template_bytes = TEMPLATE.read_bytes()
        with zipfile.ZipFile(io.BytesIO(template_bytes)) as tpl:
            self.assertIsNone(tpl.testzip())
            self.assertEqual(len(tpl.namelist()), 18)
            records = workbook_sheets(tpl)
            self.assertEqual([record["name"] for record in records], TEMPLATE_SHEET_NAMES)
            self.assertEqual(
                [record["part"] for record in records],
                ["xl/worksheets/sheet1.xml", TEMPLATE_MASTER_PART, "xl/worksheets/sheet16.xml"],
            )

            styles = parse_xml(tpl, "xl/styles.xml")
            dxfs = styles.find(m("dxfs"))
            self.assertEqual(dxfs.get("count"), str(MASTER_CF_RULES))
            self.assertEqual(len(dxfs), MASTER_CF_RULES)

            master_root = parse_xml(tpl, TEMPLATE_MASTER_PART)
            cf_blocks = master_root.findall(m("conditionalFormatting"))
            self.assertEqual(len(cf_blocks), MASTER_CF_RULES)
            rules = [rule for block in cf_blocks for rule in block.findall(m("cfRule"))]
            self.assertEqual(len(rules), MASTER_CF_RULES)
            self.assertEqual({int(rule.get("dxfId")) for rule in rules}, set(range(MASTER_CF_RULES)))
            self.assertEqual(len({rule.get("dxfId") for rule in rules}), MASTER_CF_RULES)
            self.assertEqual(len({rule.get("priority") for rule in rules}), MASTER_CF_RULES)
            for other in ("xl/worksheets/sheet1.xml", "xl/worksheets/sheet16.xml"):
                self.assertEqual(parse_xml(tpl, other).findall(m("conditionalFormatting")), [])

            cells = cell_map(master_root)
            for ref in sorted(HEADER_TARGETS):
                self.assertEqual(len(cells[ref]), 0, ref)
                self.assertNotIn("t", cells[ref].attrib, ref)
            grid_refs = []
            for row in range(8, 40):
                grid_refs.append(f"A{row}")
                for column in range(3, 51):
                    letters = ""
                    number = column
                    while number:
                        number, remainder = divmod(number - 1, 26)
                        letters = chr(65 + remainder) + letters
                    grid_refs.append(letters + str(row))
                grid_refs.append(f"BC{row}")
            self.assertEqual(len(grid_refs), 32 * 50)
            for ref in grid_refs:
                cell = cells[ref]
                self.assertEqual(len(cell), 0, ref)
                self.assertNotIn("t", cell.attrib, ref)

            formulas = formula_cells(master_root)
            self.assertEqual(len(formulas), 131)
            self.assertTrue(all(cell.find(m("v")) is None for cell in formulas.values()))

        wb = load_workbook(io.BytesIO(template_bytes))
        wb_values = load_workbook(io.BytesIO(template_bytes), data_only=True)
        try:
            self.assertEqual(wb.sheetnames, TEMPLATE_SHEET_NAMES)
            self.assertTrue(all(ws.sheet_state == "visible" for ws in wb.worksheets))
            self.assertEqual(len(wb["MASTER"].merged_cells.ranges), 65)
            self.assertTrue(wb["MASTER"].protection.sheet)
            self.assertEqual(print_range(wb["MASTER"]), PRINT_AREA)
            self.assertEqual(title_rows(wb["MASTER"]), PRINT_TITLES)
            self.assertEqual(len(wb["MASTER"]._images), 0)
            self.assertEqual(len(wb["PAGE 3"]._images), 1)
            master_values = wb_values["MASTER"]
            for ref in ("B5", "Q5", "AA5", "AM5", "BA5", "BC5", "A8", "C8", "AX8", "BC8", "A39", "C39", "AX39", "BC39"):
                self.assertIsNone(master_values[ref].value, ref)
            self.assertIsNone(master_values["AY8"].value)
            self.assertIsNone(master_values["AY40"].value)
            self.assertEqual(wb["MASTER"]["AY40"].value, "=SUM(AY8:AY39)")
        finally:
            wb.close()
            wb_values.close()

    def test_master_grid_uses_complete_bordered_x_highlight_style(self):
        with zipfile.ZipFile(TEMPLATE) as tpl:
            styles = parse_xml(tpl, "xl/styles.xml")
            dxfs = styles.find(m("dxfs"))
            dxf0 = dxfs[0]
            self.assertIsNotNone(dxf0.find(m("font")).find(m("b")))
            self.assertEqual(dxf0.find(m("font")).find(m("i")).get("val"), "0")
            self.assertEqual(dxf0.find(m("font")).find(m("color")).get("rgb"), "FF0000CC")
            dxf1 = dxfs[1]
            self.assertEqual(dxf1.find(m("font")).find(m("color")).get("rgb"), "FFFF0000")
            self.assertEqual(dxf1.find(m("fill")).find(m("patternFill")).find(m("bgColor")).get("rgb"), "FFFFFF00")

            xfs = styles.find(m("cellXfs"))
            xf = xfs[int(MASTER_GRID_STYLE)]
            self.assertEqual(xf.get("borderId"), MASTER_GRID_BORDER)
            self.assertEqual(xf.get("applyBorder"), "1")
            self.assertEqual(xf.get("applyAlignment"), "1")
            self.assertEqual(xf.find(m("alignment")).get("horizontal"), "center")
            border = styles.find(m("borders"))[int(MASTER_GRID_BORDER)]
            for side in ("left", "right", "top", "bottom"):
                self.assertEqual(border.find(m(side)).get("style"), "thin", side)

            master_root = parse_xml(tpl, TEMPLATE_MASTER_PART)
            cells = cell_map(master_root)
            self.assertEqual(len(cells), 2_142)
            for row in range(8, 40):
                for column in range(3, 51):
                    letters = ""
                    number = column
                    while number:
                        number, remainder = divmod(number - 1, 26)
                        letters = chr(65 + remainder) + letters
                    self.assertEqual(cells[letters + str(row)].get("s"), MASTER_GRID_STYLE, f"{letters}{row}")
            for ref in FORMERLY_CLIPPED_CELLS:
                self.assertEqual(cells[ref].get("s"), MASTER_GRID_STYLE, ref)

            cf_blocks = master_root.findall(m("conditionalFormatting"))
            self.assertEqual(cf_blocks[0].get("sqref"), "C8:AX39")
            base_rule = cf_blocks[0].find(m("cfRule"))
            self.assertEqual(base_rule.get("type"), "cellIs")
            self.assertEqual(base_rule.get("operator"), "equal")
            self.assertEqual(base_rule.get("dxfId"), "0")
            self.assertEqual(base_rule.find(m("formula")).text, '"X"')
            # 373 X-equality rules and the two numeric threshold rules.
            self.assertEqual(sum(rule.get("type") == "cellIs" for block in cf_blocks for rule in block), 373)
            self.assertEqual(sum(rule.get("type") == "expression" for block in cf_blocks for rule in block), 2)


class SampleExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.template_bytes_before = TEMPLATE.read_bytes()
        cls.template_hash_before = hashlib.sha256(cls.template_bytes_before).hexdigest()
        cls.state = sample_state()
        cls.raw, cls.zip = build_package(cls.state)
        cls.template_zip = zipfile.ZipFile(io.BytesIO(workbook.sanitized_template(TEMPLATE)))
        cls.template_sheets = workbook_sheets(cls.template_zip)
        cls.output_sheets = workbook_sheets(cls.zip)
        cls.template_hash_after = hashlib.sha256(TEMPLATE.read_bytes()).hexdigest()
        cls.wb = load_workbook(io.BytesIO(cls.raw))
        cls.wb_values = load_workbook(io.BytesIO(cls.raw), data_only=True)
        cls.template_wb = load_workbook(io.BytesIO(cls.template_bytes_before))

    @classmethod
    def tearDownClass(cls):
        cls.zip.close()
        cls.template_zip.close()
        cls.wb.close()
        cls.wb_values.close()
        cls.template_wb.close()

    def test_template_is_untouched_and_hash_stable(self):
        self.assertEqual(self.template_hash_before, TEMPLATE_SHA256)
        self.assertEqual(self.template_hash_after, TEMPLATE_SHA256)
        self.assertEqual(hashlib.sha256(TEMPLATE.read_bytes()).hexdigest(), TEMPLATE_SHA256)

    def test_zip_integrity_order_and_only_expected_parts_change(self):
        self.assertTrue(self.raw.startswith(b"PK"))
        self.assertIsNone(self.zip.testzip())
        template_names = set(self.template_zip.namelist())
        output_names = set(self.zip.namelist())
        self.assertEqual(
            output_names,
            expected_export_parts(template_names, len(self.state["crew"])),
        )
        self.assertEqual(len(self.zip.namelist()), 57)
        # MASTER's own parts are never emitted; every crew has a fresh clone.
        self.assertFalse(TEMPLATE_REMOVED_PARTS & output_names)
        self.assertFalse(any("sheet2.xml" in name for name in output_names))
        self.assertLess(
            len(self.zip.namelist()),
            len(self.template_zip.namelist()) + len(clone_parts(14)),
        )
        changed = {
            name
            for name in template_names & output_names
            if self.template_zip.read(name) != self.zip.read(name)
        }
        expected = {
            "xl/workbook.xml",
            "xl/_rels/workbook.xml.rels",
            "[Content_Types].xml",
            "xl/worksheets/sheet1.xml",
        }
        self.assertEqual(changed, expected)
        # The whole package (drawings, media, styles, theme, PAGE3, etc.) is
        # preserved byte-for-byte unless it is one of the approved edits.
        self.assertEqual(self.zip.read("xl/worksheets/sheet16.xml"), self.template_zip.read("xl/worksheets/sheet16.xml"))
        self.assertEqual(self.zip.read("xl/media/image1.jpeg"), self.template_zip.read("xl/media/image1.jpeg"))
        self.assertEqual(self.zip.read("xl/drawings/drawing15.xml"), self.template_zip.read("xl/drawings/drawing15.xml"))
        self.assertEqual(self.zip.read("xl/styles.xml"), self.template_zip.read("xl/styles.xml"))
        self.assertEqual(self.zip.read("xl/sharedStrings.xml"), self.template_zip.read("xl/sharedStrings.xml"))
        self.assertEqual(self.zip.read("xl/theme/theme1.xml"), self.template_zip.read("xl/theme/theme1.xml"))

    def test_package_relationships_content_types_and_names_are_consistent(self):
        assert_package_consistent(self, self.zip)

    def test_sheet_order_names_and_selected_tab(self):
        expected = ["PAGE 1"] + [person["sheet"] for person in self.state["crew"]] + ["PAGE 3"]
        self.assertEqual(self.wb.sheetnames, expected)
        self.assertEqual([record["name"] for record in self.output_sheets], expected)
        self.assertEqual([record["name"] for record in self.template_sheets], TEMPLATE_SHEET_NAMES)
        active, selected = selection_info(self.zip)
        self.assertEqual(active, ["1"])
        self.assertEqual(selected, ["MASTER"])
        self.assertEqual(self.wb.active.title, "MASTER")

    def test_openpyxl_roundtrip_calculation_flags_and_no_stale_results(self):
        calculation = self.wb.calculation
        self.assertTrue(calculation.fullCalcOnLoad)
        self.assertEqual(calculation.calcMode, "auto")
        # Check all 131 cached results against the input grid, independently
        # of the exporter. The sample contains both partial and full tours.
        for person in self.state["crew"]:
            ws = self.wb_values[person["sheet"]]
            rest = {}
            totals = [0, 0, 0]
            for day in range(1, 33):
                row = day + 7
                if person["startDay"] <= day <= person["endDay"]:
                    marks = person["marks"][day-1]
                    rest[day] = marks.count("0") / 2
                    expected = [marks.count("X") / 2, rest[day], 24 - rest[day]]
                    totals = [v + w for v, w in zip(totals, expected)]
                else:
                    expected = [None] * 3
                self.assertEqual([ws.cell(row, c).value for c in (51, 52, 53)], expected)
            self.assertEqual([ws.cell(40, c).value for c in (51, 52, 53)], totals)
            for day in range(1, 33):
                first = day if day+6 <= person["endDay"] else day-6
                week = range(first, first + 7)
                expected = sum(rest[d] for d in week) if all(d in rest for d in week) else None
                self.assertEqual(ws.cell(day+7, 54).value, expected)
            self.assertEqual(self.wb[person["sheet"]]["AY8"].data_type, "f")
        self.assertEqual(len(self.wb.sheetnames), 16)

    def test_native_excel_layout_and_colors(self):
        ws = self.wb["MASTER"]
        self.assertEqual(ws.sheet_view.view, "pageLayout")
        self.assertFalse(ws.sheet_view.showGridLines)
        self.assertEqual(ws.page_setup.scale, 66)
        self.assertEqual(ws.page_margins.header, 0.3)
        self.assertEqual(ws.column_dimensions["E"].width, 2.85546875)
        self.assertEqual(ws.column_dimensions["BC"].width, 26.42578125)
        self.assertEqual(ws["A4"].font.name, "Tahoma")
        self.assertEqual(ws["A4"].font.sz, 18)
        self.assertTrue(ws["A4"].font.bold)
        self.assertEqual(ws["C8"].font.name, "Times New Roman")
        self.assertEqual(ws["C8"].font.sz, 10)
        self.assertTrue(ws["BB7"].alignment.wrap_text)
        self.assertEqual(ws["AY8"].number_format, "0.0_ ")
        self.assertEqual(ws["AZ8"].number_format, "0.0_ ")
        self.assertEqual(ws["C7"].number_format, "h:mm")
        self.assertEqual(ws["BA5"].number_format, "mm-dd-yy")
        data = workbook.build_workbook(dict(self.state, crew=self.state["crew"][:1]))
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            styles = parse_xml(package, "xl/styles.xml")
            dxfs = styles.find(m("dxfs"))
            sheet = parse_xml(package, find_sheet(package, "MASTER")["part"])
            rules = list(sheet.iter(m("cfRule")))
            self.assertEqual(len(rules), 375)
            for rule in rules:
                dxf = dxfs[int(rule.get("dxfId"))]
                font = dxf.find(m("font"))
                self.assertEqual(rule.get("stopIfTrue"), "1")
                if rule.get("type") == "cellIs":
                    self.assertEqual(font.find(m("color")).get("rgb"), "FF0000CC")
                    self.assertIsNotNone(font.find(m("b")))
                    self.assertEqual(font.find(m("name")).get("val"), "新細明體")
                else:
                    self.assertEqual(font.find(m("color")).get("rgb"), "FFFF0000")
                    self.assertEqual(dxf.find(".//"+m("bgColor")).get("rgb"), "FFFFFF00")

    def test_every_crew_header_field_for_sample(self):
        ship = self.state["ship"]
        for person in self.state["crew"]:
            with self.subTest(sheet=person["sheet"]):
                ws = self.wb[person["sheet"]]
                self.assertEqual(ws["B5"].value, " " + ship["name"])
                self.assertEqual(ws["Q5"].value, 9000001)
                self.assertIsInstance(ws["Q5"].value, int)
                self.assertEqual(ws["AA5"].value, person["rank"])
                self.assertEqual(ws["AM5"].value, person["name"])
                self.assertEqual(ws["BA5"].value, f"{person['endDay']:02d}/11/2026")
                self.assertEqual(
                    ws["BC5"].value,
                    "WatchKeeper       " + ("Y" if person["watchkeeper"] else "N"),
                )
                self.assertEqual(ws["A40"].value, "TOTAL")

    def test_sample_marks_dates_and_remarks_cover_every_day(self):
        for person in self.state["crew"]:
            ws = self.wb[person["sheet"]]
            for day in range(1, 31):
                row = day + 7
                self.assertEqual(ws.cell(row, 1).value, day if person["startDay"] <= day <= person["endDay"] else None, f"{person['sheet']} day {day}")
                expected_marks = person["marks"][day - 1]
                for offset, char in enumerate(expected_marks):
                    actual = ws.cell(row, 3 + offset).value
                    if char in ("V", "X"):
                        self.assertEqual(actual, char, f"{person['sheet']} day {day} slot {offset}")
                    else:
                        self.assertIsNone(actual, f"{person['sheet']} day {day} slot {offset}")
                self.assertEqual(
                    ws.cell(row, 55).value,
                    person["remarks"].get(str(day)),
                    f"{person['sheet']} day {day} remark",
                )
            for row in (38, 39):
                self.assertIsNone(ws.cell(row, 1).value)
                self.assertIsNone(ws.cell(row, 55).value)
                for column in range(3, 51):
                    self.assertIsNone(ws.cell(row, column).value)

    def test_131_formulas_preserved_with_partial_week_guard_and_cache(self):
        tpl_root = parse_xml(self.template_zip, TEMPLATE_MASTER_PART)
        tpl_formulas = formula_cells(tpl_root)
        self.assertEqual(len(tpl_formulas), 131)
        for person in self.state["crew"]:
            out_root = parse_xml(self.zip, find_sheet(self.zip, person["sheet"])["part"])
            out_formulas = formula_cells(out_root)
            self.assertEqual(len(out_formulas), 131, person["sheet"])
            self.assertEqual(set(tpl_formulas), set(out_formulas))
            tpl_cells = cell_map(tpl_root)
            out_cells = cell_map(out_root)
            for ref, tpl_cell in tpl_formulas.items():
                with self.subTest(sheet=person["sheet"], cell=ref):
                    tpl_f = tpl_cell.find(m("f"))
                    out_cell = out_formulas[ref]
                    out_f = out_cell.find(m("f"))
                    self.assertEqual(out_f.text, expected_formula(ref, tpl_f.text, person))
                    self.assertEqual(out_f.attrib, tpl_f.attrib)
                    self.assertEqual(out_cell.get("s"), tpl_cell.get("s"))
                    self.assertIsNotNone(out_cell.find(m("v")))
                    self.assertEqual([local(child.tag) for child in out_cell], ["f", "v"])
        # Explicit contract for the template formula quirks that are preserved
        # (not rewritten): blank guard, 7-day windows and TOTAL sums.
        master = parse_xml(self.zip, find_sheet(self.zip, "MASTER")["part"])
        formulas = {cell.get("r"): cell.find(m("f")).text for cell in master.iter(m("c")) if cell.find(m("f")) is not None}
        self.assertEqual(formulas["AY8"], 'IF(COUNTBLANK(C8:AX8)=48,"",COUNTIF(C8:AX8,"X")/2)')
        self.assertEqual(formulas["AZ8"], 'IF(COUNTBLANK(C8:AX8)=48,"",COUNTBLANK(C8:AX8)/2)')
        self.assertEqual(formulas["BA8"], 'IF(COUNTBLANK(C8:AX8)=48,"",(48-COUNTBLANK(C8:AX8))/2)')
        self.assertEqual(formulas["BB8"], 'IF(COUNTBLANK(C8:AX8)=48,"",COUNTBLANK(C8:AX14)/2)')
        self.assertEqual(formulas["BB31"], 'IF(COUNTBLANK(C31:AX31)=48,"",COUNTBLANK(C31:AX37)/2)')
        self.assertEqual(formulas["BB32"], 'IF(COUNT(AZ26:AZ32)=7,SUM(AZ26:AZ32),"")')
        self.assertEqual(formulas["BB38"], 'IF(COUNTBLANK(C38:AX38)=48,"",COUNTBLANK(C32:AX38)/2)')
        self.assertEqual(formulas["BB39"], 'IF(COUNTBLANK(C39:AX39)=48,"",COUNTBLANK(C33:AX39)/2)')
        self.assertNotIn("BB40", formulas)
        self.assertEqual(formulas["AY40"], "SUM(AY8:AY39)")
        self.assertEqual(formulas["AZ40"], "SUM(AZ8:AZ39)")
        self.assertEqual(formulas["BA40"], "SUM(BA8:BA38)")

    def test_sheet_structure_and_non_approved_cells_match_template(self):
        tpl_root = parse_xml(self.template_zip, TEMPLATE_MASTER_PART)
        tpl_top = [
            (local(el.tag), canonical(el))
            for el in tpl_root
            if local(el.tag) not in ("sheetData", "sheetViews")
        ]
        tpl_rows = {row.get("r"): row for row in tpl_root.find(m("sheetData"))}
        tpl_cells = cell_map(tpl_root)
        tpl_formula_refs = set(formula_cells(tpl_root))
        for person in self.state["crew"]:
            out_root = parse_xml(self.zip, find_sheet(self.zip, person["sheet"])["part"])
            # Every structural element (protection, views, columns, merges,
            # conditional formatting, margins, page setup, drawing, etc.) is
            # inherited from MASTER; sheetViews differ only in tabSelected,
            # which the selection tests cover separately.
            out_top = [
                (local(el.tag), canonical(el))
                for el in out_root
                if local(el.tag) not in ("sheetData", "sheetViews")
            ]
            self.assertEqual(out_top, tpl_top, person["sheet"])
            out_rows = {row.get("r"): row for row in out_root.find(m("sheetData"))}
            self.assertEqual(set(out_rows), set(tpl_rows))
            for row_ref, tpl_row in tpl_rows.items():
                self.assertEqual(dict(out_rows[row_ref].attrib), dict(tpl_row.attrib), f"{person['sheet']} row {row_ref}")
            out_cells = cell_map(out_root)
            self.assertEqual(set(out_cells), set(tpl_cells), person["sheet"])
            for ref, tpl_cell in tpl_cells.items():
                out_cell = out_cells[ref]
                # Style and any non-type attributes survive on every changed cell.
                for attribute in (set(tpl_cell.attrib) | set(out_cell.attrib)) - {"t"}:
                    self.assertEqual(out_cell.get(attribute), tpl_cell.get(attribute), f"{person['sheet']} {ref} @{attribute}")
                if ref in tpl_formula_refs:
                    continue  # covered by the exact-formula test
                if ref in HEADER_TARGETS or is_managed_data_cell(ref):
                    continue  # covered by value tests
                self.assertEqual(canonical(out_cell), canonical(tpl_cell), f"{person['sheet']} {ref}")

    def test_cf_protection_print_merge_and_drawing_preserved(self):
        tpl_root = parse_xml(self.template_zip, TEMPLATE_MASTER_PART)
        tpl_cf = tpl_root.findall(m("conditionalFormatting"))
        self.assertEqual(len(tpl_cf), MASTER_CF_RULES)
        tpl_ws = self.template_wb["MASTER"]
        master_drawing_bytes = self.template_zip.read(TEMPLATE_MASTER_DRAWING)
        for person in self.state["crew"]:
            out_root = parse_xml(self.zip, find_sheet(self.zip, person["sheet"])["part"])
            with self.subTest(sheet=person["sheet"]):
                out_cf = out_root.findall(m("conditionalFormatting"))
                self.assertEqual(len(out_cf), MASTER_CF_RULES)
                self.assertEqual([canonical(el) for el in out_cf], [canonical(el) for el in tpl_cf])
                self.assertEqual(canonical(out_root.find(m("sheetProtection"))), canonical(tpl_root.find(m("sheetProtection"))))
                self.assertEqual(out_root.find(m("sheetProtection")).get("sheet"), "1")
                self.assertEqual(out_root.find(m("sheetProtection")).get("password"), "CE8B")
                self.assertEqual(canonical(out_root.find(m("pageSetup"))), canonical(tpl_root.find(m("pageSetup"))))
                self.assertEqual(canonical(out_root.find(m("pageMargins"))), canonical(tpl_root.find(m("pageMargins"))))
                self.assertIsNone(tpl_root.find(m("printOptions")))
                self.assertIsNone(out_root.find(m("printOptions")))
                self.assertEqual(canonical(out_root.find(m("mergeCells"))), canonical(tpl_root.find(m("mergeCells"))))
                self.assertEqual(canonical(out_root.find(m("drawing"))), canonical(tpl_root.find(m("drawing"))))
                drawing_part = drawing_part_for_sheet(self.zip, find_sheet(self.zip, person["sheet"]))
                self.assertIsNotNone(drawing_part)
                self.assertEqual(self.zip.read(drawing_part), master_drawing_bytes)
                ws = self.wb[person["sheet"]]
                self.assertTrue(ws.protection.sheet)
                self.assertEqual(len(ws.conditional_formatting), MASTER_CF_BLOCKS)
                self.assertEqual(len(ws.merged_cells.ranges), 65)
                self.assertEqual(print_range(ws), print_range(tpl_ws))
                self.assertEqual(title_rows(ws), title_rows(tpl_ws))
                for attribute in ("orientation", "paperSize", "fitToWidth", "fitToHeight"):
                    self.assertEqual(getattr(ws.page_setup, attribute), getattr(tpl_ws.page_setup, attribute), attribute)
        master_ws = self.wb["MASTER"]
        self.assertEqual(print_range(master_ws), PRINT_AREA)
        self.assertEqual(title_rows(master_ws), PRINT_TITLES)
        self.assertEqual(master_ws.page_setup.orientation, "landscape")
        self.assertEqual(master_ws.page_setup.paperSize, 9)
        self.assertEqual(master_ws.page_setup.fitToWidth, 1)
        self.assertEqual(master_ws.page_setup.fitToHeight, 0)

    def test_every_crew_uses_master_grid_style_and_full_x_highlight(self):
        for person in self.state["crew"]:
            with self.subTest(sheet=person["sheet"]):
                ws = self.wb[person["sheet"]]
                out_root = parse_xml(self.zip, find_sheet(self.zip, person["sheet"])["part"])
                cells = cell_map(out_root)
                for ref in FORMERLY_CLIPPED_CELLS:
                    cell = ws[ref]
                    self.assertEqual(cells[ref].get("s"), MASTER_GRID_STYLE, ref)
                    self.assertEqual(cell.border.left.style, "thin", ref)
                    self.assertEqual(cell.border.right.style, "thin", ref)
                    self.assertEqual(cell.border.top.style, "thin", ref)
                    self.assertEqual(cell.border.bottom.style, "thin", ref)
                    self.assertEqual(cell.alignment.horizontal, "center", ref)
                for row in range(8, 40):
                    for column in range(3, 51):
                        letters = ""
                        number = column
                        while number:
                            number, remainder = divmod(number - 1, 26)
                            letters = chr(65 + remainder) + letters
                        self.assertEqual(
                            cells[f"{letters}{row}"].get("s"),
                            MASTER_GRID_STYLE,
                            f"{person['sheet']} r{row}c{column}",
                        )
                base_rule = out_root.find(m("conditionalFormatting"))
                self.assertEqual(base_rule.get("sqref"), "C8:AX39")
                rule = base_rule.find(m("cfRule"))
                self.assertEqual(rule.get("type"), "cellIs")
                self.assertEqual(rule.get("operator"), "equal")
                self.assertEqual(rule.get("dxfId"), "0")
                self.assertEqual(rule.find(m("formula")).text, '"X"')

    def test_page1_and_page3_preserved_except_three_ship_cells(self):
        tpl_p1 = parse_xml(self.template_zip, "xl/worksheets/sheet1.xml")
        out_p1 = parse_xml(self.zip, "xl/worksheets/sheet1.xml")
        tpl_top = [(local(el.tag), canonical(el)) for el in tpl_p1 if local(el.tag) != "sheetData"]
        out_top = [(local(el.tag), canonical(el)) for el in out_p1 if local(el.tag) != "sheetData"]
        self.assertEqual(out_top, tpl_top)
        tpl_cells = cell_map(tpl_p1)
        out_cells = cell_map(out_p1)
        self.assertEqual(set(tpl_cells), set(out_cells))
        changed = {
            ref for ref, tpl_cell in tpl_cells.items()
            if canonical(tpl_cell) != canonical(out_cells[ref])
        }
        self.assertEqual(changed, SHIP_TARGETS | {"AY42"})
        p1 = self.wb["PAGE 1"]
        tpl_ws = self.template_wb["PAGE 1"]
        for ref, field in (("B7", "name"), ("X7", "imo"), ("AT7", "flag")):
            self.assertEqual(p1[ref].value, PAGE1_PREFIX[ref] + self.state["ship"][field])
        for row in tpl_ws.iter_rows():
            for cell in row:
                if cell.coordinate in SHIP_TARGETS | {"AY42","B8"}:
                    continue
                self.assertEqual(p1[cell.coordinate].value, cell.value, cell.coordinate)
        self.assertEqual(len(p1._images), 0)
        self.assertEqual(len(p1.merged_cells.ranges), len(tpl_ws.merged_cells.ranges))
        self.assertEqual(print_range(p1), print_range(tpl_ws))
        p3 = self.wb["PAGE 3"]
        tpl_p3 = self.template_wb["PAGE 3"]
        self.assertEqual(len(p3._images), 1)
        self.assertEqual(len(tpl_p3._images), 1)
        self.assertEqual(len(p3.merged_cells.ranges), len(tpl_p3.merged_cells.ranges))
        self.assertEqual(print_range(p3), print_range(tpl_p3))
        self.assertEqual(self.zip.read("xl/worksheets/sheet16.xml"), self.template_zip.read("xl/worksheets/sheet16.xml"))


class ContentAndDateTests(unittest.TestCase):
    def test_special_names_leap_february_long_remark_and_xml_escaping(self):
        names = [
            "CAPTAIN'S DECK",
            "海洋甲板部",
            "A" * 31,
            "NAME  TWO  SPACES",
            "MIXED Case",
        ]
        ship = {
            "name": 'M.V. <Ocean & "Star"> 测试',
            "imo": "001234567890123456789012",
            "flag": "中国 & <FLAG>",
        }
        marks0 = blank_marks()
        marks0[0] = "V" * 5 + "X" * 7 + "0" * 36
        marks0[28] = "X" * 48
        long_remark = ("LONG<&\"'>" + "备注" * 245 + "END")[:500]
        self.assertEqual(len(long_remark), 500)
        crew = [
            make_person(
                names[0], rank="CAPTAIN", name="张三 & <二>", watchkeeper=True,
                marks=marks0, remarks={"1": long_remark, "29": "最后一天"},
            )
        ] + [
            make_person(name, rank="AB", name="SAILOR " + str(index + 2))
            for index, name in enumerate(names[1:])
        ]
        state = make_state(ship=ship, year=2024, month=2, crew=crew)
        raw, package = build_package(state)
        try:
            wb = load_workbook(io.BytesIO(raw))
            self.assertEqual(wb.sheetnames, ["PAGE 1"] + names + ["PAGE 3"])
            assert_package_consistent(self, package)
            active, selected = selection_info(package)
            self.assertEqual(active, ["1"])
            self.assertEqual(selected, [names[0]])
            self.assertEqual(wb.active.title, names[0])

            for name in names:
                ws = wb[name]
                self.assertEqual(ws["A8"].value, 1)
                self.assertEqual(ws["A36"].value, 29)
                self.assertEqual(ws["A37"].value, None)
                self.assertEqual(ws["A38"].value, None)
                self.assertEqual(ws["A39"].value, None)
                self.assertEqual(ws["BA5"].value, "29/02/2024")
                self.assertEqual(ws["B5"].value, " " + ship["name"])
                self.assertEqual(ws["Q5"].value, ship["imo"])
                self.assertIsInstance(ws["Q5"].value, str)
                for row in (37, 38, 39):
                    self.assertIsNone(ws.cell(row, 55).value)
                    for column in range(3, 51):
                        self.assertIsNone(ws.cell(row, column).value, f"{name} row {row} col {column}")
            # Extra template rows beyond day 29 held old template marks: they
            # are cleared for the blank crew as well as for the marks crew.
            for name in names[1:]:
                ws = wb[name]
                for row in (36, 37, 38, 39):
                    # Row 36 is leap day 29 (A36 == 29); only its marks and
                    # remarks must be blank for this marks-less crew.
                    if row >= 37:
                        self.assertIsNone(ws.cell(row, 1).value)
                    for column in range(3, 51):
                        self.assertIsNone(ws.cell(row, column).value, f"{name} row {row} col {column}")
                    self.assertIsNone(ws.cell(row, 55).value)

            first = wb[names[0]]
            for slot in range(48):
                expected = "V" if slot < 5 else ("X" if slot < 12 else None)
                self.assertEqual(first.cell(8, 3 + slot).value, expected)
            for slot in range(48):
                self.assertEqual(first.cell(36, 3 + slot).value, "X")
            self.assertEqual(first["BC8"].value, long_remark)
            self.assertEqual(first["BC36"].value, "最后一天")
            self.assertIsNone(first["BC9"].value)
            self.assertEqual(first["BC5"].value, "WatchKeeper       Y")
            self.assertEqual(wb[names[1]]["BC5"].value, "WatchKeeper       N")

            # PAGE 1 replaces only the three value cells, retaining labels,
            # exact spacing, comments/text and all other content.
            page1 = wb["PAGE 1"]
            for ref, field in (("B7", "name"), ("X7", "imo"), ("AT7", "flag")):
                self.assertEqual(page1[ref].value, PAGE1_PREFIX[ref] + ship[field])
            tpl_p1 = parse_xml(zipfile.ZipFile(io.BytesIO(workbook.sanitized_template(TEMPLATE))), "xl/worksheets/sheet1.xml")
            out_p1 = parse_xml(package, "xl/worksheets/sheet1.xml")
            tpl_cells = cell_map(tpl_p1)
            out_cells = cell_map(out_p1)
            self.assertEqual(
                {ref for ref in tpl_cells if canonical(tpl_cells[ref]) != canonical(out_cells[ref])},
                SHIP_TARGETS,
            )
            self.assertEqual(
                [(local(el.tag), canonical(el)) for el in out_p1 if local(el.tag) != "sheetData"],
                [(local(el.tag), canonical(el)) for el in tpl_p1 if local(el.tag) != "sheetData"],
            )
            wb.close()
        finally:
            package.close()

    def test_february_28_clears_old_template_tail_and_keeps_leading_zero_imo(self):
        marks = blank_marks()
        marks[27] = "V" * 30 + "0" * 18  # day 28
        state = make_state(
            ship={"name": "FEB 2026", "imo": "0012345", "flag": "CHINA"},
            year=2026,
            month=2,
            crew=[make_person("3O", rank="OS", name="FEB SAILOR", marks=marks, remarks={"28": "feb last"})],
        )
        raw, package = build_package(state)
        try:
            wb = load_workbook(io.BytesIO(raw))
            self.assertEqual(wb.sheetnames, ["PAGE 1", "3O", "PAGE 3"])
            assert_package_consistent(self, package)
            ws = wb["3O"]
            self.assertEqual(ws["A35"].value, 28)
            for row in (36, 37, 38, 39):
                self.assertIsNone(ws.cell(row, 1).value, f"A{row}")
            self.assertEqual(ws["C35"].value, "V")
            self.assertEqual(ws["AF35"].value, "V")
            self.assertIsNone(ws["AG35"].value)
            self.assertEqual(ws["BC35"].value, "feb last")
            for row in list(range(8, 35)) + list(range(36, 40)):
                self.assertIsNone(ws.cell(row, 55).value, f"BC{row}")
                for column in range(3, 51):
                    self.assertIsNone(ws.cell(row, column).value, f"row {row} col {column}")
            self.assertEqual(ws["BA5"].value, "28/02/2026")
            self.assertEqual(ws["Q5"].value, "0012345")
            self.assertIsInstance(ws["Q5"].value, str)
            self.assertTrue(wb["PAGE 1"]["X7"].value.endswith("0012345"))
            self.assertIn("0012345", wb["PAGE 1"]["X7"].value)
            rec = find_sheet(package, "3O")
            formulas = formula_cells(parse_xml(package, rec["part"]))
            self.assertEqual(len(formulas), 131)
            self.assertIn("AY39", formulas)
            self.assertTrue(all(cell.find(m("v")) is not None for cell in formulas.values()))
            self.assertEqual(selection_info(package), (["1"], ["3O"]))
            self.assertEqual(wb.active.title, "3O")
            wb.close()
        finally:
            package.close()

    def test_31_day_december_writes_day_31_and_clears_spare_row(self):
        marks = blank_marks()
        marks[30] = "V" * 30 + "0" * 18
        state = make_state(
            ship={"name": "DEC SHIP", "imo": "9999999", "flag": "PANAMA"},
            year=2026,
            month=12,
            crew=[make_person("COOK", rank="C/COOK", name="DEC SAILOR", marks=marks, remarks={"31": "new year eve"})],
        )
        raw, package = build_package(state)
        try:
            wb = load_workbook(io.BytesIO(raw))
            self.assertEqual(wb.sheetnames, ["PAGE 1", "COOK", "PAGE 3"])
            assert_package_consistent(self, package)
            ws = wb["COOK"]
            self.assertEqual(ws["A37"].value, 30)
            self.assertEqual(ws["A38"].value, 31)
            self.assertIsNone(ws["A39"].value)
            self.assertEqual(ws["C38"].value, "V")
            self.assertEqual(ws["AF38"].value, "V")
            self.assertIsNone(ws["AG38"].value)
            self.assertEqual(ws["BC38"].value, "new year eve")
            self.assertEqual(ws["BA5"].value, "31/12/2026")
            for row in range(8, 38):
                for column in range(3, 51):
                    self.assertIsNone(ws.cell(row, column).value, f"row {row} col {column}")
            for column in [1] + list(range(3, 51)) + [55]:
                self.assertIsNone(ws.cell(39, column).value)
            self.assertEqual(ws["AY40"].value, "=SUM(AY8:AY39)")
            self.assertEqual(ws["AZ40"].value, "=SUM(AZ8:AZ39)")
            self.assertEqual(ws["BA40"].value, "=SUM(BA8:BA38)")
            self.assertEqual(ws["BB38"].value, "=SUM(AZ32:AZ38)")
            self.assertIsNone(ws["BB40"].value)
            self.assertEqual(ws["A40"].value, "TOTAL")
            rec = find_sheet(package, "COOK")
            formulas = formula_cells(parse_xml(package, rec["part"]))
            self.assertEqual(len(formulas), 131)
            self.assertTrue(all(cell.find(m("v")) is not None for cell in formulas.values()))
            self.assertEqual(selection_info(package), (["1"], ["COOK"]))
            self.assertEqual(wb.active.title, "COOK")
            wb.close()
        finally:
            package.close()


class DynamicRosterTests(unittest.TestCase):
    def test_single_crew_is_cloned_from_master_without_original_master_parts(self):
        state = make_state(
            ship={"name": "SOLO SHIP", "imo": "7654321", "flag": "LIBERIA"},
            crew=[make_person("DECK CREW", rank="AB", name="SOLO SAILOR")],
        )
        raw, package = build_package(state)
        tpl = zipfile.ZipFile(TEMPLATE)
        try:
            wb = load_workbook(io.BytesIO(raw))
            self.assertEqual(wb.sheetnames, ["PAGE 1", "DECK CREW", "PAGE 3"])
            assert_package_consistent(self, package)
            self.assertEqual(
                set(package.namelist()),
                expected_export_parts(tpl.namelist(), 1),
            )
            self.assertEqual(len(package.namelist()), 18)
            self.assertEqual(selection_info(package), (["1"], ["DECK CREW"]))
            self.assertEqual(wb.active.title, "DECK CREW")
            self.assertEqual(len(wb["PAGE 3"]._images), 1)
            out_root = parse_xml(package, find_sheet(package, "DECK CREW")["part"])
            tpl_root = parse_xml(tpl, "xl/worksheets/sheet2.xml")
            self.assertEqual(
                [(local(el.tag), canonical(el)) for el in out_root if local(el.tag) != "sheetData"],
                [(local(el.tag), canonical(el)) for el in tpl_root if local(el.tag) != "sheetData"],
            )
            self.assertEqual(len(out_root.findall(m("conditionalFormatting"))), MASTER_CF_RULES)
            rec = find_sheet(package, "DECK CREW")
            identity = clone_identity(1)
            self.assertEqual(rec["part"], identity["part"])
            self.assertEqual(rec["rid"], identity["rid"])
            self.assertEqual(rec["sheetId"], identity["sheetId"])
            self.assertEqual(drawing_part_for_sheet(package, rec), identity["drawing"])
            self.assertEqual(package.read(identity["drawing"]), tpl.read(TEMPLATE_MASTER_DRAWING))
            root = parse_xml(package, rec["part"])
            formulas = formula_cells(root)
            self.assertEqual(len(formulas), 131)
            self.assertTrue(all(cell.find(m("v")) is not None for cell in formulas.values()))
            self.assertEqual(wb["DECK CREW"]["A8"].value, 1)
            self.assertEqual(wb["DECK CREW"]["A37"].value, 30)
            self.assertEqual(wb["DECK CREW"]["AM5"].value, "SOLO SAILOR")
            wb.close()
        finally:
            package.close()
            tpl.close()

    def test_sheet_names_are_normalized_reordered_and_first_crew_tab_selected(self):
        sample = sample_state()
        by_name = {person["sheet"]: person for person in sample["crew"]}
        co = copy.deepcopy(by_name["CO"])
        co["sheet"] = "CO"
        master = copy.deepcopy(by_name["MASTER"])
        master["sheet"] = " master "
        xing = copy.deepcopy(by_name["AB 8"])
        xing["sheet"] = " AB xing "
        sample["crew"] = [co, master, xing]
        raw, package = build_package(sample)
        try:
            wb = load_workbook(io.BytesIO(raw))
            expected = ["PAGE 1", "CO", "master", "AB xing", "PAGE 3"]
            self.assertEqual(wb.sheetnames, expected)
            assert_package_consistent(self, package)
            records = {record["name"]: record for record in workbook_sheets(package)}
            for index, name in enumerate(expected[1:-1], start=1):
                identity = clone_identity(index)
                self.assertEqual(records[name]["part"], identity["part"], name)
                self.assertEqual(records[name]["rid"], identity["rid"], name)
                self.assertEqual(records[name]["sheetId"], identity["sheetId"], name)
            with zipfile.ZipFile(TEMPLATE) as tpl:
                self.assertEqual(
                    set(package.namelist()),
                    expected_export_parts(tpl.namelist(), 3),
                )
            self.assertEqual(
                selection_info(package),
                (["1"], ["CO"]),
            )
            self.assertEqual(wb.active.title, "CO")
            self.assertEqual(print_range(wb["CO"]), PRINT_AREA)
            self.assertEqual(title_rows(wb["CO"]), PRINT_TITLES)
            self.assertEqual(print_range(wb["master"]), PRINT_AREA)
            self.assertEqual(title_rows(wb["master"]), PRINT_TITLES)
            self.assertEqual(wb["CO"]["AM5"].value, co["name"])
            self.assertEqual(wb["master"]["AM5"].value, master["name"])
            self.assertEqual(wb["AB xing"]["AM5"].value, xing["name"])
            self.assertEqual(wb["master"]["AA5"].value, master["rank"])
            self.assertEqual(wb["AB xing"]["BA5"].value, "17/11/2026")
            self.assertEqual(len(package.namelist()), 24)
            wb.close()
        finally:
            package.close()

    def test_thirteen_crews_all_clone_master_and_reindex_sheet_parts(self):
        sample = sample_state()
        sample["crew"] = sample["crew"][:13]
        raw, package = build_package(sample)
        tpl = zipfile.ZipFile(TEMPLATE)
        try:
            expected = ["PAGE 1"] + [person["sheet"] for person in sample["crew"]] + ["PAGE 3"]
            wb = load_workbook(io.BytesIO(raw))
            self.assertEqual(wb.sheetnames, expected)
            assert_package_consistent(self, package)
            tpl_names = set(tpl.namelist())
            out_names = set(package.namelist())
            self.assertEqual(out_names, expected_export_parts(tpl_names, 13))
            self.assertEqual(len(out_names), 54)
            self.assertEqual(tpl_names - out_names, TEMPLATE_REMOVED_PARTS)
            self.assertEqual(out_names - tpl_names, clone_parts(13))
            self.assertFalse(out_names < tpl_names)
            self.assertEqual(len(defined_names(package)), 45)
            self.assertEqual(selection_info(package), (["1"], ["MASTER"]))
            self.assertEqual(wb.active.title, "MASTER")
            self.assertEqual(print_range(wb["DC 13"]), PRINT_AREA)
            self.assertEqual(title_rows(wb["DC 13"]), PRINT_TITLES)
            self.assertEqual(len(defined_names(package)), 15 * 3)
            records = {record["name"]: record for record in workbook_sheets(package)}
            for index, name in enumerate(expected[1:-1], start=1):
                identity = clone_identity(index)
                self.assertEqual(records[name]["part"], identity["part"], name)
                self.assertEqual(records[name]["rid"], identity["rid"], name)
                self.assertEqual(records[name]["sheetId"], identity["sheetId"], name)
            wb.close()
        finally:
            package.close()
            tpl.close()

    def test_interleaved_extra_crews_are_all_cloned_from_master(self):
        sample = sample_state()
        marks1 = blank_marks()
        marks1[0] = "V" * 16 + "0" * 32
        marks2 = blank_marks()
        marks2[29] = "X" * 48
        extra1 = make_person("EXTRA ONE", rank="AB", name="EXTRA CREW 1", watchkeeper=True, marks=marks1, remarks={"1": "extra one note"})
        extra2 = make_person("EXTRA TWO", rank="OS", name="EXTRA CREW 2", marks=marks2, remarks={"30": "last extra"})
        sample["crew"] = sample["crew"][:7] + [extra1] + sample["crew"][7:] + [extra2]
        raw, package = build_package(sample)
        tpl = zipfile.ZipFile(TEMPLATE)
        try:
            wb = load_workbook(io.BytesIO(raw))
            expected = ["PAGE 1"] + [person["sheet"] for person in sample["crew"]] + ["PAGE 3"]
            self.assertEqual(expected, ["PAGE 1", "MASTER", "CO", "2O", "3O", "JO", "BSN", "AB 7", "EXTRA ONE", "AB 8", "AB 9", "AB 10", "OS 11", "DC 12", "DC 13", "COOK", "EXTRA TWO", "PAGE 3"])
            self.assertEqual(len(sample["crew"]), 16)
            self.assertEqual(wb.sheetnames, expected)
            assert_package_consistent(self, package)
            records_list = workbook_sheets(package)
            records = {record["name"]: record for record in records_list}
            self.assertEqual([record["name"] for record in records_list], expected)
            tpl_names = set(tpl.namelist())
            out_names = set(package.namelist())
            self.assertEqual(out_names, expected_export_parts(tpl_names, 16))
            self.assertEqual(tpl_names - out_names, TEMPLATE_REMOVED_PARTS)
            self.assertEqual(out_names - tpl_names, clone_parts(16))
            self.assertEqual(len(package.namelist()), 63)
            self.assertEqual(len(defined_names(package)), 18 * 3)
            self.assertEqual({int(record["sheetId"]) for record in records_list}, {1, 16} | set(range(17, 33)))
            self.assertEqual({record["rid"] for record in records_list}, {"rId3", "rId18"} | {f"rId{number}" for number in range(20, 36)})

            active, selected = selection_info(package)
            self.assertEqual(active, ["1"])
            self.assertEqual(selected, ["MASTER"])
            self.assertEqual(wb.active.title, "MASTER")

            tpl_master = parse_xml(tpl, TEMPLATE_MASTER_PART)
            tpl_master_drawing_bytes = tpl.read(TEMPLATE_MASTER_DRAWING)
            for index, rec in enumerate(records_list[1:-1], start=1):
                name = rec["name"]
                identity = clone_identity(index)
                self.assertEqual(rec["part"], identity["part"], name)
                self.assertEqual(rec["rid"], identity["rid"], name)
                self.assertEqual(rec["sheetId"], identity["sheetId"], name)
                root = parse_xml(package, rec["part"])
                self.assertEqual(
                    [(local(el.tag), canonical(el)) for el in root if local(el.tag) not in ("sheetData", "sheetViews")],
                    [(local(el.tag), canonical(el)) for el in tpl_master if local(el.tag) not in ("sheetData", "sheetViews")],
                )
                for view in root.iter(m("sheetView")):
                    self.assertEqual(view.get("tabSelected"), "true" if index == 1 else "false", name)
                self.assertEqual(len(root.findall(m("conditionalFormatting"))), MASTER_CF_RULES)
                self.assertEqual(len(formula_cells(root)), 131)
                self.assertEqual(formula_texts(root), [
                    (ref, expected_formula(ref, text, sample["crew"][index-1]))
                    for ref, text in formula_texts(tpl_master)
                ])
                self.assertTrue(all(cell.find(m("v")) is not None for cell in formula_cells(root).values()))
                self.assertEqual(len(root.findall(m("mergeCells"))), 1)
                self.assertEqual(root.find(m("sheetProtection")).get("sheet"), "1")
                self.assertEqual(root.find(m("pageSetup")).get("orientation"), "landscape")
                drawing_part = drawing_part_for_sheet(package, rec)
                self.assertIsNotNone(drawing_part)
                self.assertEqual(drawing_part, identity["drawing"])
                self.assertEqual(package.read(drawing_part), tpl_master_drawing_bytes)
                rels_root = parse_xml(package, rels_path_for(rec["part"]))
                targets = [rel.get("Target") for rel in rels_root]
                self.assertEqual(targets, [f"../drawings/drawing{15 + index}.xml"])
                ws = wb[name]
                self.assertTrue(ws.protection.sheet)
                self.assertEqual(len(ws.merged_cells.ranges), 65)
                self.assertEqual(print_range(ws), PRINT_AREA)
                self.assertEqual(title_rows(ws), PRINT_TITLES)

            ws1 = wb["EXTRA ONE"]
            ws2 = wb["EXTRA TWO"]
            self.assertEqual(ws1["AM5"].value, "EXTRA CREW 1")
            self.assertEqual(ws1["AA5"].value, "AB")
            self.assertEqual(ws1["BC5"].value, "WatchKeeper       Y")
            self.assertEqual(ws2["AM5"].value, "EXTRA CREW 2")
            self.assertEqual(ws2["BC5"].value, "WatchKeeper       N")
            self.assertEqual(ws1["A8"].value, 1)
            self.assertEqual(ws1["A37"].value, 30)
            self.assertIsNone(ws1["A38"].value)
            self.assertEqual("".join((ws1.cell(8, 3 + i).value or "0") for i in range(48)), "V" * 16 + "0" * 32)
            self.assertEqual("".join((ws2.cell(37, 3 + i).value or "0") for i in range(48)), "X" * 48)
            self.assertEqual(ws1["BC8"].value, "extra one note")
            self.assertEqual(ws2["BC37"].value, "last extra")
            self.assertIsNone(ws1["BC9"].value)
            # Named sheets keep their own person's data even when extra crews
            # are interleaved and every worksheet is a fresh clone.
            self.assertEqual(wb["AB 7"]["AM5"].value, next(p["name"] for p in sample["crew"] if p["sheet"] == "AB 7"))
            self.assertEqual(wb["COOK"]["AM5"].value, next(p["name"] for p in sample["crew"] if p["sheet"] == "COOK"))
            self.assertEqual(wb["EXTRA ONE"]["AM5"].value, extra1["name"])
            self.assertEqual(wb["EXTRA TWO"]["AM5"].value, extra2["name"])
            wb.close()
        finally:
            package.close()
            tpl.close()

    def test_roster_sizes_from_one_through_sixteen_all_clone_master(self):
        for size in (1, 2, 13, 14, 15, 16):
            crew = [
                make_person(f"CREW {number:02d}", rank="AB", name=f"SAILOR {number:02d}")
                for number in range(1, size + 1)
            ]
            raw, package = build_package(make_state(crew=crew))
            tpl = zipfile.ZipFile(TEMPLATE)
            try:
                records = workbook_sheets(package)
                self.assertEqual(
                    [record["name"] for record in records],
                    ["PAGE 1"] + [person["sheet"] for person in crew] + ["PAGE 3"],
                )
                self.assertEqual(len(records), size + 2)
                self.assertEqual(set(package.namelist()), expected_export_parts(set(tpl.namelist()), size))
                self.assertEqual(len(package.namelist()), 15 + 3 * size)
                assert_package_consistent(self, package)
                self.assertEqual(selection_info(package), (["1"], [crew[0]["sheet"]]))
                for index, record in enumerate(records[1:-1], start=1):
                    identity = clone_identity(index)
                    self.assertEqual(record["part"], identity["part"], record["name"])
                    self.assertEqual(record["rid"], identity["rid"], record["name"])
                    self.assertEqual(record["sheetId"], identity["sheetId"], record["name"])
            finally:
                package.close()
                tpl.close()

    def test_eighty_crews_at_supported_limit(self):
        sample = sample_state()
        for number in range(1, 67):
            sample["crew"].append(make_person(f"EXTRA {number:02d}", rank="AB", name=f"CREW {number:02d}"))
        self.assertEqual(len(sample["crew"]), 80)
        raw, package = build_package(sample)
        tpl = zipfile.ZipFile(TEMPLATE)
        try:
            expected = ["PAGE 1"] + [person["sheet"] for person in sample["crew"]] + ["PAGE 3"]
            records = workbook_sheets(package)
            self.assertEqual([record["name"] for record in records], expected)
            self.assertEqual(len(records), 82)
            self.assertEqual(len(package.namelist()), 255)
            assert_package_consistent(self, package)
            tpl_names = set(tpl.namelist())
            out_names = set(package.namelist())
            self.assertEqual(out_names, expected_export_parts(tpl_names, 80))
            self.assertEqual(tpl_names - out_names, TEMPLATE_REMOVED_PARTS)
            self.assertEqual(out_names - tpl_names, clone_parts(80))
            self.assertEqual({int(record["sheetId"]) for record in records}, {1, 16} | set(range(17, 97)))
            self.assertEqual({record["rid"] for record in records}, {"rId3", "rId18"} | {f"rId{number}" for number in range(20, 100)})
            self.assertEqual(len({record["rid"] for record in records}), 82)
            self.assertEqual(len(defined_names(package)), 246)
            self.assertEqual(selection_info(package), (["1"], ["MASTER"]))
            for index, record in enumerate(records[1:-1], start=1):
                identity = clone_identity(index)
                self.assertEqual(record["part"], identity["part"], record["name"])
                self.assertEqual(record["rid"], identity["rid"], record["name"])
                self.assertEqual(record["sheetId"], identity["sheetId"], record["name"])
                root = parse_xml(package, record["part"])
                formulas = formula_cells(root)
                self.assertEqual(len(formulas), 131, record["name"])
                self.assertTrue(all(cell.find(m("v")) is not None for cell in formulas.values()), record["name"])
        finally:
            package.close()
            tpl.close()


class Page1ExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = sample_state()
        cls.state["page1"] = default_page1()
        page1 = cls.state["page1"]
        # non-watchkeeping MASTER (row 21): blank sea schedule + custom port
        page1[0].update(sea="", port="0600-1400")
        # watchkeeping C/O (row 22): shortened sea schedule, 5h/19h total
        page1[1].update(sea="0800-1300")
        # non-watchkeeping 2/E (row 26): blank sea + split port schedule
        page1[5].update(sea="", port="0830-1230 1400-1700")
        # watchkeeping AB1 (row 33): midnight-wrapping sea schedule, totals stay 8h/16h
        page1[12].update(sea="2330-0230, 0900-1400")
        # non-watchkeeping C/COOK (row 40): revised sea schedule, 7h/17h total
        page1[19].update(sea="0700-0900 1100-1300 1500-1800")
        cls.raw, cls.zip = build_package(cls.state)
        cls.template_zip = zipfile.ZipFile(io.BytesIO(workbook.sanitized_template(TEMPLATE)))
        cls.wb = load_workbook(io.BytesIO(cls.raw))

    @classmethod
    def tearDownClass(cls):
        cls.zip.close()
        cls.template_zip.close()
        cls.wb.close()

    def test_edited_page1_rewrites_only_changed_cells(self):
        tpl_p1 = parse_xml(self.template_zip, "xl/worksheets/sheet1.xml")
        out_p1 = parse_xml(self.zip, "xl/worksheets/sheet1.xml")
        tpl_top = [(local(el.tag), canonical(el)) for el in tpl_p1 if local(el.tag) != "sheetData"]
        out_top = [(local(el.tag), canonical(el)) for el in out_p1 if local(el.tag) != "sheetData"]
        self.assertEqual(out_top, tpl_top)
        tpl_cells = cell_map(tpl_p1)
        out_cells = cell_map(out_p1)
        self.assertEqual(set(tpl_cells), set(out_cells))
        changed = {
            ref for ref, tpl_cell in tpl_cells.items()
            if canonical(tpl_cell) != canonical(out_cells[ref])
        }
        expected_changed = SHIP_TARGETS | {"AY42",
            "K21", "W21", "AY21",
            "E22", "AY22",
            "K26", "W26", "AY26", "AZ26",
            "E33",
            "K40", "AY40",
        }
        self.assertEqual(changed, expected_changed)
        # Styles stay attached to every rewritten cell.
        for ref in expected_changed:
            self.assertEqual(out_cells[ref].get("s"), tpl_cells[ref].get("s"), ref)
        # Unchanged PAGE 1 schedule cells keep their original template markup.
        for ref in ("K25", "W25", "Q22", "Q33", "AY33", "W40", "AZ40", "K29", "W29", "AY29", "AZ29"):
            self.assertEqual(canonical(out_cells[ref]), canonical(tpl_cells[ref]), ref)

    def test_edited_page1_values_and_unchanged_counterparts(self):
        ws = self.wb["PAGE 1"]
        tpl_ws = load_workbook(io.BytesIO(TEMPLATE.read_bytes()))["PAGE 1"]
        expected = {
            "K21": None, "W21": "0600-1400", "AY21": "0h/24h", "AZ21": "8h/16h",
            "E22": "0800-1300", "Q22": tpl_ws["Q22"].value, "AY22": "5h/19h", "AZ22": "8h/16h",
            "K26": None, "W26": "0830-1230 1400-1700", "AY26": "0h/24h", "AZ26": "7h/17h",
            "E33": "2330-0230 0900-1400", "AY33": "8h/16h", "Q33": tpl_ws["Q33"].value,
            "K40": "0700-0900 1100-1300 1500-1800", "AY40": "7h/17h", "W40": tpl_ws["W40"].value,
        }
        for ref, want in expected.items():
            got = ws[ref].value
            if isinstance(got, str):
                got = got.strip()
            self.assertEqual(got, want, ref)

    def test_unrelated_sheets_still_export_normally(self):
        self.assertEqual(self.wb.sheetnames, ["PAGE 1"] + [p["sheet"] for p in self.state["crew"]] + ["PAGE 3"])
        self.assertEqual(self.wb["MASTER"]["AM5"].value, self.state["crew"][0]["name"])
        self.assertTrue(self.raw.startswith(b"PK"))
        self.assertIsNone(self.zip.testzip())


class ApiAndFilenameTests(unittest.TestCase):
    def test_export_filename_contract(self):
        state = sample_state()
        self.assertEqual(workbook.export_filename(state), "OM35_工时检查_2026-11_TEST_VESSEL.xlsx")
        state["ship"]["name"] = "M/V TEST / VESSEL (2026)"
        self.assertEqual(workbook.export_filename(state), "OM35_工时检查_2026-11_M_V_TEST_VESSEL_2026.xlsx")
        state["ship"]["name"] = ""
        self.assertEqual(workbook.export_filename(state), "OM35_工时检查_2026-11.xlsx")

    def test_invalid_state_raises_validation_error(self):
        state = sample_state()
        state["crew"] = []
        with self.assertRaises(ValidationError):
            workbook.build_workbook(state)

    def test_invalid_page1_raises_validation_error(self):
        state = sample_state()
        state["page1"] = default_page1()
        state["page1"][1]["sea"] = "0815-1200"
        with self.assertRaises(ValidationError) as ctx:
            workbook.build_workbook(state)
        self.assertIn("PAGE 1 第 2 行（C/O）", str(ctx.exception))
        state["page1"] = [{"rank": "MASTER", "sea": "", "port": ""}]
        with self.assertRaises(ValidationError):
            workbook.build_workbook(state)
        state["page1"] = "not-a-list"
        with self.assertRaises(ValidationError):
            workbook.build_workbook(state)

    def test_missing_template_raises_workbook_error(self):
        state = sample_state()
        original = workbook.TEMPLATE_PATH
        with mock.patch.object(workbook, "TEMPLATE_PATH", original.with_name("no-such-template.xlsx")):
            with self.assertRaises(workbook.WorkbookError):
                workbook.build_workbook(state)

    def test_template_with_old_crew_sheet_names_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            stale = Path(directory) / "stale-template.xlsx"
            with zipfile.ZipFile(TEMPLATE) as source, zipfile.ZipFile(stale, "w", zipfile.ZIP_DEFLATED) as target:
                for info in source.infolist():
                    data = source.read(info.filename)
                    if info.filename == "xl/workbook.xml":
                        root = ET.fromstring(data)
                        for sheet in root.iter(m("sheet")):
                            if sheet.get("name") == "MASTER":
                                sheet.set("name", "CO")
                        data = ET.tostring(root, encoding="utf-8", xml_declaration=True)
                    target.writestr(info, data)
            with mock.patch.object(workbook, "TEMPLATE_PATH", stale):
                with self.assertRaises(workbook.WorkbookError) as ctx:
                    workbook.build_workbook(sample_state())
            self.assertIn("PAGE 1、MASTER、PAGE 3", str(ctx.exception))

    def test_build_is_deterministic(self):
        state = make_state(crew=[make_person("SOLO", marks=[("V" * 12 + "0" * 36)] + ["0" * 48] * 30, remarks={"1": "note"})])
        first = workbook.build_workbook(copy.deepcopy(state))
        second = workbook.build_workbook(copy.deepcopy(state))
        self.assertEqual(first, second)
        with zipfile.ZipFile(io.BytesIO(first)) as package:
            self.assertIsNone(package.testzip())
            assert_package_consistent(self, package)
            self.assertEqual(len(formula_cells(parse_xml(package, find_sheet(package, "SOLO")["part"]))), 131)


if __name__ == "__main__":
    unittest.main()
