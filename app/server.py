"""Local HTTP server for the OM 35 work/rest checking application.

Run with ``python app/server.py`` (or ``--no-browser`` for testing).  The
server only listens on 127.0.0.1 and serves a small offline browser UI plus
local JSON/download endpoints.  No network access is required at runtime.
"""
from __future__ import annotations

import argparse
import json
import socket
import shutil
import tempfile
import sqlite3
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import transfer  # noqa: E402
from app.checker import CrewCheckCache  # noqa: E402
from app.constants import MAX_BODY, VERSION  # noqa: E402
from app.drafts import Conflict, DEFAULT_PATH, draft_request  # noqa: E402
from app.records import ValidationError  # noqa: E402
from app.services import analyze_month, build_bootstrap, export_month  # noqa: E402
from app.workbook import WorkbookError  # noqa: E402

STATIC_DIR = ROOT / "app" / "static"
HOST = "127.0.0.1"
DEFAULT_PORT = 8765
DRAFT_PATH = DEFAULT_PATH
LOG_PATH = ROOT / "app.log"
CHECK_CACHE = CrewCheckCache()

JS_MIME = "application/javascript; charset=utf-8"
# Explicit allow-list: only these native ES modules are served. Keeping the
# list in the server (instead of scanning app/static/js) means an unknown or
# traversal-shaped path is a plain 404 and packaging cannot silently expose
# extra files.
JS_MODULES = (
    "app.js",
    "analysis-state.js",
    "analysis.js",
    "events.js",
    "rulebook.js",
    "core/actions.js",
    "core/api.js",
    "core/date.js",
    "core/dom.js",
    "core/store.js",
    "core/history.js",
    "core/i18n.js",
    "domain/page1.js",
    "domain/roster.js",
    "features/crew.js",
    "features/dataset.js",
    "features/drafts.js",
    "features/recovery.js",
    "features/fleet.js",
    "features/display.js",
    "features/export.js",
    "features/grid-input.js",
    "features/grid-menu.js",
    "features/grid-actions.js",
    "domain/range.js",
    "features/page1.js",
    "features/remarks.js",
    "views/crew.js",
    "views/grid.js",
    "views/header.js",
    "views/inspector.js",
    "views/reasons.js",
    "views/refresh.js",
    "views/roster.js",
    "views/summary.js",
)
CSS_FILES = ("components", "grid", "dialogs", "responsive", "motion")
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{f"/css/{name}.css": (f"css/{name}.css", "text/css; charset=utf-8") for name in CSS_FILES},
    **{"/js/" + rel: ("js/" + rel, JS_MIME) for rel in JS_MODULES},
}

BOOTSTRAP: dict | None = None


def _log(message: str) -> None:
    try:
        with LOG_PATH.open("a", encoding="utf-8") as fh:
            fh.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {message}\n")
    except Exception:
        pass


class Handler(BaseHTTPRequestHandler):
    server_version = "OM35Checker/" + VERSION.rsplit(".", 1)[0]
    protocol_version = "HTTP/1.1"

    # -- helpers ---------------------------------------------------------
    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        # Keep the console quiet; real errors are written to app.log.
        if "--verbose" in sys.argv:
            super().log_message(fmt, *args)

    def _send_bytes(
        self,
        status: int,
        data: bytes,
        content_type: str,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            if self.close_connection:
                self.send_header("Connection", "close")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            for key, value in (extra_headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, data, "application/json; charset=utf-8")

    def _reject_post(self, status: int, message: str) -> None:
        """Reject before consuming the body. Never reuse this connection."""
        self.close_connection = True
        self._send_json(status, {"ok": False, "error": message})
        # Let an uploading client receive the response before TCP teardown.
        # Bound both time and bytes even if the declared length is untrusted.
        try:
            self.connection.shutdown(socket.SHUT_WR)
            deadline = time.monotonic() + 1
            remaining = 2 * MAX_BODY
            while remaining > 0 and (timeout := deadline - time.monotonic()) > 0:
                self.connection.settimeout(timeout)
                chunk = self.rfile.read1(min(remaining, 65536))
                if not chunk:
                    break
                remaining -= len(chunk)
        except OSError:
            pass  # Client already disconnected or the drain deadline elapsed.

    def _body_size(self, limit: int) -> int | None:
        lengths = self.headers.get_all("Content-Length", ["0"])
        raw = lengths[0].strip()
        if ("Transfer-Encoding" in self.headers or len(lengths) != 1
                or not raw.isascii() or not raw.isdigit()):
            self._reject_post(400, "请求数据长度不正确")
            return None
        digits = raw.lstrip("0")
        if not digits:
            self._reject_post(400, "请求内容为空")
            return None
        if len(digits) > len(str(limit)) or int(digits) > limit:
            self._reject_post(400, "请求数据过大，无法处理")
            return None
        return int(digits)

    def _read_json(self) -> dict | None:
        length = self._body_size(MAX_BODY)
        if length is None:
            return None
        body = self.rfile.read(length)
        if len(body) != length:
            self._reject_post(400, "请求数据长度不正确")
            return None
        try:
            data = json.loads(body.decode("utf-8"))
        except (ValueError, RecursionError):
            raise ValidationError("请求数据不是有效的 JSON") from None
        if not isinstance(data, dict):
            raise ValidationError("请求数据格式不正确")
        return data

    def _api_bootstrap(self) -> None:
        global BOOTSTRAP
        if BOOTSTRAP is None:
            BOOTSTRAP = build_bootstrap()
        self._send_json(200, BOOTSTRAP)

    def _allow_local(self, header: str | None, content_type="application/json") -> bool:
        host = self.headers.get("Host")
        port = self.server.server_port
        if (host not in (f"127.0.0.1:{port}", f"localhost:{port}")
                or self.headers.get_all("Host") != [host]
                or self.headers.get_all("Origin", []) not in ([], [f"http://{host}"])
                or len(self.headers.get_all("Content-Type", [])) != 1
                or self.headers.get_content_type() != content_type
                or (header and self.headers.get_all(header) != ["1"])):
            self._reject_post(403, "仅允许本机程序执行此操作")
            return False
        return True

    def _api_draft(self, raw: dict) -> None:
        try:
            if "X-OM35-Vessel" in self.headers:
                raw["vesselId"] = self.headers["X-OM35-Vessel"]
            result = draft_request(DRAFT_PATH, raw)
        except ValidationError as exc:
            self._send_json(400, {"error": str(exc)})
        except Conflict as exc:
            self._send_json(409, {"error": str(exc)})
        except sqlite3.OperationalError as exc:
            if getattr(exc, "sqlite_errorcode", None) in (5, 6) or "locked" in str(exc):
                self._send_json(503, {"error": "数据库正在使用，请稍后重试。"})
            else:
                _log("draft failed: " + traceback.format_exc())
                self._send_json(500, {"error": "本地草稿读写失败，请检查磁盘空间和账户权限。"})
        except Exception:
            _log("draft failed: " + traceback.format_exc())
            self._send_json(500, {"error": "本地草稿读写失败，请检查磁盘空间和账户权限。"})
        else:
            self._send_json(200, {"draft": result})

    def _api_transfer(self, raw):
        try:
            with tempfile.TemporaryFile() as output:
                transfer.export_file(DRAFT_PATH, output, raw.get("name"))
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(output.seek(0, 2)))
                self.send_header("Content-Disposition", 'attachment; filename="OM35_Backup.om35bak"')
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                output.seek(0)
                shutil.copyfileobj(output, self.wfile)
        except ValidationError as exc:
            self._send_json(400, {"error": str(exc)})
        except (ConnectionResetError, BrokenPipeError):
            return
        except Exception:
            _log("backup export failed: " + traceback.format_exc())
            self._send_json(500, {"error": "无法导出备份，请检查本机数据及磁盘空间。"})

    def _api_import(self):
        if not self._allow_local("X-OM35-Draft", "application/octet-stream"):
            return
        remaining = self._body_size(transfer.MAX_FILE)
        if remaining is None:
            return
        try:
            with tempfile.TemporaryFile() as source:
                while remaining:
                    part = self.rfile.read(min(remaining, 128 * 1024))
                    if not part:
                        self._reject_post(400, "请求数据长度不正确")
                        return
                    source.write(part)
                    remaining -= len(part)
                source.seek(0)
                result = transfer.import_file(DRAFT_PATH, source, self.headers.get("X-OM35-Mode", "preview"),
                                              self.headers.get("X-OM35-Token"), self.headers.get("X-OM35-Digest"))
            self._send_json(200, result)
        except ValidationError as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception:
            self.close_connection = True
            _log("backup import failed: " + traceback.format_exc())
            self._send_json(500, {"error": "无法导入备份，请检查本机数据及磁盘空间。"})

    def _api_analyze(self, raw: dict) -> None:
        try:
            path = DRAFT_PATH if "X-OM35-Draft" in self.headers else None
            result = analyze_month(raw, draft_path=path, vessel=self.headers.get("X-OM35-Vessel"),
                                   cache=CHECK_CACHE, force=self.headers.get("X-OM35-Check") == "full")
        except ValidationError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:  # pragma: no cover - defensive
            _log("analyze failed: " + traceback.format_exc())
            self._send_json(500, {"ok": False, "error": "检查时发生内部错误：" + str(exc)})
            return
        self._send_json(200, {"ok": True, "analysis": result})

    def _api_export(self, raw: dict) -> None:
        try:
            filename, data = export_month(raw)
        except (ValidationError, WorkbookError) as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:  # pragma: no cover - defensive
            _log("export failed: " + traceback.format_exc())
            self._send_json(500, {"ok": False, "error": "生成 Excel 时发生内部错误：" + str(exc)})
            return
        quoted = quote(filename)
        fallback = quote(filename, safe="").replace("%", "_") or "OM35_export.xlsx"
        headers = {
            "Content-Disposition": (
                f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quoted}"
            ),
            "X-Export-Filename": quoted,
        }
        self._send_bytes(
            200,
            data,
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers,
        )

    # -- HTTP methods ----------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path == "/api/bootstrap":
            try:
                self._api_bootstrap()
            except Exception as exc:  # pragma: no cover - defensive
                _log("bootstrap failed: " + traceback.format_exc())
                self._send_json(500, {"ok": False, "error": "读取示例数据失败：" + str(exc)})
            return
        if path == "/api/health":
            self._send_json(200, {"ok": True, "service": "om35-workrest"})
            return
        if path == "/favicon.ico":
            self._send_bytes(204, b"", "image/x-icon")
            return
        spec = STATIC_FILES.get(path)
        if spec is None:
            self._send_json(404, {"ok": False, "error": "页面不存在"})
            return
        filename, content_type = spec
        target = (STATIC_DIR / filename).resolve()
        if STATIC_DIR.resolve() not in target.parents and target != STATIC_DIR.resolve():
            self._send_json(404, {"ok": False, "error": "页面不存在"})
            return
        try:
            data = target.read_bytes()
        except OSError:
            _log(f"static file missing: {target}")
            self._send_json(500, {"ok": False, "error": "界面文件缺失，请重新解压程序压缩包"})
            return
        self._send_bytes(200, data, content_type)

    def do_HEAD(self) -> None:  # noqa: N802
        self.do_GET()

    def do_POST(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path == "/api/import":
            self._api_import()
            return
        routes = {
            "/api/transfer": (self._api_transfer, "X-OM35-Draft"),
            "/api/draft": (self._api_draft, "X-OM35-Draft"),
            "/api/analyze": (self._api_analyze, "X-OM35-Draft" if "X-OM35-Draft" in self.headers else None),
            "/api/export": (self._api_export, None),
            "/api/shutdown": (self._api_shutdown, "X-OM35-Stop"),
        }
        if path not in routes:
            self._reject_post(404, "接口不存在")
            return
        handler, header = routes[path]
        if not self._allow_local(header):
            return
        try:
            raw = self._read_json()
        except ValidationError as exc:
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        if raw is not None:
            handler(raw)

    def _api_shutdown(self, _raw: dict) -> None:
        """Stop the local server (used by the "Stop" launcher shortcut)."""
        self._send_json(200, {"ok": True})
        threading.Thread(target=self.server.shutdown, daemon=True).start()


def _open_browser(url: str, delay: float = 0.7) -> None:
    def run() -> None:
        time.sleep(delay)
        try:
            opened = webbrowser.open(url)
            if not opened:
                _log(f"browser open returned false for {url}")
        except Exception as exc:
            _log(f"browser open failed for {url}: {exc}")

    threading.Thread(target=run, daemon=True).start()


def _find_existing_instance(port: int) -> int | None:
    """Return the port of an already-running OM35 server near ``port``."""
    if port <= 0:
        return None
    # Never send localhost probes through a system/enterprise proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for candidate in range(port, port + 20):
        url = f"http://{HOST}:{candidate}/api/health"
        try:
            with opener.open(url, timeout=0.25) as response:
                payload = json.loads(response.read().decode("utf-8"))
            if payload.get("service") == "om35-workrest":
                return candidate
        except Exception:
            continue
    return None


def serve(port: int = DEFAULT_PORT, open_browser: bool = True) -> int:
    # Double-clicking the launcher again should reuse the already-running
    # local server instead of starting a second copy on another port.
    if open_browser:
        existing = _find_existing_instance(port)
        if existing is not None:
            url = f"http://{HOST}:{existing}/"
            try:
                print(f"OM 35 工时检查已在运行：{url}", flush=True)
                print("已为您重新打开现有窗口。", flush=True)
            except Exception:
                pass
            _log(f"existing instance at {url}")
            _open_browser(url, delay=0.15)
            return 0
    httpd = None
    chosen = port
    candidates = range(port, port + 20) if port > 0 else [0]
    last_error: OSError | None = None
    for candidate in candidates:
        try:
            httpd = ThreadingHTTPServer((HOST, candidate), Handler)
            chosen = candidate
            break
        except OSError as exc:
            last_error = exc
    if httpd is None:
        raise OSError(f"无法启动本地服务（端口 {port} 附近被占用）：{last_error}")
    httpd.daemon_threads = True
    actual_port = httpd.server_address[1]
    url = f"http://{HOST}:{actual_port}/"
    try:
        print(f"OM 35 工时检查已启动：{url}", flush=True)
        print("请保持本窗口打开；关闭后将停止服务。", flush=True)
    except Exception:
        pass
    _log(f"started: {url}")
    if open_browser:
        _open_browser(url)
    try:
        httpd.serve_forever(poll_interval=0.3)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        _log("stopped")
    return 0


def _fatal(message: str) -> None:
    _log("FATAL: " + message)
    try:
        sys.stderr.write(message + "\n")
    except Exception:
        pass
    if sys.platform == "win32":
        try:
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, message, "OM 35 工时检查", 0x10)
        except Exception:
            pass


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="OM 35 工时检查程序（本地离线版）")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="本地端口，默认 8765")
    parser.add_argument("--no-browser", action="store_true", help="启动后不自动打开浏览器")
    parser.add_argument("--verbose", action="store_true", help="在控制台打印访问日志")
    args = parser.parse_args(argv)
    try:
        return serve(port=args.port, open_browser=not args.no_browser)
    except Exception as exc:  # pragma: no cover - startup failure
        _fatal(f"程序启动失败：{exc}\n\n请确认程序所在文件夹完整（包含 runtime 与 app 两个文件夹），然后重试。")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
