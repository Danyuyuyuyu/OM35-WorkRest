# OM35-WorkRest 后端架构与缺陷审计（v2.6.1，工作树）

> 修复复核（2026-12-24 12:24）：B-1 至 B-4 已由 12:19 的修改修复，详见 [OM35-fix-verification.md](OM35-fix-verification.md)。本报告正文是修复前的审计快照，所引行号对应修复前源码。

审计日期：2026-12-24。范围：`app/` 下后端源码（约 2,618 行）、对应测试与 README；只读审查，没有修改应用代码或测试。
当前 git HEAD 为 `abcfddb`（v2.3.0），v2.6.1 的全部改动尚在工作树中，因此本报告的路径/行号以**当前工作树**为准。

## 结论摘要

- 后端是单进程、仅监听 127.0.0.1 的本地 HTTP 服务；标准库 OOXML 改写、SQLite 草稿、纯函数检查引擎三层分离，边界清楚。
- **未发现 R1–R5 判定逻辑的功能性错误。** 135 个测试全部通过；用独立暴力 oracle 对 500 组随机状态（含跨月和部分在船）回放，R1–R5 的窗口、数值与判定零差异。对 `normalize_state` 的 4,000 次随机畸形输入变异也没有出现未捕获异常。
- 找到 4 个可复现的健壮性/安全问题（下表 B-1 至 B-4），均为局部修补即可；没有发现会导致错误合规结论、数据丢失或远程代码执行的缺陷。

| ID | 级别 | 问题 | 位置 |
|---|---|---|---|
| B-1 | 中 | 大于 8 MiB 的请求体在返回 400 时没有读取也没有关闭连接，污染 HTTP/1.1 keep-alive 连接 | [app/server.py:147-156](app/server.py#L147-L156) |
| B-2 | 低-中 | `/api/analyze`、`/api/export` 不校验 Origin/Content-Type，任意网页可用 no-cors simple request 触发本地计算 | [app/server.py:198-249](app/server.py#L198-L249) |
| B-3 | 低 | 已存在但没有 `drafts` 表的空 SQLite 文件会让草稿读取 500，且无法自行恢复读取 | [app/drafts.py:31-43](app/drafts.py#L31-L43) |
| B-4 | 低 | `/api/draft` 的 500 分支完全不写日志，与 analyze/export 不一致 | [app/server.py:187-194](app/server.py#L187-L194) |

## 1. 后端架构

### 1.1 进程、接口与数据流

[app/server.py](app/server.py)（426 行）用 `ThreadingHTTPServer` + `BaseHTTPRequestHandler` 提供本地 HTTP、静态文件和 API，绑定 `127.0.0.1`，默认端口 8765，最多向上顺延 20 个端口；`serve()` 在启用浏览器启动时会探测已有实例并复用。无框架、无数据库服务、无外网依赖。

```text
浏览器（app/static 下的原生 ES modules）
  ├─ GET  /api/bootstrap → build_bootstrap() → 示例、RANKS、RULES、page1 ...（进程内缓存）
  ├─ POST /api/draft     → records.normalize_state → drafts.draft_request(SQLite)
  ├─ POST /api/analyze   → normalize_state →（可选）读相邻月草稿 → checker.check_all
  ├─ POST /api/export    → normalize_state → workbook.build_workbook → xlsx bytes
  ├─ POST /api/shutdown  → 停止服务（仅 stop.py 使用）
  └─ GET  /api/health、静态文件白名单
```

- **HTTP/输入层**：`_read_json` 限制 8 MiB、必须是 dict；`normalize_state` 是唯一入口校验器（`ValidationError → 400`）。会调用 `_allow_local` 的只有 `/api/draft`、`/api/shutdown` 和带 `X-OM35-Draft` 头的 `/api/analyze`。
- **领域模型/校验**：[app/records.py](app/records.py)（321 行）把任意 JSON 规范化为 `{ship, year, month, page1, crew[]}`：日期、值班标识、48 格/天 × 31 天 marks、事件、补休、备注、员工/页签唯一性。`page1` 交给 [app/page1.py](app/page1.py)（332 行）解析 20 个固定岗位的排班文本并规范化。
- **规则引擎**：[app/checker.py](app/checker.py)（351 行）纯函数。`_active_marks` 取人在船区间；`_context` 通过 `neighbor_periods` 从相邻月（同 IMO，否则同日规范化船名；同 crewId，否则唯一姓名）取前后缓冲段；`analyze_crew` 把 before+active+after 拼成半小时序列，复用同一套滑窗生成 R1–R5 的违规窗口；`check_all` 汇总覆盖率 notes、统计与每人结果。阈值/文案的唯一来源是 [app/constants.py](app/constants.py)。
- **草稿持久化**：[app/drafts.py](app/drafts.py)（71 行）每 `YYYYMM` 一行（主键 period），payload 是规范化后的 JSON；SQLite `PRAGMA synchronous=FULL` + `BEGIN IMMEDIATE`，写入用 `revision == 当前 period 的 revision` 做乐观并发控制；全表 `MAX(revision)+1` 派新版本号。路径为 `%LOCALAPPDATA%`（或 `~/.local/share`）下的 `OM35-WorkRest/drafts.sqlite3`。
- **导出**：[app/workbook.py](app/workbook.py)（997 行）用 zipfile + ElementTree 直接改模板 OOXML，先内存内清除模板个人信息，再克隆人员页、写单元格、重建 sharedStrings/关系/公式缓存；导出不落盘（生成 bytes 后返回）。
- **停止脚本**：[app/stop.py](app/stop.py)（41 行）扫描 8765–8784 的 `/api/health`，找到本服务后发送带 `X-OM35-Stop: 1` 的同源 JSON POST。该脚本没有自动化测试。

### 1.2 架构评价

**做得好的地方：** 校验规范化与规则计算分离，规则引擎是确定性纯函数，可独立复算；导出从固定模板/常量派生，不信任先前 Excel 缓存（所有 131 个公式缓存值重算）；本地服务的静态文件白名单、Host 比对、CSRF 自定义头（草稿/关闭接口）、`no-store`、`nosniff` 都到位；随机 oracle/输入变异测试显示主要边界考虑充分。

**需要注意的结构性点：**
- 服务是单进程、内存内同步计算（ThreadingHTTPServer 多线程，但无任务限制/限流）；畸形或超大的请求会直接影响同一进程，B-1/B-2 就属于这一类。
- 草稿表没有 schema/version 迁移；`recordVersion: 3` 只是写进 payload 的字段，读取时不校验，旧版兼容转换目前只有 `B`/`?` → `0`（[app/drafts.py:46-59](app/drafts.py#L46-L59)）。这目前不构成已证实 bug，但后续改 schema 时是风险点。
- 首次 `/api/bootstrap` 缓存的 `today` 不会随跨天刷新（无前端引用，目前只是死字段）；单实例健康探测和浏览器启动之间也没有跨进程锁，极端并发双击存在竞态（未列为确认缺陷）。

## 2. 确认的问题

### B-1（中）超大请求返回 400 后留下未读请求体，keep-alive 连接被污染

位置：[app/server.py:147-156](app/server.py#L147-L156) 的 `_read_json` 在 `length > MAX_BODY`（8,388,608 字节）时直接抛 `ValidationError`，**没有读取请求体，也没有关闭连接**。`_api_analyze`（198-221）和 `_api_export`（223-249）的 400 分支没有设置 `close_connection`（对照 `_api_shutdown` 在 [app/server.py:309-311](app/server.py#L309-L311) 专门设了）。HTTP/1.1 默认 keep-alive，`BaseHTTPRequestHandler` 随后会把残留的 9 MiB 正文当成下一个请求行来解析，连接最终被重置。

最小复现（进程内真实 `ThreadingHTTPServer` + `http.client`）：向 `/api/export` POST 9 MiB、`Content-Type: application/json`，读取 400 时得到 `ConnectionResetError: [Errno 54] Connection reset by peer`；同一 `HTTPConnection` 再发请求得到 `CannotSendRequest: Request-sent`。被测数据本身在 8 MiB 以下（正常示例状态）时一切正常。

影响：正常界面把超过 8 MiB 的合法状态（80 人/长备注/大量事件时有可能达到）提交给导出或检查时，用户看到的是连接重置/“无法连接本地导出服务”，而不是后端已生成的中文 400 消息；随后同一浏览器连接上的下一次请求也会失败。`do_POST` 对未知路径 404 同样不读正文（[app/server.py:287-301](app/server.py#L287-L301)），属于同类问题。

建议：在所有 `_read_json()` 失败后即返回的路径统一用 `finally`/helper 在确认未消费完正文时设 `self.close_connection = True`（并加响应头 `Connection: close`）；对未知 POST 路由也关闭或丢弃正文。补一个“同一 keep-alive 连接上首次超大 → 第二次仍可正确返回 400”的回归测试。

### B-2（低-中）分析/导出接口没有 Origin 与 Content-Type 校验，任意网页可以触发本地计算

位置：[app/server.py:198-249](app/server.py#L198-L249)。只有 `/api/draft`、`/api/shutdown` 以及带 `X-OM35-Draft` 的 `/api/analyze` 会进入 `_allow_local`（[app/server.py:172-182](app/server.py#L172-L182)）；不带该请求头的 `/api/analyze` 和 `/api/export` 不检查 `Origin`、`Host` 和请求 `Content-Type`，`get_json` 也不检查 content type。

复现：POST `/api/analyze`，带 `Origin: http://evil.example`、`Content-Type: text/plain`、合法示例 JSON → **HTTP 200**（`ok: true` 的分析结果，响应无 `Access-Control-Allow-Origin`）。该请求是浏览器的 CORS simple request，`fetch(..., {method:'POST', mode:'no-cors', headers:{'Content-Type':'text/plain'}, body: JSON.stringify(state)})` 不需要预检即可发出。响应内容跨域不可读，所以不是数据泄露；后果是恶意网页可让本机服务反复做较大状态校验/生成 xlsx，消耗 CPU/内存（导出为同步构建）。把草稿读入相邻月的那条路径需要自定义头，仍会被预检挡住。

建议：把同源 `Origin`（存在时必须精确匹配 127.0.0.1/localhost 当前端口）和 `Content-Type: application/json` 校验下放到所有写操作的统一入口；同时保留同源界面当前的请求头。若要保持 demo/无头 API 兼容，可只对没有浏览器 `Origin` 的本机客户端放行，但“带 `Origin: http://evil.example` 仍 200”应当被拒绝。

### B-3（低）已存在但未初始化的 SQLite 文件导致草稿读取 500

位置：[app/drafts.py:31-43](app/drafts.py#L31-L43)。`path.exists()` 只判断文件在不存在时返回 None；若文件存在但没有 `drafts` 表（例如首次 `sqlite3.connect` 后保存失败/中途崩溃留下 0 字节或半初始化文件，或残留的空库），read 分支会执行 `SELECT ... FROM drafts` 直接抛 `sqlite3.OperationalError: no such table: drafts`，被 [app/server.py:193-194](app/server.py#L193-L194) 的通用 Exception 捕获后返回 500「本地草稿读写失败…」。同一文件的后续读取仍会 500；保存会 `CREATE TABLE IF NOT EXISTS` 后恢复。文件被截断/JSON 损坏同样走 500。

建议：读取前检查 schema（或捕获 `sqlite3.OperationalError` 的 no such table）并将空库视为“暂无草稿”；损坏时给出可操作的错误并记录 traceback。注意“读到 500 后 UI 是否会锁死”没有在本审查中跑浏览器确认。

### B-4（低，可观察性）草稿接口 500 完全不留日志

位置：[app/server.py:187-194](app/server.py#L187-L194) 的 `except Exception:` 只发送通用 JSON，没有调用 `_log`；相比之下 `_api_analyze`/`_api_export` 的未预期异常都会 `_log(traceback.format_exc())`（[app/server.py:217-219](app/server.py#L217-L219)、[app/server.py:232-234](app/server.py#L232-L234)）。像 B-3 的数据库异常无法从 app.log 定位，只能猜测“磁盘空间或账户权限”。

建议：在 500 分支 `_log("draft failed: " + traceback.format_exc())`；返回给用户的文案保持不变或改为更准确。

## 3. 验证记录

- 环境：bundled Python 3.12，`python -m unittest discover -s tests -v` → **Ran 135 tests … OK**（20.589s，基线全绿，测试未改）。
- 独立 oracle：用与 `checker.py` 独立实现的暴力枚举，对 500 组随机月份（含 2024-02、2026-12、2027-01、2026-04）、随机 startDay/startSlot/endDay/endSlot、随机 marks 及相邻月状态比对 R1–R5 的违规窗口与数值；修正 oracle 自身的边界写法后 **0 差异**。
- 输入健壮性：对 `load_sample()` 状态做 4,000 次单/双路径随机变异（None/bool/极值 float/NaN/inf/str/list/dict/NUL/代理字符），全部只抛 `ValidationError`，没有 IndexError/KeyError/TypeError 或崩溃；`py_compile` 全部通过。
- 覆盖不足（建议而非缺陷）：`app/stop.py` 的功能行为无自动测试；无 keep-alive 污染、跨源请求或不存在的 schema 的回归测试。

## 4. 建议修复顺序

1. B-1：先修 keep-alive 污染并补测试（唯一会污染后续请求的问题）。
2. B-2：统一所有写接口的 Origin/Content-Type 校验。
3. B-3 + B-4 一起修：空/坏库可恢复，并记录草稿异常。
