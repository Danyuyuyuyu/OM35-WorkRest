"""Independent, anonymous regression fixture. Never packaged with the application."""
import json
from pathlib import Path

from app.records import normalize_state


def load_sample():
    path = Path(__file__).parent / "fixtures" / "month.json"
    return normalize_state(json.loads(path.read_text(encoding="utf-8")))
