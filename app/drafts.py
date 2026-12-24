"""Local monthly drafts, revision-checked saves and per-month history."""
from __future__ import annotations

import json
import logging
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

from app import records, recovery, fleet
from app.constants import MAX_MONTH_BYTES
from app.migrations import RECORD_VERSION, migrate_draft, record_version
from app.records import ValidationError

DEFAULT_PATH = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "OM35-WorkRest" / "drafts.sqlite3"
IMPORTANT = ("clear", "delete", "prefill", "paste", "restore")


class Conflict(Exception):
    pass


def _period(period):
    if type(period) is not int or not 200001 <= period <= 210012 or not 1 <= period % 100 <= 12:
        raise ValidationError("草稿月份无效")
    return period


def _decode(period, row):
    revision, saved, selected, encoded = row
    payload = json.loads(encoded)
    converted = migrate_draft(payload)
    data = records.normalize_state(payload)
    if period != data["year"] * 100 + data["month"] or not 0 <= selected < len(data["crew"]):
        raise ValidationError("草稿月份或船员序号无效")
    result = dict(revision=revision, saved=saved, selected=selected, data=data)
    if converted:
        result["convertedSlots"] = converted
    return result


@recovery.synchronized
def read_month(path: Path, period: int | None = None, vessel=None) -> dict | None:
    if period is not None:
        _period(period)
    if not path.exists():
        return None
    with closing(sqlite3.connect(path)) as db:
        if not fleet.has(db, "drafts"):
            return None
        if period is None and db.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise sqlite3.DatabaseError("draft integrity check failed")
        scoped = fleet.scoped(db)
        if not scoped and vessel is not None:
            raise ValidationError("找不到该船，请重新载入。")
        if scoped and (period is not None or vessel is not None):
            vessel = fleet.resolve(db, vessel)
        field = "vessel" if scoped else "NULL"
        row = db.execute(f"SELECT {field},period,revision,saved,selected,payload FROM drafts "
                         f"WHERE (? IS NULL OR {field}=?) AND (? IS NULL OR period=?) "
                         "ORDER BY revision DESC LIMIT 1", (vessel, vessel, period, period)).fetchone()
        return dict(_decode(row[1], row[2:]), vesselId=row[0]) if row else None


def _current(db, vessel, period):
    return db.execute("SELECT revision,saved,selected,payload FROM drafts WHERE vessel=? AND period=?",
                      (vessel, period)).fetchone()


def _check(row, revision):
    if type(revision) is not int or revision != (row[0] if row else 0):
        raise Conflict("其他窗口已更新本月草稿。请先导出本窗口的 Excel 留存，再刷新读取新版本。")
    if row:
        record_version(json.loads(row[3]))


def _snapshot(db, vessel, period, row, kind, label=""):
    if kind != "manual" and db.execute("SELECT 1 FROM versions WHERE vessel=? AND period=? AND revision=? AND kind=?",
                                      (vessel, period, row[0], kind)).fetchone():
        return
    revision, saved, selected, payload = row
    if kind not in ("day", "auto"):
        saved = datetime.now().astimezone().isoformat(timespec="seconds")
    db.execute("INSERT INTO versions (vessel,period,revision,saved,selected,payload,kind,label) VALUES (?,?,?,?,?,?,?,?)",
               (vessel, period, revision, saved, selected, payload, kind, label))
    if kind == "manual":
        return
    if kind == "day":
        cutoff = (datetime.now().date() - timedelta(days=30)).isoformat()
        db.execute("DELETE FROM versions WHERE vessel=? AND period=? AND kind='day' AND saved<?", (vessel, period, cutoff))
        return
    kinds, limit = (("auto",), 30) if kind == "auto" else (IMPORTANT, 20)
    placeholders = ",".join("?" for _ in kinds)
    db.execute(f"DELETE FROM versions WHERE id IN (SELECT id FROM versions WHERE vessel=? AND period=? "
               f"AND kind IN ({placeholders}) ORDER BY id DESC LIMIT -1 OFFSET ?)", (vessel, period, *kinds, limit))


def _write(db, vessel, period, current, selected, encoded, request_id):
    version = db.execute("SELECT COALESCE(MAX(revision),0)+1 FROM drafts").fetchone()[0]
    now = datetime.now().astimezone()
    saved = now.isoformat(timespec="seconds")
    if current and current[1][:10] != saved[:10]:
        # The last saved state of each day remains live until the next day's first edit.
        _snapshot(db, vessel, period, current, "day")
    db.execute("INSERT OR REPLACE INTO drafts VALUES (?,?,?,?,?,?)", (vessel, period, version, saved, selected, encoded))
    db.execute("INSERT OR REPLACE INTO receipts VALUES (?,?,?,?)", (vessel, period, request_id, version))
    last = db.execute("SELECT saved,id FROM versions WHERE vessel=? AND period=? AND kind='auto' ORDER BY id DESC LIMIT 1",
                      (vessel, period,)).fetchone()
    due = not last or now - datetime.fromisoformat(last[0]) >= timedelta(minutes=5)
    if due and (not last or not db.execute("SELECT 1 FROM versions WHERE id=? AND payload=?",
                                          (last[1], encoded)).fetchone()):
        _snapshot(db, vessel, period, (version, saved, selected, encoded), "auto")
    return dict(revision=version, saved=saved, vesselId=vessel)


def _after_commit(path, result):
    try:
        for kind in ("daily", "monthly"):
            recovery.backup(path, kind)
    except (OSError, sqlite3.Error, ValidationError):
        logging.exception("OM35 automatic backup failed")
        result["backupFailed"] = True
    return result


@recovery.synchronized
def save_month(path: Path, raw: dict, selected: int, revision: int, request_id=None, vessel=None, creating=False) -> dict:
    if isinstance(raw, dict):
        record_version(raw)
    data = records.normalize_state(raw)
    encoded = json.dumps(dict(data, recordVersion=RECORD_VERSION), ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_MONTH_BYTES + len(f',"recordVersion":{RECORD_VERSION}'):
        raise ValidationError("本月记录超过保存容量，请缩短事件说明或备注。")
    if type(selected) is not int or not 0 <= selected < len(data["crew"]) or type(revision) is not int:
        raise ValidationError("草稿版本或船员序号无效")
    if request_id is not None and (not isinstance(request_id, str) or not 1 <= len(request_id) <= 36):
        raise ValidationError("无效的保存请求编号")
    period = data["year"] * 100 + data["month"]
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        fleet.initialize(db, path)
        vessel = fleet.resolve(db, vessel, creating=creating)
        current = _current(db, vessel, period)
        # A reply may be lost after commit. Only replay the identical, still-current write.
        if request_id and current and current[2:] == (selected, encoded) and db.execute(
                "SELECT 1 FROM receipts WHERE vessel=? AND period=? AND request_id=? AND revision=?",
                (vessel, period, request_id, current[0])).fetchone():
            result = dict(revision=current[0], saved=current[1], vesselId=vessel)
        else:
            if creating and db.execute("SELECT 1 FROM drafts WHERE vessel=?", (vessel,)).fetchone():
                raise Conflict("船舶已存在，请刷新列表。")
            _check(current, revision)
            result = _write(db, vessel, period, current, selected, encoded, request_id)
    return _after_commit(path, result)


def _history(path, request):
    period = _period(request.get("period"))
    action = request["action"]
    if not path.exists():
        if action == "history":
            return []
        raise ValidationError("没有可用的草稿。")
    with closing(sqlite3.connect(path)) as db, db:
        vessel = request.get("vesselId")
        if action in ("history", "preview"):
            if not fleet.has(db, "versions"):
                if action == "history":
                    return []
                raise ValidationError("无效的历史版本。")
            if fleet.scoped(db):
                vessel = fleet.resolve(db, vessel)
                scope, params = "vessel=? AND period=?", (vessel, period)
            elif vessel is None:
                scope, params = "period=?", (period,)
            else:
                raise ValidationError("找不到该船，请重新载入。")
        else:
            fleet.initialize(db, path)
            vessel = fleet.resolve(db, vessel)
            scope, params = "vessel=? AND period=?", (vessel, period)
        if action == "history":
            rows = db.execute(f"SELECT id,revision,saved,kind,label FROM versions WHERE {scope} ORDER BY id DESC", params)
            return [dict(id=i, revision=r, saved=s, kind=k, label=l) for i, r, s, k, l in rows]
        current = db.execute(f"SELECT revision,saved,selected,payload FROM drafts WHERE {scope}", params).fetchone()
        if not current:
            raise ValidationError("没有可用的草稿。")
        if action != "preview":
            _check(current, request.get("revision"))
        if action == "snapshot":
            kind, label = request.get("kind"), request.get("label", "")
            if kind not in (*IMPORTANT, "manual") or not isinstance(label, str) or len(label) > 60:
                raise ValidationError("版本类型或名称无效。")
            _decode(period, current)
            _snapshot(db, vessel, period, current, kind, label.strip())
            return {"created": True, "vesselId": vessel}
        key = request.get("id")
        if type(key) is not int or not fleet.has(db, "versions"):
            raise ValidationError("无效的历史版本。")
        row = db.execute(f"SELECT revision,saved,selected,payload FROM versions WHERE {scope} AND id=?",
                         (*params, key)).fetchone()
        if not row:
            raise ValidationError("找不到该历史版本。")
        draft = _decode(period, row)
        if action == "preview":
            return draft
        _snapshot(db, vessel, period, current, "restore")
        result = _write(db, vessel, period, current, row[2], row[3], None)
    return _after_commit(path, {**draft, **result})


@recovery.synchronized
def draft_request(path: Path, request: dict) -> dict | list | None:
    action = request.get("action")
    if action == "read":
        return read_month(path, request.get("period"), request.get("vesselId"))
    if action == "fleet":
        return fleet.catalog(path)
    if action == "legacy":
        return fleet.legacy(path)
    if action == "migrate":
        return fleet.migrate(path, request)
    if action == "createVessel":
        key = fleet.validate(request.get("vesselId"))
        raw = request.get("data")
        if not isinstance(raw, dict) or not records.normalize_ship(raw.get("ship"))["name"]:
            raise ValidationError("请填写船名。")
        result = save_month(path, raw, 0, 0, request.get("requestId"), key, True)
        return {**read_month(path, vessel=key), **result}
    if action == "save":
        return save_month(path, request.get("data"), request.get("selected"), request.get("revision"), request.get("requestId"), request.get("vesselId"))
    if action in ("history", "preview", "snapshot", "restore"):
        return _history(path, request)
    if action in ("backups", "backup"):
        if action == "backup":
            if not path.exists():
                raise ValidationError("没有可备份或恢复的草稿。")
            recovery.backup(path, "manual")
        return recovery.listing(path)
    if action == "removeBackup":
        return recovery.delete_manual(path, request.get("name"), request.get("fileToken"))
    if action == "recover":
        return recovery.restore(path, request.get("name"), request.get("token"), _decode)
    raise ValidationError("未知草稿操作")
