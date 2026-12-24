"""HTTP API tests: exercise the local server the way the browser does."""
import copy
import http.client
import io
import json
import sqlite3
import tempfile
import threading
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
import unittest
import urllib.error
import urllib.parse
import urllib.request

import openpyxl

from app import server
from app.checker import load_sample
from app.page1 import default_page1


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

    def draft(self, payload, origin=None):
        request = urllib.request.Request(
            self.base + "/api/draft", data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "X-OM35-Draft": "1",
                     "Origin": origin or self.base})
        with urllib.request.urlopen(request, timeout=5) as response:
            return json.load(response)["draft"]

    def test_draft_months_and_restore(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp) / "drafts.sqlite3"):
            self.assertIsNone(self.draft({"action": "read"}))
            data = load_sample()
            data["crew"][4]["remarks"]["1"] = "夜航"
            data["page1"][0]["sea"] = "0800-1200"
            saved = self.draft(dict(action="save", revision=0, selected=4, data=data))
            self.assertEqual(self.draft({"action": "read"}), dict(saved, selected=4, data=data))
            data["month"] = 12
            self.assertIsNone(self.draft(dict(action="read", period=202612)))
            self.draft(dict(action="save", revision=0, selected=0, data=data))
            self.assertEqual(self.draft(dict(action="read"))["data"]["month"], 12)
            self.assertEqual(self.draft(dict(action="read", period=202611))["selected"], 4)
            self.assertNotIn("夜航", self.get("/api/bootstrap").read().decode())

    def test_draft_stale_revision_rejected(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp) / "drafts.sqlite3"):
            data = load_sample()
            request = dict(action="save", selected=0, revision=0, data=data)
            request["revision"] = self.draft(request)["revision"]
            data["ship"]["name"] = "NEW"
            self.draft(request)
            data["ship"]["name"] = "STALE"
            with self.assertRaises(urllib.error.HTTPError) as err:
                self.draft(request)
            self.assertEqual(err.exception.code, 409)
            self.assertEqual(self.draft(dict(action="read"))["data"]["ship"]["name"], "NEW")

    def test_draft_rejects_invalid_input(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp) / "drafts.sqlite3"):
            for request in [dict(action="save", data=load_sample(), revision=0, selected=85),
                            dict(action="save", data={}), dict(action="read", period=202613),
                            dict(action="drop")]:
                with self.assertRaises(urllib.error.HTTPError) as err:
                    self.draft(request)
                self.assertEqual(err.exception.code, 400)
            self.assertFalse(server.DRAFT_PATH.exists())

    def test_draft_same_origin_only(self):
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.draft(dict(action="read"), "http://example.invalid")
        self.assertEqual(err.exception.code, 403)
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.post("/api/draft", dict(action="read"))
        self.assertEqual(err.exception.code, 403)

    def test_uninitialized_draft_db_is_empty_until_first_save(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp) / "db"):
            path = server.DRAFT_PATH
            path.touch()
            self.assertIsNone(self.draft({"action": "read"}))
            self.assertEqual(path.stat().st_size, 0)
            with closing(sqlite3.connect(path)) as db:
                db.execute("CREATE TABLE unrelated (id INTEGER)")
            before = path.read_bytes()
            self.assertIsNone(self.draft({"action": "read", "period": 202611}))
            state = load_sample()
            request = urllib.request.Request(
                self.base + "/api/analyze", data=json.dumps(state).encode(),
                headers={"Content-Type": "application/json; charset=utf-8",
                         "Origin": self.base, "X-OM35-Draft": "1"})
            with urllib.request.urlopen(request, timeout=5) as response:
                self.assertTrue(json.load(response)["ok"])
            self.assertEqual(path.read_bytes(), before)
            self.draft(dict(action="save", revision=0, selected=0, data=state))
            self.assertEqual(self.draft({"action": "read"})["data"], state)

    def test_corrupt_draft_db_returns_generic_error_and_logs_traceback(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp) / "db"), \
                patch.object(server, "LOG_PATH", Path(tmp) / "app.log"):
            server.DRAFT_PATH.write_bytes(b"not a database" * 20)
            with self.assertRaises(urllib.error.HTTPError) as err:
                self.draft({"action": "read"})
            self.assertEqual(err.exception.code, 500)
            self.assertNotIn("sqlite", json.load(err.exception)["error"].lower())
            log = server.LOG_PATH.read_text(encoding="utf-8")
            self.assertIn("draft failed: Traceback", log)
            self.assertIn("sqlite3.DatabaseError", log)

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
            server_header = response.headers.get("Server", "")
        self.assertEqual(payload, {"ok": True, "service": "om35-workrest"})
        self.assertEqual(server.Handler.server_version, "OM35Checker/2.11")
        self.assertTrue(server_header.startswith("OM35Checker/2.11"))

    def test_static_assets(self):
        with self.get("/") as response:
            html = response.read().decode("utf-8")
            self.assertEqual(response.headers.get_content_type(), "text/html")
        self.assertIn("OM 35", html)
        self.assertIn("schedule-grid", html)
        self.assertIn("空白为休息", html)
        self.assertIn('<script type="module" src="/js/app.js"></script>', html)
        self.assertNotIn('<script src="/app.js">', html)
        with self.get("/style.css") as response:
            css = response.read().decode("utf-8")
        self.assertIn("--cell-w", css)
        sheets = {path.stem for path in (server.STATIC_DIR / "css").glob("*.css")}
        self.assertEqual(sheets, set(server.CSS_FILES))
        for name in sheets:
            url = f"/css/{name}.css"
            self.assertIn(f'href="{url}"', html)
            with self.get(url) as response:
                self.assertEqual(response.headers.get_content_type(), "text/css")
                body = response.read().decode("utf-8")
                self.assertTrue(body.strip())
                if name == "grid":
                    self.assertIn(".grid-scroll", body)
        self.assertEqual(self.raw_status("/css/unlisted.css"), 404)
        with self.get("/favicon.ico") as response:
            self.assertEqual(response.status, 204)

    def raw_status(self, path):
        conn = http.client.HTTPConnection(server.HOST, self.port, timeout=5)
        try:
            conn.request("GET", path)
            response = conn.getresponse()
            response.read()
            return response.status
        finally:
            conn.close()

    def test_static_es_modules_are_allow_listed(self):
        root = server.STATIC_DIR / "js"
        modules = {path.relative_to(root).as_posix() for path in root.rglob("*.js")}
        self.assertEqual(modules, set(server.JS_MODULES))
        self.assertIn("/js/app.js", server.STATIC_FILES)
        self.assertNotIn("/app.js", server.STATIC_FILES)
        for rel in server.JS_MODULES:
            with self.get("/js/" + rel) as response:
                self.assertEqual(response.status, 200, rel)
                self.assertEqual(response.headers.get_content_type(), "application/javascript")
                self.assertTrue(response.read().decode("utf-8").strip(), rel)
        with self.get("/js/app.js") as response:
            entry = response.read().decode("utf-8")
        self.assertIn("loadBootstrap", entry)
        self.assertIn("scheduleAnalyze", entry)
        with self.get("/js/features/export.js") as response:
            export_js = response.read().decode("utf-8")
        self.assertIn("export async function handleExport", export_js)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get("/app.js")
        self.assertEqual(ctx.exception.code, 404)
        # Unknown module names and traversal-shaped raw requests are both 404:
        # only exact allow-list keys are served, no directory scan or fallback.
        for path in (
            "/js/nope.js",
            "/js/../app/server.py",
            "/js/%2e%2e/app/server.py",
            "/js/..%2f..%2fREADME.md",
        ):
            self.assertEqual(self.raw_status(path), 404, path)

    def test_bootstrap_returns_sample_and_catalog(self):
        with self.get("/api/bootstrap") as response:
            payload = json.loads(response.read())
        self.assertEqual(payload["version"], "2.11.0")
        self.assertEqual(
            payload["limits"],
            {
                "rest24": 10.0,
                "rest7d": 77.0,
                "longRest": 6.0,
                "gapRest": 14.0,
            },
        )
        self.assertEqual(payload["page1"], default_page1())
        self.assertEqual(len(payload["page1"]), 20)
        self.assertEqual(len(payload["sample"]["page1"]), 20)
        self.assertEqual(len(payload["sample"]["crew"]), 14)
        self.assertEqual(payload["sample"]["crew"][0]["sheet"], "MASTER")
        self.assertEqual(len(payload["ranks"]), 22)
        self.assertIn("MLC-003", payload["ruleProfile"]["basis"])
        self.assertNotIn("短休", payload["rules"]["R5"]["description"])
        self.assertEqual(set(payload["rules"]), {"R1", "R2", "R3", "R4", "R5"})
        self.assertIn("10h", payload["rules"]["R1"]["short"])
        self.assertIn("14h", payload["rules"]["R5"]["short"])

    def test_opt_in_cross_month_and_demo_isolation(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "DRAFT_PATH", Path(tmp)/"drafts.sqlite3"):
            current = load_sample()
            current["crew"] = [current["crew"][0]]
            current["crew"][0]["marks"] = ["0"*48]*29 + ["0"*28 + "V"*20]
            other = copy.deepcopy(current)
            other["month"] = 12
            other["crew"][0].update(endDay=31,marks=["V"*20+"0"*28])
            self.draft(dict(action="save",data=other,selected=0,revision=0))
            with self.post("/api/analyze",current) as response:
                self.assertTrue(json.load(response)["analysis"]["ok"])
            req = urllib.request.Request(self.base+"/api/analyze",data=json.dumps(current).encode(),
                    headers={"X-OM35-Draft":"1","Content-Type":"application/json","Origin":self.base})
            with urllib.request.urlopen(req, timeout=5) as response:
                result = json.load(response)["analysis"]["crew"][0]
                self.assertTrue(result["coverage"]["next"])
                self.assertEqual(result["stats"]["maxRestGap"],20)
            req.add_header("Origin","http://other.invalid")
            with self.assertRaises(urllib.error.HTTPError) as exc:
                urllib.request.urlopen(req,timeout=5)
            self.assertEqual(exc.exception.code,403)

    def test_analyze_sample(self):
        state = load_sample()
        with self.post("/api/analyze", state) as response:
            payload = json.loads(response.read())
        self.assertTrue(payload["ok"])
        analysis = payload["analysis"]
        self.assertFalse(analysis["ok"])
        self.assertEqual(analysis["totalViolations"], 10)
        self.assertEqual(analysis["crewsWithViolations"], 7)
        self.assertEqual(len(analysis["crew"]), 14)
        self.assertEqual(analysis["daysInMonth"], 30)
        expected_rules = {"R1", "R2", "R3", "R4", "R5"}
        for crew in analysis["crew"]:
            self.assertEqual(
                set(crew["stats"]),
                {
                    "minRest24", "minRest7d", "minLongestRest24",
                    "maxRestGap", "totals",
                },
            )
            self.assertEqual(set(crew["stats"]["totals"]), {"work", "overtime", "rest"})
            anchored = {}
            for violation in crew["violations"]:
                self.assertIn(violation["rule"], expected_rules)
                anchored.setdefault(str(violation["day"]), set()).add(violation["rule"])
            self.assertEqual(set(crew["rowRules"]), set(anchored))
            for day, rules in crew["rowRules"].items():
                self.assertEqual(set(rules), anchored[day])
        jo = next(crew for crew in analysis["crew"] if crew["sheet"] == "JO")
        self.assertEqual((jo["name"], jo["rank"], jo["ok"]), ("DENG ZHIGUO", "J/O", False))
        self.assertEqual(jo["rowRules"], {"2": ["R3"], "4": ["R4"]})
        self.assertEqual(len(jo["violations"]), 2)
        violation = jo["violations"][1]
        self.assertEqual(
            (violation["rule"], violation["kind"], violation["day"], violation["actual"],
             violation["limit"], violation["window"]["start"], violation["window"]["end"]),
            ("R4", "longestRest24", 4, 5.5, 6.0, "2026-11-04T16:00", "2026-11-05T16:00"),
        )
        self.assertEqual(
            [(p["label"], p["hours"]) for p in violation["restPeriods"]],
            [("11-04 20:30–11-05 02:00", 5.5), ("11-05 02:30–11-05 08:00", 5.5),
             ("11-05 12:00–11-05 13:00", 1.0)],
        )
        self.assertEqual(jo["stats"], {
            "minRest24": 10.5, "minRest7d": 104.0, "minLongestRest24": 5.5,
            "maxRestGap": 4.5,
            "totals": {"work": 250.5, "overtime": 68.5, "rest": 469.5},
        })

    def test_analyze_clean_state(self):
        state = load_sample()
        for person in state["crew"]:
            person.update(startDay=1, endDay=30)
            person["marks"] = ["0" * 48 for _ in range(31)]
            person["remarks"] = {}
        with self.post("/api/analyze", state) as response:
            payload = json.loads(response.read())
        analysis = payload["analysis"]
        self.assertTrue(analysis["ok"])
        self.assertEqual(analysis["totalViolations"], 0)
        self.assertEqual(analysis["crewsWithViolations"], 0)
        for crew in analysis["crew"]:
            self.assertTrue(crew["ok"])
            self.assertEqual(crew["violations"], [])
            self.assertEqual(crew["rowRules"], {})
            self.assertEqual(
                crew["stats"],
                {
                    "minRest24": 24.0,
                    "minRest7d": 168.0,
                    "minLongestRest24": None,
                    "maxRestGap": None,
                    "totals": {"work": 0.0, "overtime": 0.0, "rest": 720.0},
                },
            )

    def test_analyze_all_work_triggers_r1_r2_r4(self):
        state = load_sample()
        state["crew"] = [state["crew"][0]]
        state["crew"][0]["marks"] = ["V" * 48 for _ in range(30)]
        state["crew"][0]["remarks"] = {}
        with self.post("/api/analyze", state) as response:
            payload = json.loads(response.read())
        self.assertTrue(payload["ok"])
        analysis = payload["analysis"]
        self.assertFalse(analysis["ok"])
        self.assertEqual(analysis["totalViolations"], 84)
        self.assertEqual(analysis["crewsWithViolations"], 1)
        crew = analysis["crew"][0]
        self.assertFalse(crew["ok"])
        self.assertEqual(
            {violation["rule"] for violation in crew["violations"]},
            {"R1", "R2", "R4"},
        )
        self.assertEqual(set(crew["rowRules"]["1"]), {"R1", "R2", "R4"})
        self.assertEqual(crew["stats"]["minRest24"], 0.0)
        self.assertEqual(crew["stats"]["minRest7d"], 0.0)
        self.assertEqual(crew["stats"]["minLongestRest24"], 0.0)
        self.assertIsNone(crew["stats"]["maxRestGap"])
        self.assertEqual(crew["stats"]["totals"]["work"], 720.0)

    def test_analyze_invalid_state_returns_chinese_error(self):
        state = load_sample()
        state["crew"] = []
        code, body = self.post_error("/api/analyze", state)
        self.assertEqual(code, 400)
        self.assertFalse(body["ok"])
        self.assertIn("至少需要 1 名人员", body["error"])

    def test_analyze_rejects_more_than_80_crew(self):
        state = load_sample()
        base = state["crew"][0]
        state["crew"] = [
            {**base, "sheet": f"P{i}", "marks": ["0" * 48] * 30, "remarks": {}}
            for i in range(81)
        ]
        code, body = self.post_error("/api/analyze", state)
        self.assertEqual(code, 400)
        self.assertFalse(body["ok"])
        self.assertIn("80", body["error"])

    def test_analyze_rejects_duplicate_sheet_names(self):
        state = load_sample()
        state["crew"] = state["crew"][:2]
        state["crew"][1]["sheet"] = " master "
        code, body = self.post_error("/api/analyze", state)
        self.assertEqual(code, 400)
        self.assertFalse(body["ok"])
        self.assertIn("工作表名重复", body["error"])

    def test_analyze_bad_json(self):
        code, body = self.post_error("/api/analyze", None, raw=b"{not-json")
        self.assertEqual(code, 400)
        self.assertIn("JSON", body["error"])

    def test_analyze_and_export_reject_nonlocal_or_non_json_before_parsing(self):
        valid = {"Content-Type": "application/json", "Origin": self.base}
        sample = json.dumps(load_sample()).encode()
        for path in ("/api/analyze", "/api/export"):
            for headers in (
                {"Origin": "https://other.invalid", "Content-Type": "text/plain"},
                dict(valid, Origin="https://other.invalid"), dict(valid, Origin="null"),
                dict(valid, Host="other.invalid", Origin="http://other.invalid"),
                {**valid, "Content-Type": "text/plain"}, {"Origin": self.base},
            ):
                with self.subTest(path=path, headers=headers), closing(
                    http.client.HTTPConnection(server.HOST, self.port, timeout=5)
                ) as conn:
                    body = sample if headers.get("Content-Type") == "text/plain" else b"invalid JSON"
                    conn.request("POST", path, body, headers)
                    with conn.getresponse() as response:
                        self.assertEqual(response.status, 403)
                        self.assertEqual(response.getheader("Connection"), "close")
                        response.read()

    def test_rejected_post_with_unread_body_closes_connection(self):
        for path, headers, status in (
            ("/api/nope", {}, 404),
            ("/api/analyze", {"X-OM35-Draft": "0"}, 403),
            ("/api/analyze", {"Content-Length": "invalid"}, 400),
            ("/api/export", {"Content-Length": "0"}, 400),
            ("/api/export", {"Transfer-Encoding": "chunked"}, 400),
        ):
            with self.subTest(path=path, headers=headers), closing(
                http.client.HTTPConnection(server.HOST, self.port, timeout=5)
            ) as conn:
                conn.request("POST", path, b"{}", {"Content-Type": "application/json", **headers})
                with conn.getresponse() as response:
                    self.assertEqual(response.status, status)
                    self.assertEqual(response.getheader("Connection"), "close")
                    self.assertIn("error", json.load(response))

    def test_oversize_post_closes_and_client_can_reconnect(self):
        headers = {"Content-Type": "application/json"}
        body = b" " * (9 * 1024 * 1024)
        with closing(http.client.HTTPConnection(server.HOST, self.port, timeout=5)) as conn:
            for path in ("/api/export", "/api/analyze", "/api/draft"):
                with self.subTest(path=path):
                    extra = {"X-OM35-Draft": "1"} if path == "/api/draft" else {}
                    conn.request("POST", path, body, {**headers, **extra})
                    with conn.getresponse() as response:
                        self.assertEqual(response.status, 400)
                        self.assertEqual(response.getheader("Connection"), "close")
                        self.assertIn("过大", json.load(response)["error"])
                    self.assertIsNone(conn.sock)
                    conn.request("GET", "/api/health")
                    with conn.getresponse() as response:
                        self.assertTrue(json.load(response)["ok"])

    def test_exact_limit_consumed_and_keep_alive_preserved(self):
        with closing(http.client.HTTPConnection(server.HOST, self.port, timeout=5)) as conn:
            body = json.dumps(load_sample()).encode().ljust(server.MAX_BODY)
            conn.request("POST", "/api/analyze", body, {"Content-Type": "application/json"})
            sock = conn.sock
            with conn.getresponse() as response:
                self.assertTrue(json.load(response)["ok"])
            conn.request("GET", "/api/health")
            self.assertIs(conn.sock, sock)
            with conn.getresponse() as response:
                self.assertTrue(json.load(response)["ok"])

    def test_page1_plan_is_carried_but_does_not_change_analysis(self):
        state = load_sample()
        with self.post("/api/analyze", state) as response:
            baseline = json.loads(response.read())["analysis"]
        planned = load_sample()
        plan = copy.deepcopy(default_page1())
        for row in plan:
            row["sea"] = "0800-1200"
            row["port"] = "1300-1700"
        self.assertNotEqual(plan, default_page1())
        planned["page1"] = plan
        with self.post("/api/analyze", planned) as response:
            payload = json.loads(response.read())
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["analysis"], baseline)
        # Older payloads without page1 fall back to the 20-row default plan.
        legacy = load_sample()
        legacy.pop("page1")
        with self.post("/api/analyze", legacy) as response:
            legacy_payload = json.loads(response.read())
        self.assertTrue(legacy_payload["ok"])
        self.assertEqual(legacy_payload["analysis"], baseline)

    def test_invalid_page1_is_rejected_by_analyze_and_export(self):
        wrong_rank = default_page1()
        wrong_rank[0]["rank"] = "AB"
        missing_sea = default_page1()
        del missing_sea[0]["sea"]
        bad_time = default_page1()
        bad_time[0]["sea"] = "0800-2500"
        cases = [
            ("not a list", {"rows": []}),
            ("19 rows", default_page1()[:19]),
            ("wrong rank", wrong_rank),
            ("missing sea", missing_sea),
            ("bad time", bad_time),
        ]
        for label, plan in cases:
            with self.subTest(case=label):
                state = load_sample()
                state["page1"] = plan
                code, body = self.post_error("/api/analyze", state)
                self.assertEqual(code, 400)
                self.assertFalse(body["ok"])
                self.assertIn("PAGE 1", body["error"])
                code, body = self.post_error("/api/export", state)
                self.assertEqual(code, 400)
                self.assertFalse(body["ok"])
                self.assertIn("PAGE 1", body["error"])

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

    def test_export_ignores_legacy_palette(self):
        state = load_sample()
        state.update(xPalette="xls", crew=state["crew"][:1])
        with self.post("/api/export", state) as response:
            data = response.read()
        wb = openpyxl.load_workbook(io.BytesIO(data))
        rule = wb["MASTER"].conditional_formatting["C8:AX39"][0]
        self.assertEqual(rule.dxf.font.color.rgb, "FF0000CC")
        self.assertEqual(wb["MASTER"].sheet_view.view, "pageLayout")
        wb.close()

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
            url = f"http://{server.HOST}:{port}/api/shutdown"
            headers = {"Content-Type": "application/json", "X-OM35-Stop": "1"}
            for invalid in ({"Content-Type": "application/json"}, dict(headers, Origin="null"),
                            dict(headers, Host="example.invalid"), {**headers, "Content-Type":"text/plain"}):
                with self.assertRaises(urllib.error.HTTPError) as exc:
                    urllib.request.urlopen(urllib.request.Request(url, data=b"{}", headers=invalid), timeout=3)
                self.assertEqual(exc.exception.code, 403)
                self.assertTrue(thread.is_alive())
            request = urllib.request.Request(
                f"http://{server.HOST}:{port}/api/shutdown",
                data=b"{}",
                headers=headers,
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
