"""Assemble self-contained macOS ARM64 and Windows x64 archives on a Mac."""
import hashlib
import struct
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
VERSION = ET.parse(HERE / "Directory.Build.props").findtext(".//Version")
RELEASE, _, SUFFIX = VERSION.partition("-")
MAJOR, MINOR, PATCH = map(int, RELEASE.split("."))
BUILD = MAJOR * 10000 + MINOR * 1000 + PATCH * 100 + (int(SUFFIX.split(".")[-1]) if SUFFIX else 99)
OUT = ROOT / "dist" / ("OM35-" + VERSION)
SDK = sys.argv[1] if len(sys.argv)>1 else 'dotnet'


def run(*args):
    subprocess.run(args, check=True)


def archive(folder, name):
    path = OUT / (name + ".zip")
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED, compresslevel=5) as package:
        for f in sorted(folder.rglob('*')):
            if f.is_file():
                package.write(f, Path(name)/f.relative_to(folder))
    with zipfile.ZipFile(path) as file:
        if file.testzip() is not None:
            raise RuntimeError("Archive verification failed")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    path.with_suffix('.zip.sha256').write_text(digest + "  " + path.name + "\n")
    print(path)


def publish(rid, dest):
    run(SDK, 'publish', HERE / 'OM35.Desktop', '--no-restore', '--disable-build-servers',
        '-m:1', '-c', 'Release', '-r', rid, '--self-contained', 'true', '-p:DebugType=None','-o',dest)


def main():
    if (OUT / "Mac").exists() or any(OUT.glob("*.zip")):
        raise FileExistsError(f"Existing release in {OUT}. Choose a new version or move it first.")
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        staging = Path(tmp)
        win = staging/'windows'
        publish('win-x64', win)
        (win/'Demo.cmd').write_bytes(b'@echo off\r\nstart "" "%~dp0OM35.exe" --demo\r\n')
        shutil.copy(HERE/'README.md', win/'README.md')
        archive(win, 'OM35-Windows-x64')

        mac = staging/'mac'
        app = mac/'OM35.app'
        contents = app/'Contents'
        resources = contents/'Resources'
        resources.mkdir(parents=True)
        publish('osx-arm64', contents/'MacOS')
        # Pack standard PNG representations as ICNS entries.
        icons = bytearray()
        for size, kind in [(16,b'icp4'), (32,b'icp5'), (64,b'icp6'), (128,b'ic07'),
                           (256,b'ic08'), (512,b'ic09'), (1024,b'ic10')]:
            dest = staging / f'icon-{size}.png'
            subprocess.run(['sips', '-Z', str(size), HERE/'OM35.Desktop/Assets/Brand.png',
                            '--out', dest], check=True, stdout=subprocess.DEVNULL)
            data = dest.read_bytes()
            icons += struct.pack('>4sI',kind,8+len(data)) + data
        (resources/'OM35.icns').write_bytes(struct.pack('>4sI',b'icns',8+len(icons)) + icons)
        (contents/'Info.plist').write_bytes(plistlib.dumps(dict(
            CFBundleName="OM35", CFBundleDisplayName="OM 35", CFBundleExecutable="OM35",
            CFBundleIdentifier="com.om35.workrest.desktop", CFBundlePackageType="APPL",
            CFBundleIconFile="OM35.icns", CFBundleShortVersionString=RELEASE,
            CFBundleVersion=str(BUILD), NSHighResolutionCapable=True)))
        run('codesign','--force','--deep','--sign','-',app)
        run('codesign','--verify','--deep','--strict',app)
        command = mac/'Demo.command'
        command.write_text('#!/bin/sh\nopen -n "$(dirname "$0")/OM35.app" --args --demo\n')
        command.chmod(0o755)
        shutil.copy(HERE/'README.md', mac/'README.md')
        archive(mac, 'OM35-Mac-arm64')
        # A directly runnable local copy. Keep the previous build until verification.
        local = OUT/'Mac'
        shutil.move(mac,local)


if __name__ == "__main__":
    main()
