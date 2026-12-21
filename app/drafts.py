"""Local monthly drafts. A revision belongs to exactly one committed snapshot."""
import json
import os
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path

from app.checker import ValidationError, normalize_state

DEFAULT_PATH = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "OM35-WorkRest" / "drafts.sqlite3"


class Conflict(Exception):
    pass


def draft_request(path: Path, request: dict) -> dict | None:
    action = request.get("action")
    if action == "save":
        data = normalize_state(request.get("data"))
        selected = request.get("selected")
        revision = request.get("revision")
        if type(selected) is not int or not 0 <= selected < len(data["crew"]) or type(revision) is not int:
            raise ValidationError("草稿版本或船员序号无效")
        period = data["year"] * 100 + data["month"]
    elif action == "read":
        period = request.get("period")
        if period is not None and (type(period) is not int or not 200001 <= period <= 210012 or not 1 <= period % 100 <= 12):
            raise ValidationError("草稿月份无效")
        if not path.exists():
            return None
    else:
        raise ValidationError("未知草稿操作")

    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA synchronous=FULL")
        if action == "read":
            row = db.execute(
                "SELECT revision, saved, selected, payload FROM drafts "
                "WHERE ? IS NULL OR period = ? ORDER BY revision DESC LIMIT 1", (period, period)
            ).fetchone()
            if not row:
                return None
            return dict(revision=row[0], saved=row[1], selected=row[2], data=normalize_state(json.loads(row[3])))

        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS drafts (period INTEGER PRIMARY KEY, revision INTEGER, "
                   "saved TEXT, selected INTEGER, payload TEXT)")
        current = db.execute("SELECT revision FROM drafts WHERE period=?", (period,)).fetchone()
        if revision != (current[0] if current else 0):
            raise Conflict("其他窗口已更新本月草稿。请先导出本窗口的 Excel 留存，再刷新读取新版本。")
        version = db.execute("SELECT COALESCE(MAX(revision),0)+1 FROM drafts").fetchone()[0]
        saved = datetime.now().astimezone().isoformat(timespec="seconds")
        db.execute("INSERT OR REPLACE INTO drafts VALUES (?,?,?,?,?)",
                   (period, version, saved, selected, json.dumps(data, ensure_ascii=False)))
        return dict(revision=version, saved=saved)
