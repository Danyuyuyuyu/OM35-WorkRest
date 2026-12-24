"""Decode monthly snapshots without changing the stored JSON during a read."""
from __future__ import annotations

from app.records import ValidationError

RECORD_VERSION = 3


def record_version(payload: dict) -> int:
    # Drafts predating the version field used the original marks format.
    version = payload.get("recordVersion", 1)
    if type(version) is not int or version < 1:
        raise ValidationError("草稿格式版本无效，已停止读写，请检查备份。")
    if version > RECORD_VERSION:
        raise ValidationError("草稿由较新版程序保存，请升级程序后再打开，原记录未改动。")
    return version


def migrate_draft(payload: dict) -> int:
    """Upgrade a freshly decoded payload in memory and count converted slots."""
    version = record_version(payload)
    converted = 0
    if version in (1, 2):
        # Both legacy formats used B or ? for slots now represented by 0.
        for person in payload.get("crew", []):
            for i, marks in enumerate(person.get("marks") or []):
                if isinstance(marks, str):
                    converted += marks.count("B") + marks.count("?")
                    person["marks"][i] = marks.replace("B", "0").replace("?", "0")
        payload["recordVersion"] = RECORD_VERSION
    return converted
