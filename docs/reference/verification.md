# 验证记录

本指南的"✅ 实测"结论都来自这里记录的运行。环境是**隔离的** OpenCode 服务器与隔离的 XDG 目录，没有改动用户正在使用的 OpenCode 数据。

## 0. 2026-12-31 更新：`@opencode/client@2.7.0`

上游客户端从 2.6.7 升级到 2.7.0（对应服务端 release v2.7.0）。客户端类型差异：

- 新增 `experimental.session.side.create({ sessionID, question })` / `side.list({ sessionID })` / `side.metadata({ sessionID })` 及相关 `ExperimentalSessionSide*` 类型（side threads）；返回 `SessionInfo`、`SessionInfo[]`、`{ mainSessionID, agent?, model? } | null`。
- 移除 `experimental.location.scratch` 与 `ExperimentalLocationScratchOutput`。
- 配置实验开关：移除 `subagent_join`、`codemode_shell_timeout`、`opencode_api`、`compaction_jobs`、`litellm_gateways`、`no_project`（其中多项已毕业常开）；新增 `tool_updates`、`side_threads`。
- `ModelCompatibility` 新增 `supportsToolUpdates?: Array<"add" | "remove" | "replace">`。事件清单无增删（仍为 107 个固定事件名 + 1 个 RPC 模板）。
- 上游其它要点：Code Mode 可用 `fetch("opencode:///api/...")` 调用允许的 OpenCode API（受 `opencode_api` 权限控制）；`webfetch` 工具移入 Code Mode `fetch`；子代理等待后台任务完成等（主要影响服务端/工具层）。

本轮验证（隔离服务器升级到 `opencode v2.7.0`）：

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-31 |
| 客户端 | `@opencode/client@2.7.0`（连同 `@opencode/schema`、`@opencode/protocol` 2.7.0） |
| 服务端 | `opencode v2.7.0`（隔离 XDG 目录） |
| 运行时 | Node.js v24.22.3 |

1. `examples/` 升级到 `@opencode/client@2.7.0`，`npm run typecheck` 通过（已移除 `location.scratch`，新增 `side.*` 类型用法）。
2. 复跑 `quickstart`、`one-shot`、`stream-chat`、`effect`、`solid`：全部通过；`effect` 输出 `server 2.7.0`。
3. 抽测：
   - `side.create` / `side.list` / `side.metadata` 成功：`side.list` 包含新会话，`metadata.mainSessionID === 主会话 ID`，本次 `agent`/`model` 为 `null`；父会话为空时 `side.create` 返回 `InvalidRequestError: Cannot fork empty session`（先 prompt 产生消息后再创建）；返回的 side `SessionInfo.title` 为传入的 `question`。
   - `experimental.session.contextUsage` 返回正常；`experimental.automation.create/update/delete` 通过；`"location" in client.experimental === false`。
   - `"secret" in client.experimental === false`（2.6.7 起移除）。
4. `npm run docs:build` 构建成功。

> 2.6.7 / 2.6.6 更新记录保留如下，其中已移除的接口按对应版本理解。

## 0.1 2026-12-25 更新：`@opencode/client@2.6.7`

上游客户端从 2.6.6 升级到 2.6.7（对应服务端 release v2.6.7）。客户端类型差异主要是**移除**，没有新增方法：

- 移除 `experimental.secret.*`（`list` / `set` / `remove`）、事件 `env_secret.updated` 与相关 `EnvSecret*` 类型；配置项 `experimental.env_secrets` 同步移除（上游 release notes：移除 `env_secrets` 实验，含 `Settings → Secrets`、`/secret` 及升级时清理已存值）。
- 配置实验开关清理：移除 `codemode_wait`、`idle_compaction`、`identity_status`；新增 `litellm_gateways`。服务端另移除了 `idle_compaction` 与部分 `wait` 实验（客户端 `session.wait` 方法仍在）。
- 其余为服务端 / Desktop / TUI 修复与性能改进（含 `@opencode/client/solid` 在重放与并发刷新时保留实时会话更新的修复）。

本轮验证：

1. 更新 `examples/` 依赖到 `@opencode/client@2.6.7`，`npm run typecheck` 通过（已移除 `secret.*` / `env_secret.updated` 类型用法）。
2. 用 `@opencode/client@2.6.7` + `opencode v2.6.4` 隔离服务器复跑 `quickstart`、`one-shot`、`stream-chat`、`effect`、`solid`，全部通过（输出略，与下节结构一致）。
3. 抽测：`experimental.session.contextUsage` 返回正常；`experimental.automation.create/update/delete` 通过；`"secret" in client.experimental === false` 确认命名空间已移除。
4. `npm run docs:build` 构建成功。

> 2.6.6 更新记录保留如下，其中 `experimental.secret.*` 相关内容已在 2.6.7 失效。

## 0.2 2026-12-22 更新：`@opencode/client@2.6.6`

上游客户端从 2.4.5 升级到 2.6.6（对应服务端 release v2.6.0–v2.6.6）。本轮做了三件事：

1. 对照 npm 包 `@opencode/client@2.6.6` 的 `.d.ts` 与上游 release notes，整理新增/变更的 API、事件与类型，更新本指南。
2. 更新 `examples/` 依赖到 `@opencode/client@2.6.6`，运行 `npm run typecheck`（无输出、退出码 0，新增 API 的类型用法已纳入 `examples/typecheck.ts`）。
3. 用 `@opencode/client@2.6.6` + `opencode v2.6.4` 隔离服务器复跑可运行示例，确认核心链路仍通过：

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-22 |
| 客户端 | `@opencode/client@2.6.6`（连同 `@opencode/schema`、`@opencode/protocol` 2.6.6） |
| 服务端 | `opencode v2.6.4`（隔离 XDG 目录，独立进程 `opencode serve --hostname 127.0.0.1 --port 47821`） |
| 运行时 | Node.js v24.22.3 |

```
=== quickstart
已入队：msg_299f3bdeb001qNMABZDmid0rEw（delivery=steer）
回复：我是 OpenCode 提供的 Big Pickle（big-pickle）AI 编程助手模型。
=== one-shot
one-shot works
=== stream-chat
Got it — the stream is working. What would you like to do next?
[session.execution.succeeded]
=== effect
server 2.6.4
answer: effect works
=== solid
connection: connected
idle message outcome: succeeded
message types: [ 'user', 'assistant', 'idle' ]
answer: solid works
disposed
```

2.6.x 新增能力的抽测（同一隔离环境）：

- `experimental.session.contextUsage` / `contextRaw`：调用成功，分别返回 `SessionContextUsageInfo`（`window`、`cache`、`buckets`、`steps` 等）与 `SessionContextUsageRawInfo`（`measuredPrompt`、`parts`）。空闲空会话下 `window.measured/limit` 为 0，未验证真实长上下文下的数值。
- `experimental.automation.create/update/delete`：成功创建、修改名称与 `timeout`、删除。实测约束：`prompt` 动作在没有绑定时必须提供 `to`（或创建时传 `sessionID`）；`timeout` 只允许用于 `code` / `shell` 动作，`prompt` 动作传 `timeout` 会返回 `InvalidRequestError`。
- `experimental.session.asset`：服务器返回 `ServiceUnavailableError`（`Session assets are off. Turn on the session_asset flag.`），需开启 `session_asset` 特性开关。
- `experimental.secret.list`：服务器返回 `ForbiddenError`（`Environment secrets are disabled; enable experimental.env_secrets.`），需开启配置项。
- `experimental.location.scratch`：本环境返回 `ForbiddenError`（`No project is disabled`）；语义未进一步验证。
- 新事件 `session.asset.added/updated/removed`、`env_secret.updated` 已加入类型与订阅清单；`PluginGuiBundle` 由 `code` 字段改为 `directory` / `manifest` / `files?`（`plugin.gui` 支持 `include: "files"` 与 `revision`）。这些未做端到端实测。

> 下文第 1–12 节的详细验证记录完成于 **2026-12-18**，环境是 `@opencode/client@2.4.5` + `opencode v2.5.1`；对应行为在 2.6.x 上仅在上面的示例与抽测范围内确认，未逐项复跑。文中写明版本号的实测结论按当时版本理解。

## 附：2026-12-18 详细验证环境（2.4.5 + 2.5.1）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-18 |
| 客户端 | `@opencode/client@2.4.5`（连同 `@opencode/schema`、`@opencode/protocol` 2.4.5） |
| 服务端 | `opencode v2.5.1`（独立进程：`opencode serve --hostname 127.0.0.1 --port 47821`，隔离的 `XDG_DATA_HOME` / `XDG_STATE_HOME` / `XDG_CONFIG_HOME` / `XDG_CACHE_HOME` / `HOME`） |
| 运行时 | Node.js v24.22.3 |
| 其他 | `effect@4.1.0`、`@effect/platform-node@4.1.0`、`solid-js@1.9.12` |
| 模型 | 隔离服务器自带的 `opencode/deepseek-v4.1-flash-free`（免费模型） |
| 测试项目 | `/tmp/opencode/guide-lab/project`（含 `README.md`、测试用 `.env` 假数据、`notes/hello.txt`） |

> 隔离服务器启动时同样需要认证（Basic Auth，用户名 `opencode`，密码为启动日志打印的随机密码）。所有命令通过环境变量传入 URL 与密码，未写入仓库。

## 1. 核心对话链路

### 1.1 普通问答（quickstart / one-shot / stream-chat）

运行 `examples/quickstart.mjs`、`examples/one-shot.mjs`、`examples/stream-chat.mjs`（`OPENCODE_URL` / `OPENCODE_PASSWORD` / `OPENCODE_DIRECTORY` 指向隔离服务器）：

```
=== quickstart
已入队：msg_2867fb78b001vWlj5Gyw977en8（delivery=steer）
回复：我是 DeepSeek V4.1 Flash 1214 Free，通过 OpenCode 运行，可以帮你写代码、调试和完成项目任务。
会话 ID：ses_d79804881ffeX6Rxwl24TV8GYV
=== one-shot
one-shot works
=== stream-chat（普通 prompt，未设置 OPENCODE_AUTO_APPROVE）
会话：ses_d796bd1d9ffeWYHcFfJBaVuo0L
stream works
[session.execution.succeeded]
[transcript] stream works

=== stream-chat（权限 prompt，OPENCODE_AUTO_APPROVE=1）
[permission] read .env（会话 ses_...）
[permission] OPENCODE_AUTO_APPROVE=1 → once
[tool] session.tool.success
hello
[session.execution.succeeded]
[transcript] hello

=== stream-chat（权限 prompt，非 TTY 且未设置 OPENCODE_AUTO_APPROVE）
[permission] read .env（会话 ses_...）
[permission] 非交互环境默认拒绝；确实需要自动同意时请设置 OPENCODE_AUTO_APPROVE=1
[tool] session.tool.failed
[session.execution.interrupted]
[transcript]
```

> 说明：非 TTY 默认拒绝时本次执行以 `interrupted` 结束、没有 assistant 文本；脚本打印 `[session.execution.interrupted]` 并以退出码 1 结束（失败/中断不当作成功），同时在日志中说明了原因。正常成功与自动同意两条路径退出码为 0。

### 1.2 事件时序（无工具、单步回答）

订阅并记录到的事件类型顺序：

```
server.connected
session.inbox.enqueued
project.updated            （偶发，与业务无关的目录/活跃刷新）
session.execution.started
session.inbox.delivered
session.step.started
session.step.first-token
session.text.started
session.text.delta
session.text.ended
session.step.streamed
session.step.ended
session.usage.updated
session.execution.succeeded
```

- 实测**没有**收到 `session.status` 与 `session.idle`（订阅 types 里包含它们）。
- 随后的 `message.list({ order: "asc" })` 为 `[user, assistant, idle]`；`idle.outcome === "succeeded"`。
- `experimental.session.wait`：执行中调用约 2883ms 后返回（等执行结束）；空闲会话再次调用约 4ms 返回；返回值为 `void`。

### 1.3 默认 delivery 与 steer / queue 轨迹

实验：先让模型 `read` `.env` 触发权限申请暂停，然后投递 B（不传 delivery）、C（`queue`）、D（`steer`），再回复权限。

- 不传 delivery 的返回：`delivery: "steer"`。
- `inbox.list` 顺序：B(steer)、C(queue)、D(steer)。
- 关键事件顺序：

```
permission.replied
step.ended (finish=tool-calls)
session.inbox.delivered  B
session.inbox.delivered  D
step.started → step.ended (stop)   助手只回复 "cherry"（D 的纠正）
session.inbox.delivered  C
step.started → step.ended (stop)   助手回复 "banana"
session.execution.succeeded
```

- `inbox.update`（steer→queue）后 `inbox.list` 中该条 delivery 改变，事件 `session.inbox.delivery.changed`；`inbox.cancel` 后条目消失，事件 `session.inbox.cancelled`。
- 中途 `session.interrupt` 实测返回 `{ interrupted: true }`，事件 `session.execution.interrupted { reason: "user" }`，之后 `session.get().outcome === "interrupted"`，`session.inbox.list` 为空。
- 该实验只有 **一条** queue 输入（C）；可以确认"本次 execution 消化了多条输入并跑了多个 step"，不能据此证明多条 queue 一定逐条独立回复。

### 1.4 `session.generate` 本次调用未写入会话转录

```
generate after ms 2410 {"text":"generated","tokens":{...},"cost":0}
types []
```

`message.list` 对同一会话返回空数组。这只证明本次调用的会话转录为空，不能推断服务器没有任何其他持久化记录。

### 1.5 附件

发送 `files: [{ uri: "data:text/plain;base64,...", name: "note.txt" }]`：

- 返回的入队条目 `payload.files` 变为 `{ data, mime: "text/plain", source: { type: "inline" }, name: "note.txt", description }`；
- 模型回答出了附件里的暗号 `pineapple-42`；
- 落库 `user` 消息的 `files` 结构同上。

## 2. 权限与表单

### 2.1 工具权限流程

```
EVENT session.tool.called {"input":{"path":".../.env"},...}
permission.asked {"id":"per_...","sessionID":"ses_...","action":"read","resources":[".env"],"save":["*"],"source":{"type":"tool","messageID":"msg_...","id":"call_..."}}
PENDING [{"id":"per_...","action":"read","resources":[".env"]}]
permission.reply({ decision: "once" })
EVENT permission.replied {"requestID":"per_...","reply":"once"}
EVENT session.tool.success
EVENT session.step.ended (tool-calls)
EVENT session.step.ended (stop)
EVENT session.execution.succeeded
```

- `permission.list({sessionID})` 与 `permission.request.list({location})` 都能看到待处理项。
- 回复 `always` 后：`permission.saved.list({ projectID })` 出现 `{ action: "read", resource: "*" }`（请求 `save: ["*"]`）；`permission.saved.remove` 后清零。
- 手动 `permission.create({ sessionID, action: "read", resources: [".env"], metadata })` 约 5ms 返回 `{ id, effect: "ask" }`，随后事件 `permission.asked`；通过 `permission.reply` 处理。

### 2.2 表单

```
CREATED {"id":"frm_...","sessionID":"ses_...","title":"Deploy target","fields":[...]}
EVENT form.created
DETAIL {..., "state":{"status":"pending"}}
session.form.reply({ answer: { env: "staging", confirm: true } })
EVENT form.replied {"id":"frm_...","answer":{"env":"staging","confirm":true}}
session.form.cancel(form2) → EVENT form.cancelled
```

- 误用 `type: "select"` 时服务端返回 `InvalidRequestError: Expected Form.Field`；改为 `type: "string"` + `options` 成功。

## 3. 会话管理

- 分页：`session.list({ directory, limit: 2, order: "desc" })` 返回 `cursor.next`，用其翻第二页成功；`search: "demo"` 返回匹配会话。
- 归档：`update({ archived: true })` 后 `list({ archived: true })` 包含该会话，而**不传 `archived` 的 list 仍然包含它**；`archived: false` 恢复。
- Fork：空会话 Fork 报 `InvalidRequestError kind="empty_session"`；有消息会话 Fork 成功，`fork.boundary.type = "through"`、标题带 `(fork #1)`；`before: 第一条用户消息` 的 Fork 转录为空、`boundary.type = "before"`；删除 Fork 成功。
- `session.update({ title, metadata: { guide: true } })` 后 `session.get` 返回新标题与 `metadata: { guide: true }`。
- `location.get` 返回目录与 `project.id`；不存在的目录返回 `LocationNotFoundError`（带 `location` 字段）。
- `worktree.list({ projectID })` 返回 `[{"directory":"/tmp/opencode/guide-lab/project"}]`。
- `config.get` 返回数组（首个条目的 `type` 为 `"directory"`）；`config.shells()` 返回可用 shell 列表；`model.default` 返回 `deepseek-v4.1-flash-free`。

## 4. 文件、VCS、Shell、PTY、MCP 目录

```
file.list    → [{ path: ".git/", type: "directory" }, { path: ".env", type: "file" }, { path: "README.md", type: "file" }]
file.find    → [{ path: "README.md", type: "file" }]
file.read    → Uint8Array("# Demo\n")
file.write   → { data: { path: "/tmp/opencode/guide-lab/project/notes/hello.txt" } }
vcs.status   → [{ file: ".env", additions: 1, deletions: 0, status: "added" }, ...]
vcs.diff     → [{ file, patch: "diff --git ...", additions, deletions, status }, ...]
```

- `shell.create({ command: "echo shell-ok", timeout: 5000 })` → `status: "running"`；`shell.get` 后 `status: "exited", exit: 0`；`shell.output` → `{ output: "shell-ok\n", cursor: 9, size: 9, truncated: false }`。
- `session.shell({ command: "echo hi-from-session-shell" })` 立即返回 `undefined`；事件顺序 `shell.created → session.shell.started → shell.exited → session.shell.ended`；转录出现 `type: "shell"` 消息（`output.output === "hi-from-session-shell\n"`）。
- PTY：`pty.create` 成功；`pty.connect.token` 不带 `"x-opencode-ticket": "1"` 报 `ForbiddenError: Invalid PTY connect token request`，带上后返回 `{ ticket, expires_in: 60 }`。WebSocket 连接后收到二进制帧 `\0{"cursor":0}`、文本帧 `pty-hello\r\n`；发送 `ping\n` 后收到 `ping\r\ngot:ping\r\n`。
- 目录：`command.list` 默认 `["init","review","goal","automation"]`；`skill.list` 默认 `["OpenCode","Report","Browser"]`；`websearch.providers` 返回 exa/firecrawl/parallel/tavily/tinyfish；`mcp.list`、`mcp.resource.catalog`、`reference.list` 均为空数组/空目录。

## 5. 错误形态

| 触发 | 捕获到的关键字段 |
| --- | --- |
| 连接 `http://127.0.0.1:1` | `ClientError` 子类，`name: "ClientError"`, `reason: "Transport"`, `cause: "fetch failed"` |
| 无认证请求 | `name: "_tag" = "UnauthorizedError"`, `message: "Authentication required"`，不是 `ClientError` |
| 已 abort 的 signal | `ClientError`, `reason: "Transport"`, `cause.name: "AbortError"`, `message: "Transport: This operation was aborted"` |
| `AbortSignal.timeout(1)` 到点 | `ClientError`, `reason: "Transport"`, `cause.name: "TimeoutError"`, `signal.aborted === true`, `signal.reason.name === "TimeoutError"`, `message: "Transport: The operation was aborted due to timeout"` |
| 不存在的 session | `Error` 实例，`name/_tag: "SessionNotFoundError"`, `message: "Session not found: ses_does_not_exist"`, 自有属性 `["_tag","sessionID","name"]`；`isSessionNotFoundError` 为 true |
| 不存在的目录 | `name/_tag: "LocationNotFoundError"`, `message: "Location not found: /tmp/..."` |

## 6. 本机服务 `Service`

- 默认路径下只读发现：`Service.discover()` 返回 `{ url: "http://0.0.0.0:49374", auth: {...} }`；`Service.headers` 返回 `{ authorization: ... }`。
- 隔离验证（自定义 `file`、独立 XDG、`command: ["opencode","serve","--service","--port","47822"]`）：

```
ON_START missing undefined
ENSURED { url: 'http://127.0.0.1:47822', hasAuth: true, started: 1 }
SERVER_INFO 2.5.1 1255196
REUSE_SAME true 1
DISCOVER_AFTER_STOP undefined
```

（注：不传自定义端口时，因本机 49374 被用户现有服务占用，子进程退出并报端口占用；这是环境原因，不是 `ensure` 逻辑错误。）

- `Service.discover({ version: "0.0.0" })` 返回 `undefined`。

## 7. Effect 入口

```
[08:15:07.910] INFO (#1): server 2.5.1
[08:15:10.380] INFO (#1): answer: effect works
```

- `examples/effect-client.mjs` 实测成功（创建会话 → prompt → wait → message.list → remove）。
- 事件 Stream 实测（`Stream.takeUntil` + `runCollect`）：`["server.connected", "session.text.delta:effect", "session.execution.succeeded"]`。
- `Effect.forkChild` + `Stream.tap` + `Fiber.join` 实测输出 `forked stream` 并结束。
- 错误：`client.session.get({ sessionID: Session.ID.make("ses_does_not_exist") })` 经 `Effect.catchTag("SessionNotFoundError", ...)` 捕获到 `{ caught: "SessionNotFoundError", sessionID: "ses_does_not_exist", message: ... }`。
- Effect Service：`Service.discover()` + 认证 HttpClient 映射 + `server.info()` 输出 `health 2.5.1 800211`。

## 8. Solid 入口

运行 `examples/solid-store.mjs`：

```
connection: connected
session: ses_d79655169ffe2HoTD5Kj5J7C1Q
idle message outcome: succeeded
message types: [ 'user', 'assistant', 'idle' ]
answer: solid works
disposed
```

- 验证了 `createClientConnection`（自动启动、状态 `connected`）、`createData`（乐观 `session.create`、`session.prompt`、事件驱动消息追加）。
- 额外检查：`data.session.create` 返回的 `{ id, request }` 中 `id` 形如 `ses_...`；`session.message.list(id)` 在无任何手动 `message.sync` 的情况下由事件更新出 `assistant` 与 `idle`；另一次最小脚本中 `bus.emit({type:"session.deleted",...})` 后 `data.session.missing(id) === true`。
- 更新后的示例带连接/创建/prompt/等待 idle 的超时与错误向外传播；只有确认 `idle.outcome === "succeeded"` 后才删除会话，超时/失败时保留会话。失败/超时分支未在本次运行中实测。
- 注意：`createData` 没有全局 `session.sync()`；`session.sync(id)` 需要明确会话 ID（最初误传 `undefined` 触发过 `InvalidRequestError`）。

## 9. RPC 与客户端 MCP

### 9.1 RPC（插件 `guide`）

```
ECHO {"text":"echo:hello"}
DECLARED_ERROR {"type":"empty","message":"text is empty","data":{}}
EVENTS [["rpc.guide.pinged",5,"/tmp/opencode/guide-lab/project"]]
RAW {"output":{"text":"echo:raw"}}
```

顺序修正后的验证（`rpc-ordered.mjs`：原生订阅等 `server.connected` → 启动 `acme.events.subscribe("pinged")` → `await Promise.resolve()` → 调用 `echo({ text: "hello" })`）：

```
warm server.connected
result {"text":"echo:hello"}
received [["rpc.guide.pinged",5]]
```

### 9.2 客户端 MCP

- `experimental.mcp.client.token({ location, name, "x-opencode-ticket": "1" })` → `{ ticket, expires_in: 60 }`。
- `connectClientMcp({ url: "http://127.0.0.1:47821", name: "guidetools", directory, headers: { authorization }, tools: [sum] })`：
  - 服务端日志：`mcp client attached server=guidetools tools=1`；
  - 模型（通过服务器内置 `execute` 工具）调用 `tools.guidetools.sum`，handler 收到 `{"a":17,"b":25}` 与 `sessionID`；
  - 返回 `SUM_RESULT=42`，模型最终回答 `SUM_RESULT=42`。
- **未验证**：浏览器 ticket 连接回环、ticket 一次性消费后的自动重连行为（源码显示重连复用同一 URL，而 ticket 只能用一次，因此不能依赖自动重连恢复）。

## 10. 未实测的项目（诚实清单）

以下仅基于类型/源码/官方文档整理，**没有**在本轮做端到端运行验证，使用前请在目标版本自测：

- `session.compact` 全流程、`session.revert.*` 的副作用、`experimental.session.import/export/stats/log/instructions`
- 2.6.x/2.7.x 新增：`experimental.session.contextUsage/contextRaw` 在真实长上下文/压缩后的准确性、`experimental.session.asset`（需服务端开关）、`experimental.generate.speech/transcription`、`experimental.mcp.app.resource/call`、`plugin.gui` 的 `files`/`revision` 往返、`experimental.automation.update` 在运行中任务的并发行为、`experimental.session.side.*` 在复杂子代理/取消/继续对话场景下的行为
- `worktree.create/remove/refresh` 的实际分支/文件行为
- `websearch.query` 真实外部搜索、`file.watch`、`experimental.file.write` 以外的文件副作用（write 已实测）
- `experimental.generate.*`（text/image/video/decisions）、`voice.*`
- `integration.*`、`credential.*`、`automation.*`（仅 2.6.x 的 create/update/delete 已抽测）、`artifacts.*`、`job.*`、`machine.*`、`push.*`、`space.*`
- `persistentPty.*` 与 Solid 的 `createPersistentPtyClient`
- `withMediaRefs` / `mediaHashFromUri` / `experimental.media.get`（需要服务端开启 `experimental.media_blob`）、`experimental.blob.*`
- Effect RPC 端到端、Effect 的 `event.subscribe` keepalive/重连细节
- 客户端 MCP 的 **ticket 连接**回环（token 接口已实测；headers 连接与工具调用已实测）
- `Service.ensure` 的版本不匹配替换/失联恢复路径（源码已读，实测只覆盖了 missing → 启动 → 复用 → stop）

## 11. 类型检查

`examples/typecheck.ts` 汇总了指南里代表性的 TypeScript 用法（Promise 客户端、事件类型收窄、文件/权限/表单/媒体、错误守卫、RPC、客户端 MCP、Effect 入口、Solid 入口，以及 2.6.x/2.7.x 新增的上下文用量/资源/语音/自动化更新/side 会话等类型），用 TypeScript 7.0.2 执行：

```
$ cd examples && npm run typecheck      # tsc -p tsconfig.json（noEmit，strict）
（无输出，退出码 0）
```

说明：它只做编译期类型检查，不执行代码；`examples/*.mjs` 才是可运行示例。

## 12. VitePress 站点

使用 VitePress 1.6.4 + vitepress-plugin-mermaid 2.0.17 + mermaid 11.16.0 组织文档：

- `npm install` 成功；`npm run docs:build` 输出 `build complete`，生成 25 个 HTML 页面（首页、`examples`、19 章 `guide/*`、3 个 `reference/*` 与 404）。
- `npm run docs:preview -- --port 4173` 启动后，用 Chromium（agent-browser）访问：
  - 首页、`guide/06-prompt-and-execution`、`guide/01-mental-model`、`examples`、`reference/*` 均正常渲染，无横向溢出；
  - 9 个包含 Mermaid 的页面共 11 个图表全部渲染为 SVG（`document.querySelectorAll('.mermaid svg').length` 与容器数一致，未出现 `Syntax error`）：
    `01-mental-model`(2)、`05-sessions`(1)、`06-prompt-and-execution`(1)、`09-human-in-the-loop`(1)、`12-local-service`(1)、`14-solid-client`(1)、`15-rpc-and-mcp`(2)、`17-recipes`(1)、`18-pitfalls`(1)；
  - 侧边栏 29 个导航项（分组 + 页面）正常显示，首页与正文页在浅色/深色主题下均正常；
  - 本地搜索、上一页/下一页、本页目录（outline）随 VitePress 默认主题提供。
- 说明：VitePress 的 `docs:build` 默认执行死链检查，本次构建无死链错误；`sitemap` 等进阶 SEO 配置未启用。
