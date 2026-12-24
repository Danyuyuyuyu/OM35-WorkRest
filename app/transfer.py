"""Portable OM35 backups. Only validated data, never an uploaded SQLite file."""
from __future__ import annotations

import gzip
import hashlib
import json
import sqlite3
import tempfile
import uuid
import zlib
from contextlib import closing
from datetime import datetime
from pathlib import Path

from app import drafts, fleet, records, recovery
from app.constants import MAX_BODY, MAX_MONTH_BYTES
from app.migrations import RECORD_VERSION

MAX_FILE = 512 * 1024 * 1024
MAX_EXPANDED = 2 * 1024**3
HEADER = b"OM35-BACKUP 1\n"
INVALID = "备份文件损坏、格式无效或版本不受支持。"
TOO_LARGE = "备份超过容量上限。"
KINDS = ("auto", "day", "manual", *drafts.IMPORTANT)


def _line(row):
    return (json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


@recovery.synchronized
def export_file(path, output, name=None):
    if name is not None:
        path = recovery.find_backup(path, name)
    if not path.exists():
        raise records.ValidationError("没有可备份或恢复的草稿。")
    with closing(sqlite3.connect(path)) as db:
        if not fleet.has(db, "drafts") or not db.execute("SELECT 1 FROM drafts LIMIT 1").fetchone():
            raise records.ValidationError("没有可备份或恢复的草稿。")
        if fleet.legacy(path):
            raise records.ValidationError("请先确认旧月份的船舶归属。")
        vessel = "vessel" if fleet.scoped(db) else "NULL"
        fallback = str(uuid.uuid4())
        checksum = hashlib.sha256()
        with gzip.GzipFile(fileobj=output, mode="wb", compresslevel=5) as archive:
            archive.write(HEADER)
            for table, columns, order in (("drafts","NULL,''","revision"), ("versions","kind,label","id")):
                if not fleet.has(db, table):
                    continue
                rows = db.execute(f"SELECT {vessel},period,revision,saved,selected,payload,{columns} "
                                  f"FROM {table} ORDER BY {order}")
                for key, period, rev, saved, selected, payload, kind, label in rows:
                    data = drafts._decode(period, (rev, saved, selected, payload))["data"]
                    line = _line([key or fallback, period, rev, saved, selected, kind, label,
                                  dict(data, recordVersion=RECORD_VERSION)])
                    if len(line) > MAX_BODY + 1024 or archive.tell() + len(line) > MAX_EXPANDED:
                        raise records.ValidationError(TOO_LARGE)
                    archive.write(line)
                    checksum.update(line)
            archive.write(_line({"sha256": checksum.hexdigest()}))
        if output.tell() > MAX_FILE:
            raise records.ValidationError(TOO_LARGE)
    output.seek(0)


def _read(source, db):
    checksum = hashlib.sha256()
    versions = months = 0
    labels = {}
    with gzip.GzipFile(fileobj=source, mode="rb") as archive:
        if archive.read(len(HEADER)) != HEADER:
            raise ValueError
        while True:
            line = archive.readline(MAX_BODY + 1025)
            if not line.endswith(b"\n") or archive.tell() > MAX_EXPANDED + 128:
                raise ValueError
            item = json.loads(line)
            if isinstance(item, dict):
                if not months or item != {"sha256": checksum.hexdigest()} or archive.read(1):
                    raise ValueError
                break
            checksum.update(line)
            key, period, rev, saved, selected, kind, label, data = item
            fleet.validate(key)
            drafts._period(period)
            if (type(rev) is not int or not 0 < rev < 2**53 or type(selected) is not int
                    or not isinstance(label, str) or len(label) > 60 or not isinstance(data, dict)
                    or data.get("recordVersion") != RECORD_VERSION):
                raise ValueError
            timestamp = datetime.fromisoformat(saved)
            if kind == "auto" and timestamp.tzinfo is None:
                raise ValueError
            normalized = records.normalize_state(data)
            if period != normalized["year"] * 100 + normalized["month"] or not 0 <= selected < len(normalized["crew"]):
                raise ValueError
            payload = _line(dict(normalized, recordVersion=RECORD_VERSION))[:-1]
            if len(payload) > MAX_MONTH_BYTES + len(f',"recordVersion":{RECORD_VERSION}'):
                raise ValueError
            values = (key, period, rev, saved, selected, payload.decode())
            if kind is None:
                db.execute("INSERT INTO drafts VALUES (?,?,?,?,?,?)", values)
                labels[key] = normalized["ship"]["name"]
                months += 1
            elif kind in KINDS and db.execute("SELECT 1 FROM drafts WHERE vessel=? AND period=?", (key, period)).fetchone():
                db.execute("INSERT INTO versions(vessel,period,revision,saved,selected,payload,kind,label) "
                           "VALUES (?,?,?,?,?,?,?,?)", (*values, kind, label))
                versions += 1
            else:
                raise ValueError
    return dict(ships=list(labels.values()), months=months, versions=versions, digest=checksum.hexdigest())


def _append(path, incoming, stage):
    # Copy first. No writes to the live database while preparing an import.
    recovery._copy(path, stage)
    with closing(sqlite3.connect(stage)) as db, db:
        db.execute("ATTACH DATABASE ? AS incoming", (str(incoming),))
        fleet.initialize(db, stage)
        keys = db.execute("SELECT DISTINCT vessel FROM incoming.drafts").fetchall()
        offset = db.execute("SELECT COALESCE(MAX(revision),0) FROM main.drafts").fetchone()[0]
        for (key,) in keys:
            collision = db.execute("SELECT 1 FROM main.drafts WHERE vessel=?", (key,)).fetchone()
            new = str(uuid.uuid4()) if collision else key
            db.execute("INSERT INTO main.drafts SELECT ?,period,rowid+?,saved,selected,payload "
                       "FROM incoming.drafts WHERE vessel=?", (new, offset, key))
            db.execute("INSERT INTO main.versions(vessel,period,revision,saved,selected,payload,kind,label) "
                       "SELECT ?,period,revision,saved,selected,payload,kind,label "
                       "FROM incoming.versions WHERE vessel=? ORDER BY id", (new, key))


def import_file(path: Path, source, mode="preview", token=None, digest=None):
    if mode not in ("preview", "append", "replace"):
        raise records.ValidationError(INVALID)
    path.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        incoming = Path(tmp) / "incoming"
        with closing(sqlite3.connect(incoming)) as db, db:
            fleet.schema(db)
            try:
                info = _read(source, db)
            except (ValueError, KeyError, TypeError, IndexError, AttributeError, RecursionError, EOFError,
                    gzip.BadGzipFile, zlib.error, sqlite3.IntegrityError, OverflowError):
                raise records.ValidationError(INVALID) from None
        if mode == "preview":
            return dict(info, token=recovery.database_token(path))
        if info["digest"] != digest:
            raise records.ValidationError("备份已变化，请重新选择文件。")
        return _commit(path, incoming, mode, token)


@recovery.synchronized
def _commit(path, incoming, mode, token):
    if token != recovery.database_token(path):
        raise records.ValidationError("本机数据已变化，请重新打开备份列表。")
    stage = incoming
    if mode == "append" and path.exists() and fleet.catalog(path):
        stage = incoming.parent / "combined"
        _append(path, incoming, stage)
    recovery.install(path, stage, token, drafts._decode)
    return {"restored": True}
