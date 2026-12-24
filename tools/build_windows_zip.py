#!/usr/bin/env python3
"""Stage the portable Windows package and build the release ZIP.

The Windows runtime (Python 3.12 embeddable) is
prepared once under ``build/win/stage/OM35-WorkRest/runtime``.  This script
copies that runtime together with the current application sources, docs and
launchers, writes a fresh ``python312._pth``, and produces:

    dist/OM35-WorkRest-Windows-x64.zip
    dist/OM35-WorkRest-Windows-x64.zip.sha256

Usage:
    python tools/build_windows_zip.py
"""
from __future__ import annotations

import hashlib
import json
import io
import shutil
import sys
import zipfile
from pathlib import Path
from typing import NoReturn

ROOT = Path(__file__).resolve().parent.parent
RUNTIME_SRC = ROOT / "build" / "win" / "stage" / "OM35-WorkRest" / "runtime"
STAGE_ROOT = ROOT / "build" / "win" / "package"
STAGE = STAGE_ROOT / "OM35-WorkRest"
DIST = ROOT / "dist"
ZIP_NAME = "OM35-WorkRest-Windows-x64.zip"

LAUNCHERS = ("Start-OM35.bat", "Stop-OM35.bat")
DOCS = ("README.md", "使用说明.txt")


def _fail(message: str) -> NoReturn:
    print(f"错误：{message}", file=sys.stderr)
    raise SystemExit(2)


def _copy_tree(src: Path, dst: Path, skip_names: set[str]) -> None:
    if not src.is_dir():
        _fail(f"找不到目录 {src}")
    shutil.copytree(
        src,
        dst,
        ignore=shutil.ignore_patterns(*skip_names),
        dirs_exist_ok=True,
    )


def _crlf(text: str) -> bytes:
    return text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8")


def prepare_demo() -> None:
    """Keep private inputs and historical screenshots out of portable builds."""
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from app.workbook import sanitized_template

    assets = STAGE / "app" / "assets"
    sample_path = assets / "sample.json"
    sample = json.loads(sample_path.read_text(encoding="utf-8"))
    private = [p["name"] for p in sample["crew"]]
    private.extend([sample["ship"]["name"], sample["ship"]["imo"]])
    sample["ship"] = {"name": "DEMO VESSEL", "imo": "", "flag": "LIBERIA"}
    for i, person in enumerate(sample["crew"], 1):
        person.update(name=f"DEMO CREW {i:02d}", sheet=f"CREW {i:02d}", crewId="", remarks={}, events=[])
    sample_path.write_text(json.dumps(sample, ensure_ascii=False, indent=2), encoding="utf-8")
    template_path = assets / "template.xlsx"
    data = sanitized_template(template_path)
    template_path.write_bytes(data)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        contents = [archive.read(n) for n in archive.namelist()]
    contents.extend((STAGE / name).read_bytes() for name in DOCS)
    contents.extend(p.read_bytes() for p in (STAGE / "app").rglob("*") if p.is_file())
    if any(value and value.encode() in part for value in private for part in contents):
        _fail("发布内容仍包含原示例个人或船舶信息")


def stage_package() -> None:
    if not RUNTIME_SRC.is_dir():
        _fail(
            "找不到 Windows 运行库 build/win/stage/OM35-WorkRest/runtime。\n"
            "请按 README「重新生成 Windows 包」准备 Python 3.12 embeddable 后再运行本脚本。"
        )
    for name in ("sqlite3.dll", "_sqlite3.pyd", "_elementtree.pyd", "pyexpat.pyd", "python312.dll", "vcruntime140.dll"):
        if not (RUNTIME_SRC / name).is_file():
            _fail(f"缺少运行库文件 {name}")
    for name in DOCS:
        if not (ROOT / name).is_file():
            _fail(f"缺少发布文档 {name}")
    if STAGE_ROOT.exists():
        shutil.rmtree(STAGE_ROOT)
    STAGE.mkdir(parents=True)

    print("复制运行库 ...")
    _copy_tree(RUNTIME_SRC, STAGE / "runtime", {"__pycache__", "*.pyc", ".DS_Store", "site-packages"})

    print("复制应用源码 ...")
    _copy_tree(
        ROOT / "app",
        STAGE / "app",
        {"__pycache__", "*.pyc", ".DS_Store", "*.sqlite3*", "*.log"},
    )

    for name in DOCS:
        shutil.copy2(ROOT / name, STAGE / name)
    prepare_demo()
    for name in LAUNCHERS:
        text = (ROOT / name).read_text(encoding="utf-8")
        (STAGE / name).write_bytes(_crlf(text))

    # UTF-8 BOM helps older Notepad versions detect the Chinese text.
    txt = STAGE / "使用说明.txt"
    txt.write_bytes(b"\xef\xbb\xbf" + _crlf(txt.read_text(encoding="utf-8-sig")))

    # Only the embedded standard library and adjacent extension modules.
    (STAGE / "runtime" / "python312._pth").write_bytes(_crlf("python312.zip\n.\n"))

    required = [
        STAGE / "Start-OM35.bat",
        STAGE / "Stop-OM35.bat",
        STAGE / "README.md",
        STAGE / "使用说明.txt",
        STAGE / "app" / "server.py",
        STAGE / "app" / "assets" / "template.xlsx",
        STAGE / "app" / "assets" / "sample.json",
        STAGE / "app" / "static" / "index.html",
        STAGE / "runtime" / "pythonw.exe",
        STAGE / "runtime" / "python.exe",
        STAGE / "runtime" / "python312.zip",
        STAGE / "app" / "services.py",
        STAGE / "app" / "migrations.py",
        STAGE / "app" / "drafts.py",
        STAGE / "app" / "recovery.py",
        STAGE / "app" / "fleet.py",
        STAGE / "app" / "transfer.py",
        STAGE / "app" / "static" / "js" / "features" / "fleet.js",
        STAGE / "app" / "static" / "js" / "features" / "recovery.js",
        STAGE / "app" / "workbook" / "__init__.py",
        STAGE / "app" / "static" / "js" / "core" / "actions.js",
    ]
    missing = [str(p.relative_to(STAGE)) for p in required if not p.exists()]
    if missing:
        _fail("打包缺少文件：" + ", ".join(missing))
    # Guard against shipping local logs or caches.
    for junk in STAGE.rglob("__pycache__"):
        shutil.rmtree(junk, ignore_errors=True)
    for log in STAGE.glob("*.log"):
        log.unlink()


def build_zip() -> tuple[Path, str, int]:
    DIST.mkdir(exist_ok=True)
    zip_path = DIST / ZIP_NAME
    files = sorted(p for p in STAGE.rglob("*") if p.is_file())
    with zipfile.ZipFile(
        zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6
    ) as zf:
        for path in files:
            arcname = Path("OM35-WorkRest") / path.relative_to(STAGE)
            zf.write(path, arcname.as_posix())
    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    (DIST / (ZIP_NAME + ".sha256")).write_text(
        f"{digest}  {ZIP_NAME}\n", encoding="utf-8"
    )
    return zip_path, digest, len(files)


def main() -> int:
    stage_package()
    zip_path, digest, count = build_zip()
    size_mb = zip_path.stat().st_size / (1024 * 1024)
    print(f"已生成：{zip_path}")
    print(f"文件数：{count}，ZIP 大小：{size_mb:.1f} MB")
    print(f"SHA-256：{digest}")
    print("校验命令（macOS/Linux）：shasum -a 256 dist/" + ZIP_NAME)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
