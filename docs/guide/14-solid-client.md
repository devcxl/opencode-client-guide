# 14 Solid 客户端：`@opencode/client/solid` 响应式工具箱

## 本章你会学会

- `@opencode/client/solid` 提供哪些能力，它和 Promise 入口是什么关系
- `createClientConnection` 如何管理一条自动重连的事件连接
- `createData` 如何把事件 + 普通 API 汇聚成 Solid 响应式 store（会话、消息、收件箱、权限、表单、目录……）
- 一个可运行的最小接线示例，以及数据层常用方法
- 什么时候值得用它（以及什么时候不要用）
- 使用前提与坑：Solid 响应式根、事件总线接线、初始同步

> ⚠️ 重要定位：`@opencode/client/solid` 不在官方 "JavaScript" 客户端主文档里，更像是给官方 TUI / Desktop 这类 Solid 前端用的**低层工具箱**（📦 从 2.6.7 编译产物和 `.d.ts` 整理，并用 Solid 1.9.12 做了最小示例实测）。它的 API 面较宽、版本间可能变动，没有现成文档；如果不是在用 Solid，**直接用 Promise 入口**即可（第 2～11 章）。本节帮你读懂它、必要时能用起来。

---

## 1. 导出清单（📦 2.6.7）

从 `@opencode/client/solid` 导出：

| 导出 | 作用 |
| --- | --- |
| `createClientConnection(initialApi, options)` | 建立/维护 SSE 事件连接：连接超时、断线重连、状态 store、事件批量分发（默认 10ms 合并）、可选的页面生命周期处理、空闲看门狗 |
| `createData(config)` | 创建响应式数据 store：缓存会话/消息/收件箱/权限/表单/项目/Shell/Job/Location 资源，并用事件驱动更新 |
| `createSessionRetention(input)` | 根据当前会话/保留列表/数量上限，自动淘汰旧会话的重缓存（内存管理） |
| `lastAssistantWithUsage(messages, boundary?)` | 找上下文用量对应的最新 assistant 消息（与官方前端口径一致） |
| `createPersistentPtyClient(api, { url, openSocket? })` | 持久 PTY WebSocket 客户端（`connect({ ptyID, cursor, attachmentID, takeover? })` → `Promise<WebSocket>`） |
| `decodePersistentPtyMessage(text)` | 用 Effect Schema 解码持久 PTY 控制消息，返回 `Option` |
| `persistentPtyFrame({ cols, rows }, data?)` | 构造持久 PTY 的二进制帧（`Uint8Array`） |
| `PersistentPtyMessage` | 持久 PTY 消息 Schema |
| `locationKey(location)` | Location → 稳定缓存键（`JSON.stringify([directory, workspaceID])`） |
| `settleMs` | `createData` 事件合并延迟（150ms） |
| `defaultIdleTimeout` / `foregroundIdleThreshold` | 45000ms / 20000ms（连接看门狗与回到前台重连阈值） |

`package.json` 中 `solid-js` 是可选 peer（`>=1.9.0`）。

---

## 2. 两部分如何配合

```mermaid
flowchart LR
    subgraph Conn["createClientConnection"]
        SSE["api.event.subscribe()"]
        RECON["重连 + 退避 + 看门狗"]
        ST["status store<br/>connected / connecting / reconnecting"]
    end
    subgraph Bus["你的事件总线（示例中手写）"]
        ON["on(type, handler)"]
        LISTEN["listen(handler)"]
    end
    subgraph Data["createData"]
        STORE["Solid store<br/>session / message / pending / permission / form / location ..."]
    end
    SSE --> RECON --> ST
    RECON -->|"onEvent(event)（约 10ms 批量）"| Bus
    Bus --> Data
    Data -->|"api().session.sync 等<br/>(只在 connected 时刷新)"| API["Promise 客户端 HTTP API"]
    Data -->|"onCleanup 注册的 handler / listen"| STORE
```

- **`createClientConnection` 负责"连接"**：它接收一个 **`OpenCodeClient` 实例**（`createClientConnection(initialApi, options)`，不是访问函数），自己调用 `initialApi.event.subscribe({ signal, onActivity })`，处理连接超时（2000ms）、断线后延迟重连（默认 1000ms，可用 `reconnectDelay` 调整）、慢流看门狗（默认 45000ms 无任何数据就中止重连）、可选 `reconnect` 回调重新解析服务端点并返回新的 client。
- **`createData` 负责"状态"**：它接收 `api: () => OpenCodeClient`（注意这里是访问函数，方便重连后拿到新 client）、`directory`、事件源 `event: { on, listen }` 和可选 `connection`。它用 `on`/`listen` 订阅事件，把初始读取和事件驱动的刷新写进 Solid store（`createStore`），对外暴露一堆读取与操作方法。
- 你需要写一小段"事件总线"把两者接起来：`createClientConnection` 的 `onEvent` 把事件分发出去；`createData` 通过 `event.on(type, handler)` 和 `event.listen(handler)` 接收。

---

## 3. 最小可运行接线（✅ 实测）

`examples/solid-store.mjs` 是完整代码（带连接/创建/prompt/等待 idle 的超时、错误向外传播、只在校验 `idle.outcome === "succeeded"` 后删除会话）：

```js
// Solid 入口：createClientConnection 管事件连接，createData 维护响应式本地 store。
import { createRoot } from "solid-js"
import { OpenCode } from "@opencode/client"
import { createClientConnection, createData } from "@opencode/client/solid"
import { Service } from "@opencode/client/service"

const directory = process.env.OPENCODE_DIRECTORY ?? process.cwd()
const endpoint = process.env.OPENCODE_URL
  ? {
      url: process.env.OPENCODE_URL,
      auth: process.env.OPENCODE_PASSWORD
        ? { type: "basic", username: "opencode", password: process.env.OPENCODE_PASSWORD }
        : undefined,
    }
  : await Service.ensure()

const api = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

let dispose
let resolveDone, rejectDone
const done = new Promise((resolve, reject) => {
  resolveDone = resolve
  rejectDone = reject
})

createRoot((cleanup) => {
  dispose = cleanup

  // 一个极简事件总线：createClientConnection 收事件 → 分发给 createData
  const byType = new Map()
  const listeners = new Set()
  const bus = {
    on(type, handler) {
      if (!byType.has(type)) byType.set(type, new Set())
      byType.get(type).add(handler)
      return () => byType.get(type)?.delete(handler)
    },
    listen(handler) {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
  }
  const publish = (event) => {
    for (const handler of byType.get(event.type) ?? []) handler(event)
    for (const listener of listeners) listener({ name: event.type, details: event })
  }

  const connection = createClientConnection(api, { onEvent: publish })
  const data = createData({
    api: () => api,
    directory,
    event: bus,
    connection,
    onError: (error) => console.error("store refresh failed:", error),
  })

  void (async () => {
    // 1) 等连接就绪（有超时）
    while (connection.status() !== "connected") await sleep(50)
    console.log("connection:", connection.status())

    // 2) 乐观创建：立刻拿到本地 id，request 才是真正的 HTTP 创建
    const { id, request } = data.session.create({ title: "guide solid" })
    console.log("session:", id)
    await withTimeout(request, 10_000, "创建会话")
    data.session.setStatus(id, "running")

    // prompt 会先乐观写进 store（pending + user 消息），再发请求
    await withTimeout(
      data.session.prompt({ sessionID: id, text: "Reply with exactly: solid works" }),
      10_000,
      "投递 prompt",
    )

    // 3) 事件驱动 store 追加 assistant / idle 消息；轮询等 idle 出现（最多 30 秒）
    let idle
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      idle = data.session.message.list(id).find((message) => message.type === "idle")
      if (idle) break
      await sleep(100)
    }
    if (!idle) {
      // 超时不删会话：它可能仍在服务器上运行，需要用户检查/中断
      throw new Error(`等待 idle 超时；会话 ${id} 可能仍在运行，未自动删除`)
    }
    console.log("idle message outcome:", idle.outcome)
    if (idle.outcome !== "succeeded") {
      throw new Error(`执行未成功：${idle.outcome} ${JSON.stringify(idle.error ?? null)}（会话 ${id} 保留）`)
    }

    const messages = data.session.message.list(id)
    console.log("message types:", messages.map((message) => message.type))
    const text = messages
      .filter((message) => message.type === "assistant")
      .flatMap((message) => message.content)
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("")
    console.log("answer:", text)

    // 4) 只在确认执行结束后才删除会话
    await api.session.remove({ sessionID: id })
  })().then(resolveDone, rejectDone)
})

try {
  await withTimeout(done, 60_000, "示例总流程")
} finally {
  dispose()
  console.log("disposed")
}
```

✅ 实测输出：

```
connection: connected
session: ses_d79655169ffe2HoTD5Kj5J7C1Q
idle message outcome: succeeded
message types: [ 'user', 'assistant', 'idle' ]
answer: solid works
disposed
```

可以看到：

- `data.session.create` 是**乐观创建**：立即返回 `{ id, request }` 并在 store 里放入一条临时会话，`request` 是真正的 HTTP 创建 Promise；成功后 `remember(info)` 更新。
- `data.session.prompt` 也是乐观的：先把 user 消息写进 store 与 pending 列表，再发 HTTP 请求；失败会回滚（`outbox` 逻辑）。
- 事件（`session.inbox.enqueued/delivered`、`session.text.*`、`session.step.*`、`session.execution.*` 等）驱动 store 把 assistant 消息和 idle 消息补全——你不需要自己解析每个流式事件。
- 示例在 30 秒内没等到 `idle` 会抛错并**保留会话**（它可能还在服务器上跑，不能贸然删除）；只有确认 `idle.outcome === "succeeded"` 后才 `api.session.remove`。
- 删除会话后服务端的 `session.deleted` 事件也会让 store 标记 missing（`data.session.missing(id)` 会变成 `true`；示例里没有额外调用 `forget`）。

---

## 4. `createClientConnection` 详解

```ts
const connection = createClientConnection(initialApi, {
  onEvent(event) { /* 每条事件（约 10ms 批量） */ },
  reconnect: async (signal) => {
    // 可选：连接断开后重新解析服务（例如 Service.ensure()），返回新的 client 或 undefined
    // 若返回新 client，attempt === 1 时立即重试
  },
  flushInterval: 10,        // 事件批量刷新间隔（ms），默认 10
  reconnectDelay: 1000,     // 断线后重连等待（ms），默认 1000（2.6.x 新增）
  pageLifecycle: true,      // 可选：监听 pagehide/pageshow/online/visibilitychange 自动暂停/重连（浏览器）
  idleTimeout: 45_000,      // 多久没收到任何字节（含 keepalive）判定流卡死；默认 45000
  log: { debug, info },     // 可选日志回调
})
```

返回：

```ts
{
  status(): "connected" | "connecting" | "reconnecting",
  attempt(): number,
  error(): string | undefined,
  internal: {
    history(): ClientConnectionEvent[], // 最近 50 条连接状态历史
    resync(reason: string): void,       // 主动断开当前流并重连（保留现有订阅语义）
  },
}
```

📦 行为细节：

- **创建即启动**（不是惰性）：内部立刻进入连接循环；等待第一条事件且必须是 `server.connected` 才算连接成功（2 秒超时）。
- 每次重连 `attempt` 递增；连接持续超过 1 秒则重置 attempt（快速恢复时不会一直退避太久）；断开后固定等待 `reconnectDelay`（默认 1000ms）再试。
- `idleTimeout` 看门狗在连接成功后每次收到数据重置；若长时间无字节（服务端有 keepalive，所以正常情况下不会触发）则中止当前流并重连。
- 事件在 `flushInterval` 内用 Solid `batch` 合并后调用 `onEvent`；并发安全。
- `pageLifecycle` 会注册浏览器事件：`pagehide` 停、`pageshow` 启、`online` 触发 resync、页面回到前台且静默超过 `foregroundIdleThreshold`（20s）触发 resync；`onCleanup` 时自动解绑。
- 必须在 Solid 响应式根（`createRoot` / 组件）内调用；`onCleanup` 时停止连接并清理定时器。
- 连接状态变化不会通过 `onEvent` 发给 `createData`（除了 `server.connected` 本身）；`connection.status()` 是 accessor，配合 Solid 响应式即可。

---

## 5. `createData` 详解

### 5.1 配置

```ts
const data = createData({
  api: () => client,               // 每次访问用最新 client（配合重连替换 api）
  directory: "/repo",              // 默认 Location 目录
  initialMessageLimit: () => 50,   // 可选：首屏消息窗口大小（默认 20，实际由内部使用）
  event: { on, listen },           // 必须：事件源（见上面总线）
  connection,                      // 可选：传入后只在 connected 时做事件驱动的刷新
  onError(error) {},               // 可选：事件驱动刷新失败回调
  omitToolFileData: false,         // 可选：丢弃工具结果里的内联 data: 文件，省内存（可传函数动态判断）
})
```

### 5.2 返回对象（📦 完整接口见 `dist/solid/data.d.ts`）

**事件**：`data.on(type, handler)`、`data.listen(handler)`（透传自配置，方便组件订阅）。

**`data.session`**：

| 分类 | 方法 |
| --- | --- |
| 读取 | `list()`（按更新时间排序）、`get(id)`、`missing(id)`、`creating(id)`、`root(id)`、`family(id)`、`cost(id)`、`status(id): "idle" \| "running"`、`active(): string[]` |
| 管理 | `remember(info)`、`forget(id)`、`setStatus(id, status)`、`evict(id)`（清理该会话家族的重缓存） |
| 输入/收件箱 | `input.list(id)`、`input.has(id, inboxID)`、`pending.list(id)`、`pending.status(id, inboxID)`（`starting/steering/stranded/queued`）、`pending.sync(id)`、`pending.invalidate(id)` |
| 创建/发送 | `create({ id?, title?, agent?, model?, location?, projectID? })` → `{ id, request: Promise<SessionInfo> }`；`prompt(input & { gate?, prepare? })`；`sequence(sessionID, send, prepare?)`；`compact({ sessionID, model? })` |
| 同步 | `sync(sessionID, { children? })`、`invalidate(sessionID)` |
| 消息 | `message.list(id)`、`message.get(id, messageID)`、`message.sync(id)`、`message.loadMore(id, { all?, signal?, beforePublish? })`、`message.more(id)`、`message.loading(id)`、`message.invalidate(id)`、`message.restoreFiles()` |
| 权限 | `permission.list(id)`、`permission.sessions()`、`permission.sync(id)`、`permission.invalidate(id)`、`permission.reply(input)` |
| 表单 | `form.list(id, ref?)`、`form.sessions()`、`form.sync(id, ref?)`、`form.invalidate(id, ref?)`、`form.reply(input, ref?)`、`form.cancel(input, ref?)` |

**`data.project`**：`list()`、`get(projectID)`、`sync()`、`invalidate()`、`permission.list/sync/invalidate(projectID)`。

**`data.shell`**：`list(location?)`、`listBySession(sessionID)`、`get(id)`、`sync(ref?)`、`invalidate(ref?)`。

**`data.job`**：`list(sessionID)`、`sync(sessionID)`、`invalidate(sessionID)`。

**`data.location`**：

| 方法 | 说明 |
| --- | --- |
| `info(ref?)`、`default()`、`syncInfo(ref?)`、`sync(ref?)`、`invalidate(ref?)` | Location 信息与默认 Location（默认 `{ directory: config.directory }`） |
| `vcs.info/sync/invalidate(ref?)` | VCS 信息 |
| `flag(key, ref?)`、`flags.list/sync/invalidate(ref?)` | 特性开关 |
| `usage.limits/sync(ref?)` | 用量限额 |
| `agent.list/sync/invalidate`、`command.list/...`、`config.list/...`、`integration.list/...`、`model.list/...`、`provider.list/...`、`reference.list/...`、`skill.list/...` | 各目录资源：`list(ref?)` 读取缓存、`sync(ref?)` 拉取、`invalidate(ref?)` 失效 |
| `mcp.server.list/sync/invalidate`、`mcp.resource.list/sync/invalidate` | MCP 服务器与资源目录 |
| `websearch.list(location?)`、`websearch.refresh(ref?)` | Web 搜索 Provider 列表与刷新 |

### 5.3 内部机制（理解它才能少踩坑）

- **按需加载 + 去重**：`sync.*` 使用内部的同步状态机（`createSync`）避免并发重复请求；`invalidate` 后下次 `sync` 才重新拉取。**`createData` 创建后不会自动拉取所有数据**，需要你调用对应的 `sync`（或通过 `create/ prompt` 等操作触发）。
- **事件驱动刷新**：`createData` 用 `event.listen` 注册全局处理器（`handleEvent`），在收到相关事件时（如 `session.created`、`session.inbox.enqueued`、`session.execution.*`、`permission.asked`、`form.created`、`session.renamed/archived/deleted` 等）增量更新 store，或延迟 `settleMs = 150ms` 后重新拉取对应资源；对 `provider.updated/model.updated/agent.updated/command.updated/skill.updated` 等目录事件会触发对应缓存刷新。`connection` 未连接时 `refresh` 会跳过，等连上后由同步逻辑补齐。
- **乐观更新**：`session.create`、`session.prompt`、`compact` 会先把用户可见状态写入 store（pending / 临时 user 消息），失败回滚。
- **内存保护**：`omitToolFileData` 可以把工具结果里 `data:` 文件内容替换为空 base64；`restoreFiles()` 可在需要时按消息重新拉取；`createSessionRetention` 可以按上限淘汰旧会话重缓存：

  ```ts
  import { createSessionRetention } from "@opencode/client/solid"
  createSessionRetention({
    session: data.session,          // 需要 list/root/evict（可选 message.list）
    current: () => currentSessionID, // Accessor<string | undefined>
    keep: () => pinnedSessionIDs,    // Accessor<readonly string[]>
    limit: 50,
  })
  ```

---

## 6. 适用场景与建议

**适合使用 Solid 入口的场景**：

- 你在写 Solid 应用（官方 TUI/Desktop 风格），希望"少写事件解析 + store 同步"：会话列表、消息流、工具状态、权限、表单、收件箱都能直接用现成的 store 方法。
- 需要自动重连 + 看门狗 + 页面生命周期处理（`createClientConnection`）。
- 需要持久 PTY 客户端与上下文用量计算（`lastAssistantWithUsage`）。

**不建议 / 需要注意**：

- 非 Solid 框架：不要用 `/solid`（它依赖 `solid-js` 响应式系统）。React/Vue 用户自己写事件 + store 更好（第 6、7 章）。
- 它不在主文档里、接口面广，升级 `@opencode/client` 时要重新跑集成测试。
- 必须理解"store 需要你主动 `sync`"以及"连接断开时事件驱动刷新会跳过"；首次进入页面要显式 `data.session.sync(id)` / `data.location.model.sync(ref)` 等。
- 所有 `create*` 都要在 Solid 响应式根或组件内调用（内部用 `onCleanup`），否则会报错或无法清理。
- 事件总线必须同时实现 `on`（按类型分发，参数是 event）和 `listen`（全量分发，参数是 `{ name, details }`）两种回调形式；漏掉 `listen` 会导致 store 收不到事件刷新。

---

## 7. 练习

1. 运行 `examples/solid-store.mjs`，在创建会话后先打印 `data.session.creating(id)`、`data.session.status(id)`、`data.session.message.list(id)`，观察乐观更新。
2. 在示例里把 `createData` 的 `onError` 换成计数打印，然后故意断网/停掉服务器几秒，观察 `connection.status()` 从 `connected` → `reconnecting` → `connected` 的变化（如果用了 `reconnect` 回调记得重新 ensure）。
3. 给示例补上 `data.location.model.sync(ref)` 与 `data.location.model.list(ref)`，验证目录缓存读取。
4. 试读 `dist/solid/data.d.ts`，找出 `session.permission` 和 `session.form` 的同步、回复方法，思考如何在 Solid 审批面板中组合 `connection.status()` 与这些方法。

下一章：[15 RPC 与客户端 MCP](15-rpc-and-mcp.md) —— 扩展服务器与客户端能力的两种方式。
