# 07 事件流：订阅、过滤、共享连接与断线恢复

## 本章你会学会

- `client.event.subscribe(...)` 的完整机制：惰性连接、共享连接、过滤、缓冲、关闭
- 事件信封长什么样：普通事件、持久事件（`durable`）、临时增量（delta）
- 每个核心事件的触发时机和 `data` 关键字段
- 为什么事件流"只适合做直播"：不重放、不自动重连、晚订阅就漏
- 生产可用的"订阅 → 重连 → 重新对齐状态"模式，以及 `onActivity` 看门狗
- 全部事件类型的分组清单（完整版见[附录 B](../reference/events.md)）

---

## 1. 订阅 API 与机制

```ts
const stream = client.event.subscribe({
  types: ["session.text.delta", "session.execution.succeeded", "permission.asked"], // 可选：只收这些类型
  signal: abortController.signal,   // 可选：本地取消
  onActivity: () => touch(),        // 可选：每收到一块原始数据（含 keepalive）回调
})

for await (const event of stream) {
  // event.type 会被 TypeScript 自动收窄到上面列的类型 + "server.connected"
  if (event.type === "session.text.delta") console.log(event.data.delta)
}
```

### 1.1 关键机制（📦 源码 + ✅ 实测 + 📄 官方文档）

| 机制 | 说明 |
| --- | --- |
| **惰性启动** | 创建 `client`、创建 `subscribe()` 返回的可迭代对象、甚至创建迭代器都**不会**发请求；第一次 `next()` 才建立 SSE 连接 |
| **每个 client 共享一条 SSE 连接** | 同一 `client` 上的多个原生订阅（以及 RPC 事件订阅）共用一条上游连接；不同 `client` 各自独立 |
| **过滤在客户端做** | `types` 不会改变服务器推送内容；共享连接按每个订阅者的 `types` 筛选后再投递 |
| **`server.connected` 永远放行** | 即使你传了 `types`，每个订阅者也会收到 `server.connected`（连接就绪/重连标记），用于触发状态重新对齐 |
| **迟到订阅者会立刻收到 `server.connected`** | ✅ 实测：A 已连接后再订阅 B，B 的第一条事件就是 `server.connected`（带 `data.stream`），随后才收到新业务事件 |
| **逐个取消** | 中止某个订阅的 `signal` 或 `break`/`return` 只结束该迭代器，其他订阅不受影响；最后一个订阅离开时共享连接关闭（✅ 实测：abort A 后 A 结束，B 继续收到 `session.created`） |
| **每订阅者缓冲 4096 条** | 订阅者消费太慢（只 push 不 `next()`）超过容量会被以 `Error: Event subscriber exceeded its 4096-event capacity` 结束；在 `for await` 里做慢操作同样危险 |
| **只发一次、不重放** | 晚订阅收不到历史业务事件；断线期间的事件永久丢失 |
| **不自动重连** | Promise 入口在源失败时结束所有当前订阅（错误抛给正在等待的迭代器）；需要自己重新 `subscribe` 并对齐状态。Solid 入口的 `createClientConnection` 内置了重连逻辑（第 14 章） |
| **只带默认请求头** | `event.subscribe` 不接受单次 headers；认证使用 `OpenCode.make({ headers })` |
| **没有 `id:` 去重机制** | 服务端事件信封里的 `id` 是事件 ID，不是 SSE `id:` 字段；断线重连不会按 Last-Event-ID 续传（源码不解析 `id:`），请用状态 API 校准 |

### 1.2 事件信封

绝大多数事件长这样：

```ts
{
  id: "evt_...",                 // 事件 ID
  created: 1797551626320,        // 创建时间（毫秒时间戳；少数事件如 server.connected 没有）
  metadata?: { ... },            // 可选附加元信息
  type: "session.text.delta",    // 事件类型（判别字段）
  location?: { directory: "...", workspaceID?: "..." }, // 事件发生的位置（很多事件带）
  durable?: {                    // 仅"持久事件"有
    aggregateID: "ses_...",      // 聚合根（通常是会话或项目 ID）
    seq: 123,                    // 聚合内序号
    version: 1
  },
  data: { ... }                  // 事件负载（下面各表列出的都是 data 里的字段）
}
```

按信封字段分三类（**是否持久以 `"durable" in event` 为准**，不要凭事件名猜）：

1. **带 `durable` 的事件**（有持久事件日志序号 `aggregateID/seq/version`）：会话生命周期类（`session.created`、`agent.selected`、`model.selected`、`renamed`、`archived`、`forked`、`deleted` 等）、`session.inbox.*`、`session.execution.*`、`session.step.started / first-token / streamed / ended / failed`、`session.text.started / ended`、`session.reasoning.started / ended`、`session.tool.input.started / ended`、`session.tool.called / durable / success / failed`、`session.retry.scheduled`、`session.compaction.started / ended / failed`、`session.revert.*`、`session.shell.started / ended`、`session.skill.activated`、`session.synthetic` 等（📦 2.4.5 类型里带 `durable` 的会话事件约 40 多个）。
   ⚠️ 带 `durable` **不等于**"一定写入会话转录"：例如 `step.started`、`step.first-token`、`tool.input.started` 都有 `durable`，但不是消息；需要最终内容仍以 `message.list` 为准。
2. **不带 `durable` 的实时/通知事件**：增量类（`session.text.delta`、`session.reasoning.delta`、`session.tool.input.delta`、`session.compaction.delta`）、`session.tool.progress`、`session.status`、`session.idle`、`session.usage.updated`；人工交互类（`permission.asked`、`permission.replied`、`form.created`、`form.replied`、`form.cancelled`）；以及目录/环境通知类（`project.updated`、`model.updated`、`config.updated`、`filesystem.changed`、`pty.*`、`shell.created/exited/deleted`、`worktree.updated` 等）。它们对实时体验很重要，但**没有持久日志序号，不能当作唯一最终数据源**；断线/重连后要用状态 API 校准。
3. **本地标记**：`server.connected`，由客户端共享连接产生/转发，`data: { stream?: string }`，没有 `created` 的保证；不能放进 `subscribe({ types })`（类型上被排除，且总是自动投递）。

> `location` 字段在会话事件上通常是 `{ directory, workspaceID? }`；`rpc.*` 事件必带 `location`（第 15 章）。

### 1.3 按会话过滤事件：不要假设 `event.data.sessionID` 存在

一个共享的 SSE 连接会收到所有会话、所有 Location 的事件。**多数**会话事件的 `data.sessionID` 是会话 ID，但有重要例外，而且并非所有事件都有 `sessionID`：

- `form.created`：会话 ID 在 **`event.data.form.sessionID`**（`data` 里是 `{ form }`）；漏掉它，审批/表单面板就收不到新表单。
- `server.connected`：只有 `data.stream`。
- 目录/配置类事件（`model.updated`、`config.updated` 等）：`data` 为空对象或与业务无关。
- `session.created` 的 `sessionID` 在 `data.sessionID`（✅ 实测）；工具/文本/执行事件也在 `data.sessionID`。

写一个统一的提取函数，所有事件循环都先用它再过滤：

```ts
function sessionIdOf(event: OpenCodeEvent): string | undefined {
  if (event.type === "form.created") return event.data.form.sessionID
  if (event.type === "server.connected") return undefined
  // 其它事件的 data 形状不一：用属性检查 + 类型守卫，别直接假设一定存在
  const data = event.data as { sessionID?: unknown }
  return typeof data?.sessionID === "string" ? data.sessionID : undefined
}
```

```ts
// 用法：先确认属于本会话，再处理（注意 permission 也是别的会话可能发来的）
if (sessionIdOf(event) !== sessionID) continue
```

> 单会话演示脚本（如 `examples/stream-chat.mjs`）可以直接写 `event.type === "form.created" ? event.data.form.sessionID : event.data?.sessionID`；产品代码建议封装成上面的 `sessionIdOf` 并补单元测试。

---

## 2. 核心事件速查

> "data 关键字段"只列最常用的；完整类型用 `grep` 在 `dist/promise/generated/types.d.ts` 里查对应 `export type SessionXxx`。

### 2.1 连接与全局

| 事件 | 触发时机 | data 关键字段 |
| --- | --- | --- |
| `server.connected` | SSE 建立后（以及迟到订阅者加入时） | `{ stream?: string }` |
| `location.shutdown` | Location 关闭 | `{}` |
| `project.updated` | 项目信息变化/活跃时间刷新（✅ 实测对话中也能看到它） | `{ id, canonical, vcs?, name?, icon?, commands?, time, sandboxes }` |
| `filesystem.changed` | 被监视的文件变化 | `{ file, event: "add" \| "change" \| "unlink" }` |
| `worktree.updated` / `worktree.resolved` | 工作树变化/解析 | `{ projectID }` / `{ projectID, directory, previous, adopted? }` |
| `vcs.branch.updated` | Git 分支变化 | `{ branch? }` |
| `mcp.status.changed` / `mcp.resources.changed` | MCP 服务器状态/资源变化 | `{ server }` |
| `config.updated`、`command.updated`、`skill.updated`、`plugin.updated` | 对应目录/配置刷新 | `{}` |
| `agent.updated`、`model.updated`、`provider.updated`、`models-dev.refreshed` | 模型/Agent/Provider 目录刷新 | `{}` |
| `credential.updated` / `credential.switched` | 凭据变化/切换 | 见类型 |
| `integration.updated`、`reference.updated`、`websearch.updated` | 集成/引用/搜索目录变化 | `{}` 等 |
| `installation.updated` / `installation.update-available` | 安装状态/有更新 | 见类型 |
| `tui.prompt.append`、`tui.command.execute`、`tui.toast.show`、`tui.session.select` | TUI 控制类事件（给 TUI 前端用） | 见类型 |

### 2.2 会话生命周期与目录

| 事件 | 触发时机 | data 关键字段 |
| --- | --- | --- |
| `session.created` | 会话创建 | `{ sessionID, projectID, location, slug, title?, agent?, model?, parentID?, metadata?, permissions?, version }` |
| `session.renamed` | 改标题 | `{ sessionID, title }` |
| `session.metadata.updated` | 改 metadata | `{ sessionID, metadata }` |
| `session.permissions` | 改会话权限 | `{ sessionID, permissions }` |
| `session.agent.selected` / `session.model.selected` | 切换 Agent/模型 | `{ sessionID, agent/model, previous? }` |
| `session.viewed` | 标记已读 | `{ sessionID, idle }` |
| `session.archived` / `session.unarchived` | 归档/取消 | `{ sessionID }` |
| `session.moved` | 会话迁移目录 | `{ sessionID, location, projectID, subpath? }` |
| `session.forked` | 会话被 Fork | `{ sessionID, parentID, boundary, instructions?, instructionEntries? }` |
| `session.deleted` | 会话删除 | `{ sessionID }` |
| `session.usage.updated` | 用量更新（✅ 实测 step 后出现） | `{ sessionID, cost, tokens }` |
| `session.instructions.updated` | 指令条目变化 | 见类型 |
| `session.synthetic` / `session.skill.activated` | 注入合成消息 / 技能激活 | `{ sessionID, text, ... }` / `{ sessionID, id, name, text }` |

### 2.3 收件箱与执行（最重要）

| 事件 | 触发时机 | data 关键字段 | 持久? |
| --- | --- | --- | --- |
| `session.inbox.enqueued` | 输入进入收件箱（✅ 实测） | `{ sessionID, inboxID, item: { type, payload, delivery } }` | 是 |
| `session.inbox.delivered` | 输入被取走投递给执行（✅ 实测） | `{ sessionID, inboxID }` | 是 |
| `session.inbox.cancelled` | 输入被取消（✅ 实测） | `{ sessionID, inboxID }` | 是 |
| `session.inbox.delivery.changed` | 输入的 delivery 被修改（✅ 实测） | `{ sessionID, inboxID, delivery }` | 是 |
| `session.execution.started` | 执行开始（✅ 实测） | `{ sessionID }` | 是 |
| `session.execution.succeeded` | 执行成功结束（✅ 实测） | `{ sessionID }` | 是 |
| `session.execution.failed` | 执行失败结束（✅ 实测） | `{ sessionID, error: SessionStructuredError }` | 是 |
| `session.execution.interrupted` | 执行被中断（✅ 实测 `reason: "user"`） | `{ sessionID, reason: "user" \| "shutdown" \| "superseded" \| "inactivity" }` | 是 |
| `session.retry.scheduled` | 模型调用将重试 | `{ sessionID, assistantMessageID, attempt, at, error }` | 是 |
| `session.step.started` | step 开始（✅ 实测） | `{ sessionID, assistantMessageID, agent, model, snapshot?, started }` | 是 |
| `session.step.first-token` | 收到首 token | `{ sessionID, assistantMessageID }` | 是 |
| `session.step.streamed` | 有流式输出 | `{ sessionID, assistantMessageID }` | 是 |
| `session.step.ended` | step 结束（✅ 实测） | `{ sessionID, assistantMessageID, finish, rawFinish?, cost, tokens, snapshot?, files? }` | 是 |
| `session.step.failed` | step 失败 | `{ sessionID, assistantMessageID, error, finish?, cost?, tokens?, snapshot?, files? }` | 是 |
| `session.status` | 会话状态变化（idle/busy/retry） | `{ sessionID, status: { type: "idle" } \| { type: "busy" } \| { type: "retry", ... } }` | 否 |
| `session.idle` | 会话空闲 | `{ sessionID }` | 否 |

> ⚠️ `session.status` 与 `session.idle` 在类型里存在，但"客户端 2.4.5 + 服务端 2.5.1"的本次实测执行中**没有观察到**。详见第 6 章。

### 2.4 流式内容：文本、推理、工具

| 事件 | 触发时机 | data 关键字段 |
| --- | --- | --- |
| `session.text.started` | 文本块开始 | `{ sessionID, assistantMessageID, ordinal }` |
| `session.text.delta` | 文本增量 | 同上 + `delta` |
| `session.text.ended` | 文本块结束 | 同上 + `text` |
| `session.reasoning.started` / `.delta` / `.ended` | 推理块开始/增量/结束 | `{ sessionID, assistantMessageID, ordinal, delta/text }` |
| `session.tool.input.started` | 工具参数开始流式生成 | `{ sessionID, assistantMessageID, id, name }` |
| `session.tool.input.delta` | 参数 JSON 增量 | `{ sessionID, assistantMessageID, id, delta }` |
| `session.tool.input.ended` | 参数生成结束 | `{ sessionID, assistantMessageID, id, text }` |
| `session.tool.called` | 工具被调用（⚠️ 无 name 字段） | `{ sessionID, assistantMessageID, id, input, executed, native? }` |
| `session.tool.progress` | 工具进度（可选） | `{ sessionID, assistantMessageID, id, metadata }` |
| `session.tool.durable` | 工具持久数据（可选） | `{ sessionID, assistantMessageID, id, data }` |
| `session.tool.success` | 工具成功 | `{ sessionID, assistantMessageID, id, content, metadata?, executed, native? }` |
| `session.tool.failed` | 工具失败 | `{ sessionID, assistantMessageID, id, error, content?, metadata?, executed, native? }` |

### 2.5 压缩、回滚、Shell、人工交互

| 事件 | 触发时机 | data 关键字段 |
| --- | --- | --- |
| `session.compaction.started` / `.delta` / `.ended` / `.failed` | 上下文压缩过程 | `{ sessionID, reason, inputID? }` / `{ sessionID, text }` / `{ sessionID, reason, model?, text, cost?, tokens? }` / `{ sessionID, reason, error }` |
| `session.revert.staged` / `.cleared` / `.committed` | 回滚暂存/清除/提交 | `{ sessionID, revert }` / `{ sessionID }` / `{ sessionID, to }` |
| `session.shell.started` / `.ended` | 会话级 Shell 开始/结束（✅ 实测） | `{ sessionID, shell }` / `{ sessionID, shell, output: { output, cursor, size, truncated } }` |
| `permission.asked` | 工具需要权限审批（✅ 实测） | `{ id, sessionID, action, resources, save?, metadata?, source?, message? }` |
| `permission.replied` | 已回复权限（✅ 实测） | `{ sessionID, requestID, reply: "once" \| "always" \| "reject" }` |
| `form.created` | 表单创建（✅ 实测） | `{ form: FormInfo }` |
| `form.replied` | 表单已回复（✅ 实测） | `{ id, sessionID, answer }` |
| `form.cancelled` | 表单已取消（✅ 实测） | `{ id, sessionID }` |

### 2.6 Shell / PTY / 实验性事件

| 事件 | 触发时机 | data 关键字段 |
| --- | --- | --- |
| `shell.created` / `shell.exited` / `shell.deleted` | 非交互 Shell 任务（✅ 实测 created/exited） | `{ info }` / `{ id, exit?, status }` / `{ id }` |
| `pty.created` / `pty.updated` / `pty.exited` / `pty.deleted` | PTY 生命周期 | `{ info }` / `{ info }` / `{ id, exitCode }` / `{ id }` |
| `persistent-pty.added` / `.removed` / `.updated` | 持久 PTY 生命周期 | 见类型 |
| `experimental.job.updated`、`artifact.updated`、`experimental.push.updated`、`experimental.mcp.event` | 实验功能事件 | 见类型 |
| `rpc.${rpcID}.${event}` | 插件 RPC 自定义事件 | 见第 15 章 |

完整事件名清单（104 个固定事件名 + `rpc.${string}` 模板类型；`server.connected` 总是自动投递、不能放进 `types`）见[附录 B](../reference/events.md)。

---

## 3. 断线、漏事件与重新对齐（生产重点）

事件流像"直播"：好看但不负责存档。真实 UI 必须假设**事件随时会漏、连接随时会断**。

### 3.1 一个健壮的事件消费者

```ts
type Snapshot = {
  messages: SessionMessageInfo[]
  session: SessionInfo
  inbox: SessionInboxInfo[]
  permissions: PermissionRequest[]
  forms: FormInfo[]
}

async function loadSnapshot(client: OpenCodeClient, sessionID: string): Promise<Snapshot> {
  const [session, latest, inbox, permissions, forms] = await Promise.all([
    client.session.get({ sessionID }),
    // ⚠️ 用 desc 取"最新"一页，再反转成时间正序用于展示；
    //     千万别用 order: "asc" + limit: 100，那拿到的是最旧的 100 条，长会话会漏掉刚结束的执行
    client.message.list({ sessionID, order: "desc", limit: 100 }),
    client.session.inbox.list({ sessionID }),
    client.permission.list({ sessionID }),
    client.session.form.list({ sessionID }),
  ])
  return { session, messages: latest.data.toReversed(), inbox, permissions, forms }
}

async function runSession(
  client: OpenCodeClient,
  sessionID: string,
  onEvent: (e: OpenCodeEvent) => void,
  signal: AbortSignal,
  sleep: (ms: number) => Promise<void>,
) {
  let attempts = 0
  while (!signal.aborted) {
    try {
      for await (const event of client.event.subscribe({ signal })) {
        if (event.type === "server.connected") {
          // 每次（重）连上：先对齐状态，再信任后续增量
          const snapshot = await loadSnapshot(client, sessionID)
          rebuildUiFromSnapshot(snapshot)
          attempts = 0
          continue
        }
        if (sessionIdOf(event) !== sessionID) continue // form.created 也包含在内（sessionIdOf 见 1.3）
        onEvent(event)
      }
    } catch (error) {
      if (signal.aborted) break
      // 事件源失败：所有当前订阅结束，等待后重新订阅
    }
    if (signal.aborted) break
    // 退避重连（示例：1s、2s、4s…上限 10s）
    await sleep(Math.min(1000 * 2 ** attempts++, 10_000))
  }
}
```

（`rebuildUiFromSnapshot`、`sleep` 按你的框架实现；`signal` 是外部传入的取消信号。注意重连期间用户操作仍需可用。）

### 3.2 对齐时要拉哪些东西

| 数据 | API | 为什么 |
| --- | --- | --- |
| 会话元信息/结果 | `session.get` | 标题、模型、`outcome`、花费/token、`revert`、归档状态 |
| 转录 | `message.list`（分页） | 最终文本、工具状态、idle 结果、历史消息 |
| 未投递输入 | `session.inbox.list` | 展示"排队中/可取消"的输入 |
| 待审批权限 | `permission.list({ sessionID })` 或 `permission.request.list({ location })` | 重连后仍要能批准/拒绝 |
| 待填表单 | `session.form.list({ sessionID })`（全局用 `form.list`） | 同上 |
| 目录/模型/Agent（若 UI 需要） | `agent.list` / `model.list` / `provider.list` 等 | 在收到 `*.updated` 事件后刷新 |

### 3.3 用 `onActivity` 做断流看门狗

- 服务端在 SSE 上定期写 keepalive 注释（Solid 连接源码注释写的是每 15 秒一次），即使没有业务事件也会触发 `onActivity`。
- 可以设一个 45 秒（Solid 默认 `idleTimeout = 45000`）看门狗：超过阈值没有任何 `onActivity`，就主动 `abort` 当前订阅并重连。
- 浏览器还可以监听 `online`、`visibilitychange`（页面回到前台）主动重新对齐；Solid 的 `createClientConnection` 已经内置了这些（含 `pageLifecycle` 选项）。

```ts
let lastActivity = Date.now()
let watchdog: ReturnType<typeof setTimeout>
function touch() {
  lastActivity = Date.now()
  clearTimeout(watchdog)
  watchdog = setTimeout(() => {
    if (Date.now() - lastActivity >= 45_000) {
      // 主动取消当前订阅，走重连流程
      abortController.abort()
    }
  }, 45_000)
}
const stream = client.event.subscribe({ signal: abortController.signal, onActivity: touch })
```

### 3.4 去重与顺序

- 持久事件带 `durable.seq`（同一 `aggregateID` 内递增）和 `event.id`；如果队列/重试导致你重复处理某事件，可用 `event.id` 做简单去重。
- 但不要用 `seq` 跨聚合比较，也不要假设事件顺序等于消息表顺序（事件是异步发布的；最终以 `message.list` 为准）。
- 应用操作（如 `permission.reply`、`session.prompt`）本身是 HTTP 调用，可能发生在事件处理过程中；**不要在事件 `for await` 里串行 `await` 慢请求**（例如等待用户输入或大文件上传），否则订阅缓冲会堆积。把事件尽快放进自己的内存队列/状态机，再异步处理。

---

## 4. 常见误区

- ❌ "订阅了就会收到我订阅之前发生的事件。" → 不会；先订阅并等 `server.connected`，再触发操作，或完成操作后主动 `loadSnapshot`。
- ❌ "Promise 的 `event.subscribe` 断了会自己重连。" → 不会；自己重连，或使用 Solid 的 `createClientConnection`。
- ❌ "按 `types` 过滤能减少服务端推送。" → 过滤在客户端共享连接内完成，不减少网络流量（但能减少你的处理开销）。
- ❌ "`event.subscribe` 可以传 headers 换认证。" → 不支持；用 `make({ headers })`。
- ❌ "在 `for await` 循环体里直接等 30 秒再处理下一条也没事。" → 每个订阅者缓冲 4096 条，慢消费者会被直接断开。
- ❌ "事件里的 `session.idle` 就是结束信号。" → 本次实测未观察到该事件；用 `session.execution.*` 或 `wait`。
- ❌ "事件流是唯一的真相。" → 事件是直播，状态 API（`message.list` 等）才是存档。

---

## 5. 练习

1. 不传 `types` 订阅所有事件，运行一次带工具的 prompt，列出你收到的所有事件类型，并与第 2 章时序图比对。
2. 同时创建两个订阅：A 只订阅 `["session.text.delta"]`，B 订阅全部；验证 A 仍会收到 `server.connected`（即使它不在 `types` 里），且两者收到的 `session.text.delta` 数量一致。
3. 在事件循环里 `await new Promise(r => setTimeout(r, 1000))` 再处理每条事件，快速触发大量事件，观察是否或多久会出现容量错误（可选，注意不要影响别人）。
4. 实现一个 10 秒没有 `onActivity` 就重连的看门狗（可以先把阈值设为 2 秒测试）。

下一章：[08 消息与转录](08-messages.md) —— 事件只是直播，落库的消息该怎么读、怎么渲染。
