"""Local, verified SQLite backups. Serialize swaps with all draft access."""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import time
from contextlib import closing
from datetime import datetime
from functools import wraps
from pathlib import Path

from app.records import ValidationError
from app.migrations import record_version

_lock = threading.RLock()
_LIMITS = {"daily": 30, "monthly": 12, "upgrade": 5, "restore": 5, "manual": None}
_NAME = re.compile(r"(daily|monthly|upgrade|restore|manual)-[0-9-]+\.sqlite3")


def synchronized(fn):
    @wraps(fn)
    def run(*args, **kwargs):
        with _lock:
            return fn(*args, **kwargs)
    return run


def database_token(path):
    if not path.exists():
        return "missing"
    stat = path.stat()
    return f"{stat.st_ino}-{stat.st_mtime_ns}-{stat.st_size}"


def _files(path):
    root = path.parent / "backups"
    if not root.exists():
        return []
    return sorted((p for p in root.iterdir() if _NAME.fullmatch(p.name)
                   and not p.is_symlink() and p.is_file()), key=lambda p: p.stat().st_mtime_ns, reverse=True)


def listing(path):
    return dict(token=database_token(path), files=[
        dict(name=p.name, kind=p.name.split("-")[0], fileToken=database_token(p), size=p.stat().st_size,
             saved=datetime.fromtimestamp(p.stat().st_mtime).astimezone().isoformat(timespec="seconds"))
        for p in _files(path)])


def _verify(db):
    if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise sqlite3.DatabaseError("integrity check failed")
    if not db.execute("SELECT period,revision,saved,selected,payload FROM drafts LIMIT 1").fetchone():
        raise ValidationError("没有可备份或恢复的草稿。")


def _copy(source: Path, target: Path):
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as src, \
            closing(sqlite3.connect(target)) as dst:
        deadline = time.monotonic() + 5

        def progress(status, remaining, total):
            if status in (5, 6) and time.monotonic() > deadline:
                raise sqlite3.OperationalError("database is locked")

        src.backup(dst, progress=progress)
        _verify(dst)


def backup(path, kind):
    root = path.parent / "backups"
    root.mkdir(exist_ok=True)
    stamp = datetime.now().strftime({"daily": "%Y-%m-%d", "monthly": "%Y-%m"}.get(kind, "%Y-%m-%d-%H%M%S-%f"))
    target = root / f"{kind}-{stamp}.sqlite3"
    if kind in ("daily", "monthly") and target.exists():
        return
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp) / "copy"
        _copy(path, stage)
        os.replace(stage, target)
    limit = _LIMITS[kind]
    if limit:
        for old in [p for p in _files(path) if p.name.startswith(kind + "-")][limit:]:
            old.unlink()


def find_backup(path, name):
    if not isinstance(name, str) or not _NAME.fullmatch(name):
        raise ValidationError("无效的备份文件。")
    source = path.parent / "backups" / name
    if source not in _files(path):
        raise ValidationError("找不到该备份。")
    return source


def delete_manual(path, name, file_token):
    file = find_backup(path, name)
    if not name.startswith("manual-") or database_token(file) != file_token:
        raise ValidationError("只能移除未变化的手动备份，请重新打开列表。")
    file.unlink()
    return {"removed": True}


def restore(path, name, token, validate):
    source = find_backup(path, name)
    if token != database_token(path):
        raise ValidationError("本机数据已变化，请重新打开备份列表。")
    if any(Path(str(path) + suffix).exists() for suffix in ("-journal", "-wal", "-shm")):
        raise ValidationError("数据库仍在使用或存在未完成的事务，请重启程序后重试。")
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        stage = Path(tmp) / "restore"
        _copy(source, stage)
        install(path, stage, token, validate)
    return {"restored": True}


def install(path, stage, expected, validate):
    if expected != database_token(path):
        raise ValidationError("本机数据已变化，请重新打开备份列表。")
    if any(Path(str(path) + suffix).exists() for suffix in ("-journal", "-wal", "-shm")):
        raise ValidationError("数据库仍在使用或存在未完成的事务，请重启程序后重试。")
    with closing(sqlite3.connect(stage)) as db, db:
        # Keep just one payload in memory, even with many large months.
        rows = db.execute("SELECT rowid,period,revision FROM drafts ORDER BY revision").fetchall()
        start = max(time.time_ns() // 1000, rows[-1][2] + 1)
        for i, (rid, period, _) in enumerate(rows):
            row = db.execute("SELECT revision,saved,selected,payload FROM drafts WHERE rowid=?", (rid,)).fetchone()
            validate(period, row)
            db.execute("UPDATE drafts SET revision=? WHERE rowid=?", (start + i, rid))
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='versions'").fetchone():
            for period, *row in db.execute("SELECT period,revision,saved,selected,payload FROM versions"):
                validate(period, row)
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='receipts'").fetchone():
            db.execute("DELETE FROM receipts")
    if path.exists():
        try:
            backup(path, "restore")
        except (sqlite3.DatabaseError, ValidationError) as exc:
            # Never bypass a failed safety copy due to disk space or locks.
            # sqlite_errorcode is unavailable in Python 3.10.
            corruption = {"file is not a database", "database disk image is malformed",
                          "integrity check failed", "no such table: drafts"}
            if (isinstance(exc, sqlite3.DatabaseError)
                    and getattr(exc, "sqlite_errorcode", None) not in (11, 26)
                    and str(exc) not in corruption):
                raise
            dest = path.parent / "backups" / f"damaged-{time.time_ns()}.sqlite3"
            shutil.copyfile(path, dest)
        else:
            # An older client must not overwrite data owned by a newer release.
            with closing(sqlite3.connect(path)) as current:
                for (encoded,) in current.execute("SELECT payload FROM drafts"):
                    try:
                        payload = json.loads(encoded)
                    except (ValueError, TypeError):
                        continue  # A damaged record is preserved in the pre-restore file.
                    if isinstance(payload, dict) and type(payload.get("recordVersion")) is int:
                        record_version(payload)
    if expected != database_token(path):
        raise ValidationError("本机数据已变化，请重新打开备份列表。")
    os.replace(stage, path)
