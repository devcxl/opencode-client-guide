# 15 扩展能力：插件 RPC 与客户端托管 MCP

## 本章你会学会

- 插件怎样把自定义方法/事件暴露给客户端：RPC 契约、定义、实现、调用
- Promise 客户端里 `client.rpc(definition)` 的完整用法（含 location、错误、事件、原始调用），以及 Effect 版差异
- 反方向：用 `@opencode/client/mcp` 把你客户端里的工具"借给"服务器上的模型调用
- 两条链路的认证、重连、生命周期与实测结果
- 什么时候该写 RPC，什么时候该用客户端 MCP，什么时候两个都不需要

---

## 一、插件 RPC：给服务器加类型化的自定义 API

> **名词解释**：RPC（Remote Procedure Call，远程过程调用）就是"像调本地函数一样调用服务器上的函数"。这里特指 OpenCode 插件通过 `Rpc.define` 定义、客户端用 `client.rpc(definition)` 调用的类型化接口。MCP（Model Context Protocol）则是让模型/应用互相提供工具与上下文的标准协议；本节第二部分讲的是"客户端反过来作为 MCP 服务器给 OpenCode 提供工具"。

### 1. 它解决什么问题

原生客户端只有 OpenCode 内置的资源（会话、文件、模型……）。如果你的插件在服务器上维护了自己的状态/能力（例如"搜索内部知识库""触发部署""查询业务工单"），并且希望：

- 其他插件、TUI 插件、你的外部应用**类型安全地**调用它；
- 它还能主动推送自定义事件（例如 `updated`）；

就定义一个 **RPC**：

```mermaid
flowchart LR
    subgraph Plugin["插件包（npm）"]
        RPC["src/rpc.ts<br/>export const Acme = Rpc.define({...})"]
        IMPL["src/index.ts<br/>ctx.rpc.register(Acme, handlers)"]
    end
    subgraph Server["OpenCode 服务器（插件已加载）"]
        REG["RPC 注册表<br/>rpcID = acme"]
    end
    subgraph Client["你的应用"]
        DEF["import { Acme } from 'plugin/rpc'"]
        SUB["client.rpc(Acme)"]
    end
    DEF --> SUB
    SUB -->|"POST /api/rpc/acme/search"| REG
    REG --> IMPL
    IMPL -.->|"events.emit('updated', data)"| BUS["事件流 → rpc.acme.updated"]
    BUS --> SUB
```

### 2. 定义契约（插件侧）

```ts
// src/rpc.ts —— 这个文件只导出契约，不包含实现，供客户端/其他插件 import
import { Rpc } from "@opencode/plugin/rpc" // 等价于从 @opencode/schema/rpc 导入

export const Acme = Rpc.define({
  id: "acme",
  methods: {
    search: {
      input: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      errors: {
        not_found: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
      },
    },
  },
  events: {
    updated: {
      schema: {
        type: "object",
        properties: { itemID: { type: "string" }, text: { type: "string" } },
        required: ["itemID", "text"],
        additionalProperties: false,
      },
    },
  },
})
```

要点（📄 官方 RPC 文档 + 📦 `@opencode/schema/rpc` 类型）：

- `id` 唯一标识 RPC；方法在 HTTP 上对应 `POST /api/rpc/{rpcID}/{method}`。
- 每个方法必须有 `input` 和 `output` Schema；无参数/无返回值也要用空对象 Schema，调用时传 `{}`、返回 `{}`（返回 `undefined` 会 `rpc.invalid_output`）。
- Schema 支持 **JSON Schema**（简单、零依赖、TS 值为 `unknown`）或 **Standard Schema**（Zod/Valibot/ArkType 等，可推导类型）。Effect 客户端要求 **Effect Schema** 定义（见第 6 节）。
- `errors` 的每个 key 成为声明错误 `type`（如 `not_found`）；**以 `rpc.` 开头的名字被框架保留**（`rpc.unavailable`、`rpc.method_not_found`、`rpc.invalid_input`、`rpc.invalid_output`、`rpc.internal`）。
- `events` 必须存在（没有事件也写 `events: {}`）；事件 data 必须是对象 Schema（不能是标量/数组）。

### 3. 在插件里实现并注册

```ts
// src/index.ts
import { Plugin } from "@opencode/plugin"
import { Acme } from "./rpc.js"

export default Plugin.define({
  id: "acme-plugin",
  async setup(ctx) {
    let registration
    registration = await ctx.rpc.register(Acme, {
      search: async (input, context) => {
        const { query } = input as { query: string } // JSON Schema 时 input 是 unknown，需要自己收窄
        if (!query) return context.error("not_found", "Result not found", { query })
        const text = await findText(query, { signal: context.signal })

        // 可以主动推送事件；payload 要符合 events.updated.schema
        await registration.events.emit("updated", { itemID: "item-1", text: "ready" })

        return { text }
      },
    })
  },
})
```

要点：

- `ctx.rpc.register(definition, handlers)` 是**异步**的，返回 `registration`（带 `events.emit(...)`）。
- handler 第二个参数是 **`context`**（不是插件 `ctx`！）：`context.signal` 用于取消；`context.error(type, message, ...data)` 是**错误工厂**，返回声明错误对象。📦 2.6.6 类型：`RpcCallContext<M> = { signal: AbortSignal; error: Rpc.ErrorFactory<M> }`。
- 注册后同一个插件里可以用 `const acme = ctx.rpc(Acme); await acme.search(...)` 调用；`registration` 被 dispose 时 RPC 自动注销。
- **服务器必须加载了实现该 RPC 的插件**；客户端 import 契约并不会注册任何东西。调用不存在的 RPC 会得到 `rpc.unavailable` 之类的错误。

### 4. Promise 客户端调用

```ts
import { OpenCode } from "@opencode/client"
import { Acme } from "opencode-acme-plugin/rpc" // 只导入契约（.ts/.js 均可，客户端只当普通对象用）

const client = OpenCode.make({ baseUrl, headers })
const acme = client.rpc(Acme)

const abort = new AbortController()

// ⚠️ 事件不重放：如果方法在返回前就 emit 事件（上面 handler 正是如此），必须先订阅、再调用。
// 0) 先把共享 SSE 连接建立起来（原生订阅收到 server.connected 即可）
const warm = client.event.subscribe({ signal: abort.signal })[Symbol.asyncIterator]()
await warm.next() // { type: "server.connected" }

// 1) 先开始消费 RPC 事件（复用已连接的共享事件源；本地事件名 "updated" → rpc.acme.updated）
const updatedEvents = []
const listening = (async () => {
  for await (const event of acme.events.subscribe("updated", { signal: abort.signal })) {
    updatedEvents.push(event)
    if (updatedEvents.length === 1) break // 示例：收到一条就结束
  }
})()
await Promise.resolve() // 让订阅迭代器先登记到共享连接

// 2) 再调用会 emit 事件的方法：第一个参数是 input，第二个可选参数是 { location?, signal?, headers? }
const result = await acme.search(
  { query: "hello" },
  { location: { directory: "/workspace" }, signal: AbortSignal.timeout(10_000) },
)
await listening
console.log(result, updatedEvents.map((e) => [e.type, e.data]))

// 回调形式也可以（返回 unsubscribe；async handler 会串行 await；错误只记录到 console.error 并结束该监听）——
// 同样要在调用方法之前注册：
const unsubscribe = acme.events.on("updated", (event) => {
  console.log(event.type, event.data.itemID)
})
unsubscribe()

// 单独等待某条事件（注意同样存在"调用前未订阅"的竞态，单独使用只适合之后才发生的事件）：
for await (const event of acme.events.subscribe("updated", { signal: abort.signal })) {
  console.log(event.type, event.location.directory, event.data.text)
  break
}
```

> ✅ 实测过"先 warm 再 `listening` 再 `acme.search`"的顺序（`rpc-ordered.mjs`）：`result` 正常返回，`updatedEvents` 收到了 `["rpc.guide.pinged", 5]`。反过来先 `await acme.search(...)` 再订阅，则会错过 handler 在返回前发出的那条事件。

- 方法参数：若 `input` 类型为 `undefined` 可省略；否则第一个参数必填；第二个可选参数是 `RpcCallOptions`（`location?`、`signal?`、`headers?`）。
- **location 默认值**：不传时遵循原生请求默认（服务器默认 location / 默认头）；要操作特定项目请显式传。
- **Promise 客户端不本地执行 Schema 解析**：它把 input 发给服务器，服务器解析/校验并返回已经过解析的输出。JSON Schema 定义的 input/output 在 TS 里是 `unknown`，需要自己断言/收窄；Standard Schema 才有类型推导。
- **声明错误**：方法抛出的不是 `Error` 实例，而是普通对象 `{ type, message, data? }`（✅ 实测见下）。其他错误（未注册、传输、认证等）保持正常形态（`ClientError` / `_tag` 错误 / `rpc.*` 失败）。
- **事件**：`events.subscribe(name, { signal? })` 是 async iterable，收到的 event `type` 形如 `rpc.acme.updated`，带 `location`（必填）和 `data`；订阅接收该 RPC 在**所有 Location** 的事件，需要按 `event.location.directory` 过滤。事件是实时直播、不重放；与原生事件共享同一条 SSE 连接。
- **原始调用**仍然可用：`client.rpc.call({ rpcID, method, input, location? }, requestOptions?)` 返回 `{ output }`（✅ 实测 `{"output":{"text":"echo:raw"}}`）。

### 5. 实测记录

我们在隔离服务器上写了一个 `id: "guide"` 的小插件（配置目录下的 `plugins/guide-rpc-demo.ts`，使用当时基线 `@opencode/plugin@2.4.5`；本轮 2.6.6 升级未复跑该插件示例），定义 `echo` 方法（含 `empty` 声明错误）和 `pinged` 事件，并在 handler 里 `emit("pinged", { n: text.length })`。客户端调用结果：

```
ECHO {"text":"echo:hello"}
DECLARED_ERROR {"type":"empty","message":"text is empty","data":{}}
EVENTS [["rpc.guide.pinged",5,"/tmp/opencode/guide-lab/project"]]
RAW {"output":{"text":"echo:raw"}}
```

说明：

- 方法调用、声明错误（普通对象）、事件（带 `rpc.guide.pinged` 前缀与 location）、原始 `rpc.call` 全部工作。
- `hello` 长度 5 → 事件 `n: 5`，事件 location 为调用时传的目录。
- ⚠️ 实测中我们一开始在 handler 里误用了插件 `ctx.error`，得到 `rpc.internal`（服务端日志：`ctx.error is not a function`）。**正确写法是 handler 的第二个参数 `context.error(...)`**。

### 6. Effect 客户端 RPC

Effect 版的契约需要 **Effect Schema**（`Rpc.define` 来自 `@opencode/plugin/rpc` 的 Effect 版本或 `@opencode/schema/rpc`；定义类型为 `Rpc.Definition`，不是 `PortableDefinition`）：

```ts
import { Effect, Stream } from "effect"
import { Acme } from "opencode-acme-plugin/rpc"

const acme = client.rpc(Acme)
const result = yield* acme.search({ query: "hello" }, { location: { directory: "/workspace" } })

yield* acme.events.subscribe("updated").pipe(
  Stream.runForEach((event) =>
    Effect.logInfo("Plugin event", { type: event.type, location: event.location, text: event.data.text }),
  ),
)
```

- 方法返回 `Effect`，声明错误按 Schema 解码并进入错误通道（类型里能推断出 `not_found` 等错误）；取消跟随 Effect 中断。
- 事件是 `Stream`（无 `on`），每个事件带必填 `location`，类型同样带 `rpc.<id>.<event>` 前缀。
- 方法第二参数仍可传 `{ location, signal, headers }`；per-call headers 由 Effect 客户端内部注入。
- ⚠️ **订阅顺序同样重要**：Stream 是惰性的，直接照抄"先 `yield* acme.search(...)` 再 `yield* acme.events.subscribe(...)`"会错过方法调用期间 emit 的事件（官方片段展示的是"调用之后才发生的事件"的订阅写法）。如果事件可能在方法执行中触发，请先把 `acme.events.subscribe(...)` 的消费 fork 起来、并确认共享事件连接就绪（例如先用原生 `client.event.subscribe` 收到 `server.connected`），再调用方法。
- ⚠️ 本指南对 Effect RPC 只做了官方文档与类型核对，未做端到端实测；Promise RPC 链路（含上面的顺序修正）已实测。

---

## 二、客户端托管 MCP：把你的工具提供给模型（`@opencode/client/mcp`）

### 1. 角色反过来：服务器是 MCP 客户端

平时 MCP 是"OpenCode 服务器连接外部 MCP 服务器，获得工具"。`@opencode/client/mcp` 做的是反方向：

- **你的客户端**（Node/桌面/浏览器）通过 WebSocket 连到 OpenCode 服务器，作为一个 MCP 服务器，**托管若干工具**；
- **OpenCode 服务器是 MCP 客户端**，把模型对这些工具的调用通过 WebSocket 发给你的客户端执行；
- 工具只在这条 WebSocket 存活期间可用（名字：`<name>_<tool>`，文档约定；实测在启用 Code Mode 的服务器上模型通过内置 `execute` 工具调用 `tools.<name>.<tool>`，最终仍落到你的 handler）。

```mermaid
sequenceDiagram
    participant App as 你的客户端
    participant Server as OpenCode 服务器
    participant Model as 模型

    App->>Server: WebSocket /api/experimental/client-mcp?name=guidetools&location[directory]=...
    Server->>App: initialize（JSON-RPC）
    App->>Server: serverInfo / capabilities: { tools: {} }
    Server->>App: notifications/initialized
    App->>Server: tools/list → [{ name:"sum", inputSchema:{...} }]
    Model->>Server: 决定调用工具
    Server->>App: tools/call { name:"sum", arguments:{a:17,b:25}, _meta:{ "ai.opencode/sessionID":"ses_..." } }
    App->>App: handler(args, { sessionID })
    App->>Server: result { content:[{type:"text",text:"SUM_RESULT=42"}] }
    Server->>Model: 工具结果
```

### 2. 使用 `connectClientMcp`

```ts
import { connectClientMcp } from "@opencode/client/mcp"

const connection = connectClientMcp({
  url: "http://127.0.0.1:47821",        // 服务器 base URL（不是 endpoint 路径！可带 query）
  name: "guidetools",                   // 名字必须匹配 [a-zA-Z0-9_-]+
  directory: "/repo",                   // 会作为 location[directory] 查询参数
  headers: { authorization: "Basic ..." }, // Node 环境可带握手头；浏览器不能带，见下
  tools: [
    {
      name: "sum",
      description: "Add two numbers and return the result.",
      inputSchema: {
        properties: { a: { type: "number" }, b: { type: "number" } },
        required: ["a", "b"],
      },
      handler: async (args, ctx) => {
        // args 未在客户端校验（服务端按 inputSchema 校验后调用）；ctx.sessionID 是发起调用的会话
        return { content: [{ type: "text", text: `SUM_RESULT=${Number(args.a) + Number(args.b)}` }] }
      },
    },
  ],
})

// ... 在连接存活期间，模型可以调用你的工具 ...

await connection.close() // 停止重连并正常关闭（close code 1000）
```

参数与结果类型（📦 `dist/mcp.d.ts`）：

```ts
type ClientMcpOptions = {
  url: string                 // 服务器地址（http/https/ws/wss 均可，客户端会拼上 api/experimental/client-mcp 并转 ws）
  name: string
  directory?: string
  headers?: Record<string, string>   // 握手头，如 authorization
  tools: ReadonlyArray<ClientMcpTool>
  WebSocket?: typeof WebSocket       // 自定义 WebSocket 实现（测试/特殊运行时）
}
type ClientMcpTool = {
  name: string                // [a-zA-Z0-9_-]+；对模型暴露为 <name>_<tool>
  description?: string
  inputSchema?: Record<string, unknown> // JSON Schema；type:"object" 会被自动补上
  handler: (args: Record<string, unknown>, ctx: { sessionID?: string }) => ClientMcpToolResult | Promise<ClientMcpToolResult>
}
type ClientMcpToolResult = {
  content: ReadonlyArray<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  >
  isError?: boolean
}
type ClientMcpConnection = { close(): Promise<void> }
```

### 3. 它内部做了什么（📦 源码 + 实测）

- **端点拼接**：`url` 规范化后拼 `api/experimental/client-mcp`，保留原 query，再加上 `location[directory]` 和 `name`；`http→ws`、`https/wss→wss`。所以 `url` 要传**服务器基地址**（例如 `http://127.0.0.1:47821` 或带 ticket 的 `http://host:port?ticket=...`），不要传 `/api/experimental/client-mcp` 完整路径（否则会拼成 `/api/experimental/client-mcp/api/experimental/client-mcp` 并 401/404）。
- **JSON-RPC 处理**：只处理带 `id` 的请求：`initialize`（回显对方 protocolVersion，返回 `capabilities: { tools: {} }`）、`ping`、`tools/list`、`tools/call`；未知工具返回 JSON-RPC 错误 `-32602`，未知方法 `-32601`；handler 抛异常会被包成 `{ content:[{type:"text",text:error.message}], isError:true }`；通知类消息（无 id）不回复；坏 JSON 忽略。
- **重连**：socket 关闭后自动重连，退避 500ms 起、每次 ×2、上限 10s；只有收到 `notifications/initialized` 才把退避重置为 500ms；`close()` 后不再重连。
- **上下文**：服务器在 `tools/call` 的 `_meta["ai.opencode/sessionID"]` 里传发起调用的会话 ID，handler 的 `ctx.sessionID` 即来自这里（✅ 实测有值）；目前没有 progress/cancel 上下文（见公开 issue）。
- **参数校验**：客户端不校验 `arguments`；服务端会按 `inputSchema` 校验（工具名、JSON Schema 以服务器行为为准）。

### 4. 认证：Node 用 headers，浏览器用 ticket

- **Node 环境**：直接传 `headers: { authorization: "Basic ..." }`（或 Bearer），WebSocket 实现（Bun/Node ws 库）在握手时带上。✅ 实测用 headers 连接成功。
- **浏览器**：浏览器 WebSocket API 不允许自定义握手头，所以先通过普通 HTTP 取一张短时一次性 ticket，再把它放 URL query：

  ```ts
  const token = await client.experimental.mcp.client.token({
    location: { directory },
    name: "guidetools",
    "x-opencode-ticket": "1", // ⚠️ 这个端点同样要求 x-opencode-ticket: "1"
  })
  // 把 ticket 放在基地址的 query 里，connectClientMcp 会保留 base.search
  const connection = connectClientMcp({
    url: `http://127.0.0.1:47821?ticket=${encodeURIComponent(token.data.ticket)}`,
    name: "guidetools",
    directory,
    tools: [...],
  })
  ```

  ✅ 实测 token 接口返回 `{ ticket, expires_in: 60 }`；ticket 流程的完整回环未单独实测（headers 流程已端到端验证），如果连不上先检查：`url` 是否传了基地址、name 是否一致、ticket 是否过期、服务器 CORS/Origin 是否允许。

  > ⚠️ **ticket 与自动重连的冲突**：`connectClientMcp` 断线后会用**同一个 URL** 自动重连，而 ticket 是**一次性**的——第一次连接成功后 ticket 就被消费了，之后自动重连会认证失败并持续退避重试。因此上面这段只演示"初次连接"的思路，**不能直接当作长期自动恢复方案**。浏览器场景若要断线重连，需要在连接断开后重新调用 `experimental.mcp.client.token({...})` 拿新 ticket，并用带新 ticket 的 URL 重新 `connectClientMcp`（旧的 `close()` 掉）；`connectClientMcp` 本身目前没有暴露 close/error 回调，可以用 `WebSocket` 选项传入自定义实现或在轮询/健康检查里重建。完整的浏览器 ticket 回环与重连策略本指南尚未端到端验证，上线前请自测。

### 5. 端到端实测

脚本 `mcp-call-flow.mjs`（headers 方式）连上服务器后创建会话，提示模型：

> Call the tool named `guidetools_sum` with a=17 and b=25, then reply with only the tool's result.

实测结果（摘要）：

- 服务端日志：`mcp client attached server=guidetools tools=1`；
- 模型通过服务器内置的 `execute` 工具发现并调用了 `tools.guidetools.sum`（参数 `{a:17,b:25}`）；
- 我们的客户端 handler 被调用：`HANDLER_CALLED {"args":{"a":17,"b":25},"sessionID":"ses_..."}`；
- 工具结果 `SUM_RESULT=42` 返回给模型，模型最终文本回答 `SUM_RESULT=42`。

### 6. 实用建议

- **保持连接存活**：连接关闭（`close()` 或客户端进程退出）后工具立即不可用；在需要模型调用工具的整个会话期间保持 socket 打开。
- **工具命名清晰**：模型看到的是 `guidetools_sum` 或 `tools.guidetools.sum`（取决于服务器的工具暴露方式）；`description` 与 `inputSchema` 写清楚，减少模型误用。
- **把 `sessionID` 用起来**：handler 可根据发起调用的会话做权限/上下文区分（例如只允许操作该会话所属项目）。
- **错误可读**：handler 抛出的 Error message 会作为 `isError: true` 的文本返回给模型；写用户能理解、模型能据此纠正的错误。
- **长耗时工具**：目前 helper 不提供 progress/取消；长任务注意超时与资源释放，必要时轮询自己的任务状态。
- **实验性**：`/api/experimental/client-mcp` 及 helper 可能变化；用同版本服务器/客户端测试。
- **不是替代服务器插件**：需要工具在无客户端连接时也一直可用，写服务器插件；工具依赖客户端本地状态/UI/设备能力时，用客户端托管 MCP。

---

## 三、怎么选：RPC vs 客户端 MCP vs 普通 API

| 需求 | 方案 |
| --- | --- |
| 外部应用调用你插件里的方法、订阅其事件 | **插件 RPC**（`client.rpc(contract)`） |
| 让模型调用你客户端里的工具（例如 IDE 当前打开的文件、桌面 UI 操作、设备能力） | **客户端托管 MCP**（`connectClientMcp`） |
| 只是读写 OpenCode 已有的会话/文件/模型/权限 | 原生 API（前面各章） |
| 服务器插件之间共享能力，且不涉及外部客户端 | 插件内 `ctx.rpc(Def)` 或直接调用模块；也可导出 RPC 给外部 |
| 工具不依赖客户端、必须常驻 | 服务器插件工具（不是客户端 MCP） |

---

## 四、练习

1. 仿照 `guide` 插件写一个 RPC：`add({a,b}) -> {sum}`，带一个声明错误 `negative`（当任一参数 < 0 时返回）和一个事件 `added`；在客户端用 `client.rpc(def).add(...)` 测试正常、错误、事件三种路径。
2. 在 `connectClientMcp` 示例里增加一个 `getSessionTitle` 工具，用 `ctx.sessionID` 调 `client.session.get` 返回标题（注意：handler 里可以用闭包访问你的 client）。
3. 比较：如果模型要调用的工具需要访问服务器本地文件，应该用客户端 MCP 还是服务器插件？为什么？
4. 为什么 `client.rpc.call` 的 `input` 在声明错误抛出时不会带 `Event` 包装？观察一次声明错误的捕获值，说明它和 `ClientError` 的区别。

下一章：[16 实验性与长尾 API](16-experimental-and-longtail.md) —— 把剩下的能力扫一遍，知道遇到需求时去哪里找。
