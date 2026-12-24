# 19 速查表（Cheat Sheet）

## 1. 入口

```ts
import { OpenCode, ClientError, isSessionNotFoundError } from "@opencode/client"
import { Service } from "@opencode/client/service"                // Node 本机服务
import { OpenCode as EffectOpenCode, Location, AbsolutePath } from "@opencode/client/effect"
import { Service as EffectService } from "@opencode/client/effect/service"
import { createClientConnection, createData } from "@opencode/client/solid"
import { connectClientMcp } from "@opencode/client/mcp"
```

## 2. 连接

```ts
// 本机后台服务
const endpoint = await Service.ensure({ version: (v) => v.startsWith("2.") })
const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })

// 手动/远端
const client2 = OpenCode.make({
  baseUrl: "http://127.0.0.1:47821",
  headers: { authorization: "Basic " + Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`).toString("base64") },
  // fetch?: 自定义 fetch；单次请求选项：{ signal, headers }
})
```

## 3. 最小流式对话

```ts
// 简版：省略连接失败/超时、权限与表单处理（这些不能省，完整版见 examples/stream-chat.mjs）
const abort = new AbortController()
let markConnected; const connected = new Promise((r) => (markConnected = r))
let markEnd; const ended = new Promise((r) => (markEnd = r))
let sid

const reading = (async () => {
  for await (const ev of client.event.subscribe({ signal: abort.signal })) {
    if (ev.type === "server.connected") { markConnected(); continue }
    // form.created 的会话 ID 在 data.form.sessionID；其它多数事件在 data.sessionID
    const id = ev.type === "form.created" ? ev.data.form.sessionID : ev.data?.sessionID
    if (id !== sid) continue
    if (ev.type === "permission.asked" || ev.type === "form.created") {
      // 真实代码必须处理：按安全策略/用户决定调用 permission.reply 或 session.form.reply/cancel；不要无条件自动同意
      continue
    }
    if (ev.type === "session.text.delta") process.stdout.write(ev.data.delta)
    if (ev.type === "session.execution.succeeded" || ev.type === "session.execution.failed" || ev.type === "session.execution.interrupted") markEnd(ev)
  }
})()
await connected // 先连上，再触发
const session = await client.session.create({ location: { directory } })
sid = session.id
await client.session.prompt({ sessionID: sid, text: "你好" })
const end = await ended
abort.abort(); await reading
```

## 4. 作用域字段速查

| API 组 | 写法 |
| --- | --- |
| 大多数目录/文件/VCS/Shell/PTY/目录查询 | `{ location: { directory } }` |
| `session.create` | `{ location: { directory } }`（directory 必填） |
| `session.list` | `{ directory, project?, subpath?, parentID?, archived?, search?, limit?, order?, cursor? }`（顶层字段） |
| `session.move` | `{ sessionID, directory, delivery? }` |
| 会话内操作（get/prompt/update/remove/fork/interrupt/...） | `{ sessionID, ... }` |
| `message.list` / `session.message.get` | `{ sessionID, ... }` |
| `permission.list/get/reply`、`session.form.*` | `{ sessionID, ... }` |
| `worktree.*`（必填）/ `permission.saved.list`（可选） | `{ projectID, ... }` / `{ projectID?, ... }` |
| `permission.request.list`、`form.list` | `{ location }` 或 `{ location: { directory } }` |
| 服务器级（`server.info`、`project.list`、`credential.*` 等） | 无作用域 |

## 5. 会话与执行

| 你想做的事 | 调用 |
| --- | --- |
| 建会话 | `session.create({ location: { directory }, title?, model?: { providerID, id, variant? }, agent?, metadata?, permissions? })` |
| 发用户输入 | `session.prompt({ sessionID, text, files?, delivery?: "steer" \| "queue", metadata? })` → `SessionInboxUser`（**入队凭证，不是回答**） |
| 默认投递策略 | 实测 `steer`（下个 step 边界插队）；顺序批处理用 `queue` |
| 查看/改/取消排队 | `session.inbox.list({ sessionID })` / `.update({ sessionID, inboxID, delivery })` / `.cancel({ sessionID, inboxID })` |
| 等结束（简单） | `await experimental.session.wait({ sessionID }, { signal? })`，**之后检查 `idle.outcome`** |
| 等结束（实时/审批） | 事件 `session.execution.succeeded/failed/interrupted`；⚠️ 不要只等 `session.idle`（本次实测未观察到） |
| 流式文本 | `session.text.started/delta/ended`（data: `assistantMessageID, ordinal, delta/text`） |
| 流式推理 | `session.reasoning.started/delta/ended` |
| 工具过程 | `session.tool.input.started/delta/ended` → `called`（⚠️无 name）→ `success/failed`；最终看 assistant 的 tool 块 |
| 中断 | `session.interrupt({ sessionID })` → `{ interrupted }`；事件 `session.execution.interrupted { reason }` |
| 同步一次性生成 | `session.generate({ sessionID, prompt })` → `{ text, tokens, cost }`；实测本次**未写入会话转录** |
| 列表/分页 | `session.list({ directory, limit, order, cursor: page.cursor.next })`；归档要 `archived: true`，未归档自己按 `time.archived == null` 过滤 |
| 当前运行中 | `session.active()` → `{ [sessionID]: { type: "running" } }` |
| 更新/归档/切模型/切 Agent | `session.update` / `session.switchModel` / `session.switchAgent` |
| Fork | `session.fork({ sessionID, before? })`；空会话 Fork 报 `empty_session` |
| 删除 | `session.remove({ sessionID })` |
| Shell（会话内） | `session.shell({ sessionID, command })`（立即返回，结果异步进事件/消息） |
| 命令 | `session.command({ sessionID, name, text })` |
| 压缩 | `session.compact({ sessionID })` |
| 回滚 | `session.revert.stage/clear/commit` |
| 上下文/差异 | `session.context({ sessionID })` / `session.diff({ sessionID, from?, to?, context? })` |

## 6. 消息

```ts
const page = await client.message.list({ sessionID, order: "asc", limit: 50, cursor, type })
// page.data: SessionMessageInfo[]；page.cursor: { previous?, next? }
const one = await client.session.message.get({ sessionID, messageID })
```

| 消息 `type` | 关键内容 |
| --- | --- |
| `user` | `text`, `files?`, `agents?`, `skills?` |
| `assistant` | `content[]`：`text` / `reasoning` / `tool`；`finish?`、`cost?`、`tokens?`、`error?` |
| `idle` | `outcome: "succeeded" \| "failed" \| "interrupted"`、`error?`（一轮结束） |
| `shell` | `shellID`, `command`, `status`, `exit?`, `output?` |
| `compaction` | `status: running/completed/failed`, `summary`, `reason`, ... |
| `synthetic` / `system` / `skill` | 对应文本/技能信息 |
| `agent-switched` / `model-switched` / `location-switched` | 切换记录 |

工具块 `state.status`：`streaming(input: string)` → `running(input: object)` → `completed(content)` / `error(error)`。

答案提取：

```ts
const text = assistant.content.filter((p) => p.type === "text").map((p) => p.text).join("")
```

## 7. 事件基础

```ts
const stream = client.event.subscribe({
  types: ["session.text.delta", "session.execution.succeeded", "permission.asked"], // 可选
  signal: abort.signal,
  onActivity: touch, // 可选，keepalive 也会触发
})
```

- 惰性启动（第一次 `next()` 才连接）；每个 client 共享一条 SSE；`types` 客户端过滤；`server.connected` 永远放行（迟到订阅者也会收到）。
- 每订阅者缓冲 4096 条；慢消费者被断开；事件循环里只做快速处理。
- 只发一次、不重放、不自动重连；断线后重新 `subscribe` 并拉快照（`session.get`、`message.list`、`inbox.list`、`permission.list`、`session.form.list`）。
- 不支持 per-call headers；认证放 `make`。
- 持久事件有 `durable: { aggregateID, seq, version }`；delta/status 等没有。
- 重要事件：`session.inbox.enqueued/delivered/cancelled/delivery.changed`、`session.execution.*`、`session.step.*`、`session.text.*`、`session.reasoning.*`、`session.tool.*`、`session.usage.updated`、`permission.asked/replied`、`form.created/replied/cancelled`、`session.shell.*`、`shell.*`、`pty.*`、`*.updated` 目录类。

## 8. 错误速查

```ts
if (error instanceof ClientError) {
  // reason: "Transport" | "UnexpectedStatus" | "UnsupportedContentType" | "MalformedResponse" | "SseEventTooLarge"
  // 取消/超时请求：ClientError, reason "Transport"；cause.name 为 "AbortError"（主动 abort）
  // 或 "TimeoutError"（AbortSignal.timeout）；保留 signal 引用看 signal.aborted / signal.reason
  // （两种均已实测）
} else {
  // 声明错误：Error 实例 + _tag / name（如 SessionNotFoundError、LocationNotFoundError、UnauthorizedError）
  // 用 isSessionNotFoundError(error) 等 46 个守卫
}
```

常见 `_tag`：`UnauthorizedError`、`InvalidRequestError`、`LocationNotFoundError`、`SessionNotFoundError`、`MessageNotFoundError`、`SessionBusyError`、`InvalidCursorError`、`ForbiddenError`、`ModelNotFoundError`、`ProviderNotFoundError`、`ConflictError`、`ServiceUnavailableError`、`FormNotFoundError`、`FormInvalidAnswerError`、`FormAlreadySettledError`、`FileNotFoundError`、`WorktreeError`、`PtyNotFoundError`、`RpcError`、`RpcInternalError`。

RPC 声明错误（Promise）：普通对象 `{ type, message, data? }`（不是 Error）。

## 9. 立即执行的东西

| 目标 | 调用 |
| --- | --- |
| 查目录 | `location.get({ location: { directory } })` → `{ directory, project: { id, canonical } }` |
| Agents / 模型 | `agent.list` / `agent.get`；`model.list({ location, types? })` / `model.default` |
| Provider | `provider.list/get` |
| 命令 / 技能 | `command.list`；`skill.list` |
| 配置 / shells | `config.get({ location })`（返回数组）；`config.shells()` |
| 项目 | `project.list()`（返回数组）；`project.update({ projectID, ... })` |
| MCP / Web 搜索 / 引用 | `mcp.list` / `mcp.resource.catalog`；`websearch.providers/query`；`reference.list` |
| 文件 | `file.list({ location, path? })`、`file.find({ location, query })`、`file.read({ location, path })`→`Uint8Array`、`experimental.file.write({ location, path, payload: Uint8Array })`、`experimental.file.watch/unwatch` |
| VCS | `vcs.status`、`vcs.diff({ mode: "working"\|"branch"\|"committed", base?, context?, untracked? })`、`vcs.base`、`vcs.branch.list`、`vcs.init` |
| Worktree | `worktree.list/create/remove/refresh({ projectID, ... })` |
| Shell 任务 | `shell.create({ location, command, timeout? })` → `shell.get` / `shell.output({ id, location, cursor?, limit? })` / `shell.list` / `shell.remove` |
| PTY | `pty.create({ location, command, args, title? })` → `pty.connect.token({ location, ptyID, "x-opencode-ticket": "1" })` → WebSocket `/api/pty/{id}/connect?ticket=...&location[directory]=...&cursor=0` |
| 权限列表/审批 | `permission.list({ sessionID })`、`permission.get`、`permission.reply({ sessionID, requestID, decision: "once"\|"always"\|"reject", message? })`、`permission.request.list({ location })` |
| 已保存权限 | `permission.saved.list({ projectID })` / `.update({ id, ... })` / `.remove({ id })` |
| 表单 | `session.form.create/list/get/reply/cancel`；全局 `form.list({ location })` |

## 10. 选择困难速查

| 问题 | 答案 |
| --- | --- |
| Promise 还是 Effect？ | 默认 Promise；已有 Effect 栈/需要 Schema 解码与类型化错误/Stream 才用 Effect（注意 2.6.7 缺 `file.read/write` 等） |
| 等结束用 wait 还是事件？ | 无交互、一次性任务用 `experimental.session.wait` + 检查 idle；有审批/流式/失败细节用事件 |
| steer 还是 queue？ | 交互纠正/补充用 steer（默认）；顺序批处理/不打扰当前步骤用 queue |
| `shell.*`、`session.shell`、PTY？ | 后台命令用 `shell.*`；进会话上下文用 `session.shell`；交互式终端用 PTY |
| 权限还是表单？ | 同意/拒绝某操作用权限；收集多个结构化字段用表单 |
| 事件漏了怎么办？ | 重连后拉 `session.get` + `message.list` + `inbox.list` + `permission.list` + `session.form.list` |
| 本机还是远端？ | 本机 Node 用 `Service.ensure`；远端/浏览器用 `OpenCode.make({ baseUrl, headers })`（`/service` 不进浏览器） |
| 插件 RPC 还是客户端 MCP？ | 给外部应用调插件方法/事件用 RPC；让模型调客户端本地工具用 `connectClientMcp` |
| 看不到回答？ | prompt 只是入队；等 `execution.*` / `wait`，再 `message.list` |
| 为什么收到 `session.idle` 没反应？ | 本次实测未观察到该事件；用 `execution.succeeded/failed/interrupted` 或 `wait` + `idle` 消息 |

## 11. 标准检查清单（写新功能时）

- [ ] 每个调用显式带正确作用域（`location` / `directory` / `sessionID` / `projectID`）
- [ ] 先订阅事件并等待连接，再触发会产生事件的操作
- [ ] 处理 `permission.asked` 与 `form.created`（否则执行会卡住）
- [ ] 用 `execution.*` 判断结束，并读取 `idle.outcome` / `execution.failed.data.error`
- [ ] 事件循环里不做慢操作；离开页面取消订阅
- [ ] 断线/重连后拉快照对齐状态
- [ ] 声明错误用 `isXxxError` 守卫；`ClientError` 按 `reason` 分类；取消/超时 = `Transport` + 保留 `signal` 区分 `AbortError`/`TimeoutError`
- [ ] 不打印密码 / token / headers / 含敏感信息的配置
- [ ] 实验性接口锁版本并隔离适配

---

回到目录：[README](/) · 完整方法列表见[附录 A](../reference/api-map.md)。
