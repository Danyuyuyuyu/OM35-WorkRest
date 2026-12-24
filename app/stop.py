"""Stop the local OM 35 checker server (called by Stop-OM35.bat).

Only talks to 127.0.0.1; scans the same small port range the launcher uses.
"""
from __future__ import annotations

import json
import urllib.request

HOST = "127.0.0.1"
PORTS = range(8765, 8785)


def main() -> int:
    # Never send localhost probes through a system/enterprise proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for port in PORTS:
        try:
            with opener.open(f"http://{HOST}:{port}/api/health", timeout=0.25) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            if payload.get("service") != "om35-workrest":
                continue
            request = urllib.request.Request(
                f"http://{HOST}:{port}/api/shutdown",
                data=b"{}",
                headers={"Content-Type": "application/json", "X-OM35-Stop": "1",
                         "Origin": f"http://{HOST}:{port}"},
                method="POST",
            )
            with opener.open(request, timeout=3) as resp:
                resp.read()
            print(f"已停止 OM 35 工时检查（端口 {port}）。")
            return 0
        except Exception:
            continue
    print("未发现正在运行的程序，可能已经关闭。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
