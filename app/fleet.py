"""Vessel identity lives outside editable monthly ship details."""
import json
import sqlite3
import uuid
from contextlib import closing

from app import records, recovery
from app.records import ValidationError
from app.migrations import record_version


def has(db, table):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=? COLLATE NOCASE", (table,)).fetchone()


def scoped(db):
    return any(col[1] == "vessel" for col in db.execute("PRAGMA table_info(drafts)"))


def validate(key):
    try:
        if not isinstance(key, str) or str(uuid.UUID(key)) != key:
            raise ValueError
    except ValueError:
        raise ValidationError("船舶编号无效。") from None
    return key


def resolve(db, key, *, creating=False):
    if key is not None:
        validate(key)
        if not creating and not db.execute("SELECT 1 FROM drafts WHERE vessel=?", (key,)).fetchone():
            raise ValidationError("找不到该船，请重新载入。")
        return key
    rows = db.execute("SELECT DISTINCT vessel FROM drafts LIMIT 2").fetchall()
    if len(rows) > 1:
        raise ValidationError("请先选择船舶。")
    return rows[0][0] if rows else str(uuid.uuid4())


def _legacy_rows(db):
    rows = []
    for period, encoded in db.execute("SELECT period,payload FROM drafts ORDER BY period"):
        raw = json.loads(encoded)
        record_version(raw)
        ship = records.normalize_ship(raw.get("ship"))
        rows.append(dict(period=period, name=ship["name"], imo=ship["imo"]))
    return rows


def _identity(row):
    return row["imo"].casefold(), " ".join(row["name"].casefold().split())


def legacy(path):
    if not path.exists():
        return None
    with closing(sqlite3.connect(path)) as db:
        if not has(db, "drafts") or scoped(db):
            return None
        rows = _legacy_rows(db)
        if len({_identity(row) for row in rows}) > 1:
            return dict(months=rows, token=recovery.database_token(path))
    return None


def schema(db):
    db.execute("CREATE TABLE IF NOT EXISTS drafts (vessel TEXT NOT NULL, period INTEGER, revision INTEGER, "
               "saved TEXT, selected INTEGER, payload TEXT, PRIMARY KEY(vessel,period))")
    db.execute("CREATE TABLE IF NOT EXISTS receipts (vessel TEXT NOT NULL, period INTEGER, request_id TEXT, "
               "revision INTEGER, PRIMARY KEY(vessel,period))")
    db.execute("CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, vessel TEXT NOT NULL, "
               "period INTEGER, revision INTEGER, saved TEXT, selected INTEGER, payload TEXT, kind TEXT, label TEXT)")
    db.execute("CREATE INDEX IF NOT EXISTS by_vessel_month ON versions(vessel,period,kind,id)")


def initialize(db, path, assignments=None, token=None):
    old = has(db, "drafts") and not scoped(db)
    if assignments is not None and (not old or token != recovery.database_token(path)):
        raise ValidationError("本机数据已变化，请重新载入。")
    if old and db.execute("SELECT 1 FROM drafts LIMIT 1").fetchone():
        recovery.backup(path, "upgrade")
    db.execute("PRAGMA synchronous=FULL")
    db.execute("BEGIN IMMEDIATE")
    if not old:
        schema(db)
        return
    rows = _legacy_rows(db)
    if assignments is None:
        if len({_identity(row) for row in rows}) > 1:
            raise ValidationError("请先确认旧月份的船舶归属。")
        key = str(uuid.uuid4())
        assignments = {str(r["period"]): key for r in rows}
    if not isinstance(assignments, dict) or set(assignments) != {str(r["period"]) for r in rows}:
        raise ValidationError("请为每个月份选择船舶。")
    db.execute("CREATE TEMP TABLE mapping (period INTEGER PRIMARY KEY, vessel TEXT)")
    db.executemany("INSERT INTO mapping VALUES (?,?)", [(int(p), validate(k)) for p, k in assignments.items()])
    tables = [name for name in ("drafts","versions","receipts") if has(db, name)]
    for name in tables:
        db.execute(f"ALTER TABLE {name} RENAME TO old_{name}")
    schema(db)
    for name in tables:
        fields = {"drafts":"period,revision,saved,selected,payload",
                  "versions":"id,period,revision,saved,selected,payload,kind,label",
                  "receipts":"period,request_id,revision"}[name]
        # A missing mapping must fail the entire migration, including history.
        db.execute(f"INSERT INTO {name} (vessel,{fields}) SELECT vessel,{fields} "
                   f"FROM old_{name} LEFT JOIN mapping USING(period)")
        db.execute(f"DROP TABLE old_{name}")


def migrate(path, request):
    if not path.exists() or not request.get("assignments"):
        raise ValidationError("请为每个月份选择船舶。")
    with closing(sqlite3.connect(path)) as db, db:
        initialize(db, path, request["assignments"], request.get("token"))
    return {"migrated": True}


def catalog(path):
    if not path.exists():
        return []
    with closing(sqlite3.connect(path)) as db:
        if not has(db, "drafts"):
            return []
        field = "vessel" if scoped(db) else "NULL"
        result = {}
        for key, period, saved, encoded in db.execute(
                f"SELECT {field},period,saved,payload FROM drafts ORDER BY revision DESC"):
            if key not in result:
                ship = records.normalize_ship(json.loads(encoded).get("ship"))
                result[key] = dict(vesselId=key, name=ship["name"], imo=ship["imo"], saved=saved, months=[])
            result[key]["months"].append(period)
        return list(result.values())
