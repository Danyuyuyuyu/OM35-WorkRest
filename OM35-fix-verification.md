# OM35-WorkRest 后端缺陷修复复核

复核时间：2026-12-24 12:24（Asia/Shanghai）。对象：原审计报告 [OM35-backend-audit.md](OM35-backend-audit.md) 中的 B-1 至 B-4。

在审计报告生成之后，工作树于 12:19 修改了 [app/server.py](app/server.py) 和 [app/drafts.py](app/drafts.py)，12:21 修改了 [tests/test_server.py](tests/test_server.py)；其它后端的领域文件未改动。

## 结论

**原报告的 4 个问题全部已修复，未发现修复引入的新回归。** 测试由 135 个增加到 141 个，使用 bundled Python 3.12 运行 `python -m unittest discover -s tests -v`：`Ran 141 tests in 20.367s — OK`。

| 编号 | 原问题 | 状态 | 复核依据 |
|---|---|---|---|
| B-1 | 超大请求体污染 keep-alive 连接 | 已修复 | 原 9 MiB 复现现在先收到 400（带 `Connection: close`），旧连接关闭，客户端重连后下一次请求正常 |
| B-2 | analyze/export 缺 Origin/Content-Type 校验 | 已修复 | 原 `Origin: http://evil.example` + `text/plain` 复现现在返回 403；正常同源/无 Origin 本机请求仍为 200 |
| B-3 | 空 SQLite 草稿库读取 500 | 已修复 | `sqlite_master` schema 检查只读返回 `None`，不创建/改动空库；首次 save 仍能初始化 |
| B-4 | 草稿 500 不写日志 | 已修复 | 500 分支现写 `draft failed: Traceback`；新增测试验证日志含 `sqlite3.DatabaseError` |

## 逐项复核

### B-1 — 已修复

- [app/server.py:150-167](app/server.py#L150-L167) 新增 `_reject_post()`：先设 `close_connection = True`，发送带 `Connection: close` 的响应，再 `shutdown(SHUT_WR)`，并在 **1 秒 / 16 MiB 上限**内排空客户端仍在发送的请求体，避免未读正文被当成下一条请求。
- [app/server.py:313-333](app/server.py#L313-L333) 的 `do_POST` 把四个已知路由和未知路径都统一接到 `_allow_local` / `_read_json`；`_read_json` 在所有拒绝分支都用 `_reject_post`（[app/server.py:169-194](app/server.py#L169-L194)），不再抛错后直接 400。
- 同一文件的 `_send_bytes` 现在会在 `close_connection` 为真时加 `Connection: close`（[app/server.py:134-135](app/server.py#L134-L135)）。
- 原复现脚本已重跑：`POST /api/export` 9 MiB → **400** `请求数据过大，无法处理`；随后同一 `HTTPConnection` 发起的新请求会自动重连并得到 200，之前的 `ConnectionResetError` 不再出现。

### B-2 — 已修复

- [app/server.py:202-213](app/server.py#L202-L213) 的 `_allow_local(header)` 已改为所有 POST 的共同入口：Host 必须是当前端口对应的 `127.0.0.1` 或 `localhost`、Host 不能重复、`Origin` 只能缺省或精确等于 `http://{host}`、必须恰好有一个 `application/json` 的 `Content-Type`；草稿/停止接口还要求对应的自定义头恰好为 `1`。
- [app/server.py:313-326](app/server.py#L313-L326) 为 `/api/draft`、`/api/analyze`、`/api/export`、`/api/shutdown` 都指定了所需头；只有存在 `X-OM35-Draft` 时，`/api/analyze` 才要求并校验它。交叉源响应依然没有 CORS 许可头。
- 原复现：`Origin: http://evil.example` + `Content-Type: text/plain` → 现在 **403**。正常同源请求（包括正常的 `application/json; charset=utf-8`）仍能成功；本机无 Origin 的 CLI 调用仍可通过（这是设计保留的兼容路径，浏览器跨源请求会带 Origin）。
- 新测试 `test_analyze_and_export_reject_nonlocal_or_non_json_before_parsing` 覆盖了错误 Origin、`null` Origin、错误 Host、错误 Content-Type、缺失 Content-Type。

### B-3 — 已修复

- [app/drafts.py:39-44](app/drafts.py#L39-L44) 在读取前查询 `sqlite_master`，没有 `drafts` 表就直接返回 `None`。空文件、只有无关表的库都读为空草稿，文件字节不变；之后正常 `save` 仍会 `CREATE TABLE IF NOT EXISTS` 建表。
- 真正损坏的 SQLite 仍会返回 500，并保留对正常 SQLite 错误的传播；新测试验证了该路径和日志。

### B-4 — 已修复

- [app/server.py:222-224](app/server.py#L222-L224) 的通用异常分支新增 `_log("draft failed: " + traceback.format_exc())`，与 analyze/export 的日志策略一致；新测试验证损坏草稿库的 500 响应同时写入带 `sqlite3.DatabaseError` 的 traceback。

## 新增测试（6 个）

- `test_uninitialized_draft_db_is_empty_until_first_save`（B-3）
- `test_corrupt_draft_db_returns_generic_error_and_logs_traceback`（B-4）
- `test_analyze_and_export_reject_nonlocal_or_non_json_before_parsing`（B-2）
- `test_rejected_post_with_unread_body_closes_connection`（B-1）
- `test_oversize_post_closes_and_client_can_reconnect`（B-1）
- `test_exact_limit_consumed_and_keep_alive_preserved`（B-1 边界：恰好 8 MiB 的请求仍被接受，keep-alive 保持不变）

## 其它同步改动

- `_read_json` 现在拒绝重复/非数字 `Content-Length`、`Transfer-Encoding` 请求，捕获 `RecursionError`；未知 POST 路由改为 `_reject_post` 后关闭连接。
- 修复后仍保留的限制：`_reject_post` 的排空只有 1 秒 / 16 MiB，极端大或极慢的上传会在响应发出后关连接（符合预期，不阻塞其它请求）；`app/stop.py` 的集成行为仍无直接自动化测试（原报告的遗留测试缺口未变）。
