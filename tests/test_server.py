"""HTTP API tests: exercise the local server the way the browser does."""
import io
import json
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request

import openpyxl

from app import server
from app.checker import load_sample


class ServerApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.ThreadingHTTPServer((server.HOST, 0), server.Handler)
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        cls.base = f"http://{server.HOST}:{cls.port}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=3)

    def get(self, path):
        return urllib.request.urlopen(self.base + path, timeout=5)

    def post(self, path, payload, raw=None):
        data = raw if raw is not None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            self.base + path,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        return urllib.request.urlopen(request, timeout=30)

    def post_error(self, path, payload, raw=None):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.post(path, payload, raw=raw)
        body = json.loads(ctx.exception.read().decode("utf-8"))
        return ctx.exception.code, body

    def test_health(self):
        with self.get("/api/health") as response:
            payload = json.loads(response.read())
        self.assertEqual(payload, {"ok": True, "service": "om35-workrest"})

    def test_static_assets(self):
        with self.get("/") as response:
            html = response.read().decode("utf-8")
            self.assertEqual(response.headers.get_content_type(), "text/html")
        self.assertIn("OM 35", html)
        self.assertIn("schedule-grid", html)
        with self.get("/style.css") as response:
            css = response.read().decode("utf-8")
        self.assertIn(".grid-scroll", css)
        with self.get("/app.js") as response:
            js = response.read().decode("utf-8")
        self.assertIn("function handleExport", js)
        with self.get("/favicon.ico") as response:
            self.assertEqual(response.status, 204)

    def test_bootstrap_returns_sample_and_catalog(self):
        with self.get("/api/bootstrap") as response:
            payload = json.loads(response.read())
        self.assertEqual(payload["version"], "1.0.0")
        self.assertEqual(payload["limits"]["rest24"], 10)
        self.assertEqual(payload["limits"]["rest7d"], 77)
        self.assertEqual(len(payload["sample"]["crew"]), 14)
        self.assertEqual(payload["sample"]["crew"][0]["sheet"], "MASTER")
        self.assertEqual(len(payload["ranks"]), 22)
        self.assertEqual(set(payload["rules"]), {"A", "B", "C", "D", "E"})
        self.assertIn("10h", payload["rules"]["A"]["short"])

    def test_analyze_sample(self):
        state = load_sample()
        with self.post("/api/analyze", state) as response:
            payload = json.loads(response.read())
        self.assertTrue(payload["ok"])
        analysis = payload["analysis"]
        self.assertFalse(analysis["ok"])
        self.assertEqual(analysis["totalViolations"], 4)
        self.assertEqual(analysis["crewsWithViolations"], 3)
        self.assertEqual(analysis["daysInMonth"], 30)
        self.assertTrue(all("rowRules" in crew for crew in analysis["crew"]))

    def test_analyze_clean_state(self):
        state = load_sample()
        for person in state["crew"]:
            person["marks"] = ["0" * 48 for _ in range(31)]
            person["remarks"] = {}
        with self.post("/api/analyze", state) as response:
            payload = json.loads(response.read())
        self.assertTrue(payload["analysis"]["ok"])
        self.assertEqual(payload["analysis"]["totalViolations"], 0)

    def test_analyze_invalid_state_returns_chinese_error(self):
        state = load_sample()
        state["crew"] = []
        code, body = self.post_error("/api/analyze", state)
        self.assertEqual(code, 400)
        self.assertFalse(body["ok"])
        self.assertIn("至少需要 1 名人员", body["error"])

    def test_analyze_bad_json(self):
        code, body = self.post_error("/api/analyze", None, raw=b"{not-json")
        self.assertEqual(code, 400)
        self.assertIn("JSON", body["error"])

    def test_export_sample_roundtrip(self):
        state = load_sample()
        state["ship"] = {"name": "API TEST", "imo": "9876543", "flag": "PANAMA"}
        with self.post("/api/export", state) as response:
            data = response.read()
            self.assertEqual(
                response.headers.get_content_type(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
            header = response.headers.get("X-Export-Filename")
        self.assertTrue(data.startswith(b"PK"))
        filename = urllib.parse.unquote(header)
        self.assertEqual(filename, "OM35_工时检查_2026-11_API_TEST.xlsx")
        wb = openpyxl.load_workbook(io.BytesIO(data))
        self.assertEqual(wb.sheetnames[0], "PAGE 1")
        self.assertEqual(wb.sheetnames[-1], "PAGE 3")
        self.assertEqual(len(wb.sheetnames), 16)
        self.assertIn("API TEST", wb["PAGE 1"]["B7"].value)
        self.assertIn("9876543", wb["PAGE 1"]["X7"].value)
        self.assertIn("PANAMA", wb["PAGE 1"]["AT7"].value)
        self.assertEqual(wb["MASTER"]["AM5"].value, "WANG XIQIN")
        self.assertEqual(wb["MASTER"]["B5"].value, " API TEST")
        self.assertEqual(len(wb["PAGE 3"]._images), 1)

    def test_export_invalid_state(self):
        state = load_sample()
        state["year"] = 1999
        code, body = self.post_error("/api/export", state)
        self.assertEqual(code, 400)
        self.assertIn("年份", body["error"])

    def test_unknown_post_path(self):
        code, body = self.post_error("/api/nope", {"x": 1})
        self.assertEqual(code, 404)
        self.assertIn("接口不存在", body["error"])

    def test_existing_instance_detection(self):
        self.assertEqual(server._find_existing_instance(self.port), self.port)
        self.assertIsNone(server._find_existing_instance(0))

    def test_shutdown_endpoint_stops_its_own_server(self):
        httpd = server.ThreadingHTTPServer((server.HOST, 0), server.Handler)
        httpd.daemon_threads = True
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            request = urllib.request.Request(
                f"http://{server.HOST}:{port}/api/shutdown",
                data=b"{}",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=5) as response:
                payload = json.loads(response.read())
            self.assertTrue(payload["ok"])
            thread.join(timeout=5)
            self.assertFalse(thread.is_alive())
        finally:
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
