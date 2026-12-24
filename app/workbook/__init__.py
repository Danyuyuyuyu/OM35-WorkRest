"""Public workbook API. Raw callers are validated at this boundary."""
from pathlib import Path
from typing import Any

from app.records import normalize_state

from .builder import build_month, month_filename
from .package import WorkbookError
from .sanitize import sanitized_template

__all__ = ["WorkbookError", "TEMPLATE_PATH", "build_workbook", "export_filename", "sanitized_template"]

TEMPLATE_PATH = Path(__file__).resolve().parents[1] / "assets" / "template.xlsx"


def build_workbook(state: Any) -> bytes:
    return build_month(normalize_state(state), TEMPLATE_PATH)


def export_filename(state: Any) -> str:
    return month_filename(normalize_state(state))
