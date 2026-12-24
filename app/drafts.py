"""Local monthly drafts. A revision belongs to exactly one committed snapshot."""
import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path

from app import records
from app.constants import MAX_MONTH_BYTES
from app.migrations import RECORD_VERSION, migrate_draft, record_version
from app.records import ValidationError

DEFAULT_PATH = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "OM35-WorkRest" / "drafts.sqlite3"


class Conflict(Exception):
    pass


def read_month(path: Path, period: int | None = None) -> dict | None:
    if period is not None and (type(period) is not int or not 200001 <= period <= 210012 or not 1 <= period % 100 <= 12):
        raise ValidationError("草稿月份无效")
    if not path.exists():
        return None
    with closing(sqlite3.connect(path)) as db:
        # Only a save initializes the schema. Let actual SQLite errors propagate.
        if not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='drafts' COLLATE NOCASE"
        ).fetchone():
            return None
        row = db.execute(
            "SELECT revision, saved, selected, payload FROM drafts "
            "WHERE ? IS NULL OR period = ? ORDER BY revision DESC LIMIT 1", (period, period)
        ).fetchone()
        if not row:
            return None
        payload = json.loads(row[3])
        converted = migrate_draft(payload)
        data = records.normalize_state(payload)
        result = dict(revision=row[0], saved=row[1], selected=row[2], data=data)
        if converted:
            result["convertedSlots"] = converted
        return result


def save_month(path: Path, raw: dict, selected: int, revision: int) -> dict:
    if isinstance(raw, dict):
        record_version(raw)
    data = records.normalize_state(raw)
    encoded = json.dumps(dict(data, recordVersion=RECORD_VERSION), ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_MONTH_BYTES + len(f',"recordVersion":{RECORD_VERSION}'):
        raise ValidationError("本月记录超过保存容量，请缩短事件说明或备注。")
    if type(selected) is not int or not 0 <= selected < len(data["crew"]) or type(revision) is not int:
        raise ValidationError("草稿版本或船员序号无效")
    period = data["year"] * 100 + data["month"]
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS drafts (period INTEGER PRIMARY KEY, revision INTEGER, "
                   "saved TEXT, selected INTEGER, payload TEXT)")
        current = db.execute("SELECT revision, payload FROM drafts WHERE period=?", (period,)).fetchone()
        if revision != (current[0] if current else 0):
            raise Conflict("其他窗口已更新本月草稿。请先导出本窗口的 Excel 留存，再刷新读取新版本。")
        # Check under the write lock, including clients that skipped the read.
        if current:
            record_version(json.loads(current[1]))
        version = db.execute("SELECT COALESCE(MAX(revision),0)+1 FROM drafts").fetchone()[0]
        saved = datetime.now().astimezone().isoformat(timespec="seconds")
        db.execute("INSERT OR REPLACE INTO drafts VALUES (?,?,?,?,?)",
                   (period, version, saved, selected, encoded))
        return dict(revision=version, saved=saved)


def draft_request(path: Path, request: dict) -> dict | None:
    """Preserve the local API for existing callers."""
    action = request.get("action")
    if action == "read":
        return read_month(path, request.get("period"))
    if action == "save":
        return save_month(path, request.get("data"), request.get("selected"), request.get("revision"))
    raise ValidationError("未知草稿操作")
