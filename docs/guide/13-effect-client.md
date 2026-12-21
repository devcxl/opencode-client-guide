# 13 Effect 客户端：`@opencode/client/effect`

## 本章你会学会

- Effect 入口和 Promise 入口的关系与取舍
- 如何安装、创建客户端、注入带认证的 `HttpClient`
- 为什么 Effect 版要求 `AbsolutePath.make(...)`、`Location.Ref.make(...)` 这类"Schema 值"
- 类型化错误通道怎么用 `catchTag` 处理（含 `SessionNotFoundError` 实测）
- 事件 `Stream`、本地服务 `Service`、Effect RPC 的写法
- Effect 入口与 Promise 入口在 2.6.6 的**具体差异与缺项**（避免照搬踩坑）

---

## 1. 要不要用 Effect 入口？

> **没接触过 Effect 的读者先看这段**：Effect 是 TypeScript 的函数式异步编程库。你可以把它粗略理解成"把 Promise、try/catch、依赖注入、取消、重试都统一成一种带类型的数据结构"：`Effect<成功值, 错误类型, 需要的依赖>`；用 `Effect.gen(function* () { ... yield* ... })` 写起来很像 async/await；错误不是抛出来，而是进"错误通道"由类型系统追踪；`Stream` 是它的异步流（类似 AsyncIterable 但可组合、可中断）。只用 Promise 的读者可以先跳过本章，不影响阅读其它章节。

| 你的情况 | 建议 |
| --- | --- |
| 普通 Node / 浏览器应用，只想要简单的 Promise 调用 | 用 `@opencode/client`（主入口） |
| 项目已经是 Effect 4 技术栈，或者你想用类型化错误通道、Schema 解码、Stream、结构化并发/取消 | 用 `@opencode/client/effect` |
| 不确定 | 先用 Promise 入口；需要时再混用（两个入口可以同时装，互不冲突） |

Promise vs Effect 对比（📦 2.6.6 + ✅ 实测（示例已复测））：

| 维度 | Promise 入口 | Effect 入口 |
| --- | --- | --- |
| 运行时依赖 | 仅 `fetch`（零 Effect/Solid） | 需要 `effect@4.1.0` + 你提供 `HttpClient` |
| 输入 | 普通 TS 结构（字符串目录、`{ directory }`） | **Canonical 解码值**：`AbsolutePath`、`Location.Ref`、`Session.ID` 等 branded 类型；`location` 里的目录必须是 `AbsolutePath.make(...)` |
| 输出 | 服务端 JSON 的结构化类型，不做运行时 Schema 解码 | 返回 **Schema 解码后的值**，失败进入 `SchemaError` 错误通道 |
| 错误 | 抛异常（`ClientError` / `_tag` Error） | `Effect.Effect<A, E, R>`：错误在类型里，`catchTag("SessionNotFoundError", ...)` 等 |
| 取消 | `RequestOptions.signal`（中止表现为 `ClientError("Transport")`） | Effect 的 interruption（`Effect.timeout`、fork/join、`Stream` 中断），无需手传 signal |
| 事件 | `AsyncIterable`，可传 `{ types, signal, onActivity }`；共享连接 | `Stream.Stream`，仅 `{ types? }`；与 RPC 共享连接；中断/停止即取消订阅 |
| RPC | `client.rpc(def)`（JSON/Standard Schema）+ `client.rpc.call` 原始调用 | `client.rpc(def)`（Effect Schema，错误进错误通道；事件是 `Stream`） |
| 方法覆盖 | 全量（含 `file.read/write`、PTY、Shell 等） | ⚠️ **不是逐一对应**：例如 2.6.6 的 Effect 入口 `file` 相关能力只有顶层 `file.list/find` 与 `experimental.file.watch/unwatch`，**没有 `file.read` / `file.write`**；`message` 顶层有 `list`，单条读取在 `session.message.get`。用前查 `dist/effect/client.d.ts` |
| 认证 | `OpenCode.make({ headers })` | 在 `HttpClient` 上 `mapRequest` 加头；RPC 方法另有 per-call headers |
| 本地服务 | `@opencode/client/service`（Node） | `@opencode/client/effect/service`（需要 `FileSystem`） |

---

## 2. 安装与最小程序

```bash
npm install @opencode/client@2.6.6 effect@4.1.0
```

官方文档示例里写的是 `effect@4.0.1`，但 `@opencode/client@2.6.6` 的 `peerDependencies` 声明的是 **`effect: "4.1.0"`**；以安装包的要求为准（本指南实测用 4.1.0）。

```ts
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { AbsolutePath, Location, OpenCode } from "@opencode/client/effect"

const program = Effect.gen(function* () {
  // ⚠️ 这里用未认证的默认 HttpClient，只适用不要求认证的服务器。
  // 本机后台服务/standalone 服务通常需要 Basic Auth：请使用下一节的 makeAuthedClient
  // （examples/effect-client.mjs 是带认证、可直接运行的完整版本）。
  const client = yield* OpenCode.make({ baseUrl: "http://localhost:4096" })
  const session = yield* client.session.create({
    location: Location.Ref.make({ directory: AbsolutePath.make("/repo") }),
    title: "effect demo",
  })
  yield* client.session.prompt({ sessionID: session.id, text: "你好" })
  return session.id
})

const id = await Effect.runPromise(program.pipe(Effect.provide(FetchHttpClient.layer)))
```

要点：

- `OpenCode.make(...)` 本身返回一个 **Effect**，它从环境里读取 `HttpClient.HttpClient`；不 `provide` 就缺少服务。
- 实际发请求需要具体 `HttpClient` 实现；Node/通用环境用 `FetchHttpClient.layer`。`FetchHttpClient` 从 `effect/http` 导入（Effect 4 的路径，不是 Effect 3 的 `@effect/platform`）。
- `OpenCode.make` 的 `baseUrl` 可选（类型上 `options?: { baseUrl?: URL | string }`），但不传时你需要了解默认行为；建议始终显式传。
- **认证**在 `HttpClient` 上注入（下一节）；不注入就请求需要认证的服务器会得到 `UnauthorizedError`。

---

## 3. 认证与自定义 HttpClient

与 Promise 不同，Effect 入口没有 `headers` 选项，而是在 `HttpClient` 层注入：

```ts
import { Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { OpenCode } from "@opencode/client/effect"
import { Service } from "@opencode/client/service"

const endpoint = await Service.ensure()

const program = Effect.gen(function* () {
  const base = yield* HttpClient.HttpClient
  const httpClient = HttpClient.mapRequest(base, (request) =>
    HttpClientRequest.setHeaders(request, Service.headers(endpoint) ?? {}),
  )

  const client = yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  )
  return yield* client.server.info()
})

const info = await Effect.runPromise(program.pipe(Effect.provide(FetchHttpClient.layer)))
```

- 这里用 Promise 版 `Service.ensure()` 拿 endpoint 只是图方便；纯 Effect 写法见第 7 节。
- `HttpClient.mapRequest` 对每个请求生效；需要按请求加头/改 URL/重试/代理，都在这一层做。
- RPC 方法额外支持 per-call `headers`（通过内部 `CurrentHeaders` + `mapRequestEffect` 注入）；原生方法没有 per-call headers 参数。

把"构造带认证的 Effect client"抽成一个可复用函数，后面几节都会用到：

```ts
import { Effect } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { OpenCode } from "@opencode/client/effect"

// headers 例如：{ authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64") }
const makeAuthedClient = (baseUrl: string, headers: Record<string, string>) =>
  Effect.gen(function* () {
    const base = yield* HttpClient.HttpClient
    const httpClient = HttpClient.mapRequest(base, (request) =>
      HttpClientRequest.setHeaders(request, headers),
    )
    return yield* OpenCode.make({ baseUrl }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
    )
  })
```

---

## 4. Canonical Schema 值：为什么不能直接传字符串

Effect 入口用 `@opencode/schema` 的 Schema 校验输入输出，并从 `@opencode/client/effect` 重导出这些命名空间：

`Agent`、`Command`、`Config`、`Credential`、`Event`、`EventLog`、`FileSystem`、`Form`、`Integration`、`Location`、`Model`、`Permission`、`PermissionSaved`、`Project`、`Worktree`、`Vcs`、`Provider`、`Pty`、`Question`、`Reference`、`WebSearch`、`AbsolutePath`、`RelativePath`、`Session`、`SessionInbox`、`SessionMessage`、`Skill`、`Prompt`、`PromptInput`。

常用构造：

```ts
import { AbsolutePath, Location, Session, SessionMessage, Prompt } from "@opencode/client/effect"

const directory = AbsolutePath.make("/repo")
const location = Location.Ref.make({ directory })

const sessionID = session.id                                  // 客户端的输出已经是 branded 类型
const otherID = Session.ID.make("ses_...")                     // 字面量需要 .make(...)
const messageID = SessionMessage.ID.make("msg_...")
const prompt = Prompt.make({ text: "Hello" })                  // README 示例里的用法
```

- 直接传普通对象（如 `{ location: { directory: "/repo" } }`）在 TS 类型上会报错；运行时也会被 Schema 拒绝（`SchemaError`）。
- 输出值也带 branded 类型，透传给后续方法无需转换。
- 为什么值得？这些类型把"这是绝对路径 / 这是会话 ID / 这是提示"编码进类型系统，减少混用；代价是写代码时要 `.make(...)` 或从已有对象里取。

> ⚠️ `Prompt.make` 来自 `@opencode/schema/prompt`，与 `session.prompt` 输入的 `SessionPromptInput` 不是同一个结构（`prompt` 方法要 `{ sessionID, text, files? ... }`，其中 `files` 是 `PromptInput.FileAttachment`）。README 的 `Prompt.make({ text: "Hello" })` 更像展示 Schema 用法；实际调用请以 `SessionPromptInput` 为准（📦 `dist/effect/api/api.d.ts`）。

---

## 5. 错误通道与实测示例

Effect 方法签名类似：

```ts
client.session.get({ sessionID })
// Effect.Effect<Session.Info, ClientError | HttpClientError | SchemaError | SessionNotFoundError | InvalidRequestError | UnauthorizedError | ...>
```

- 所有可能错误都在类型里；用 `Effect.catchTag` 精确处理声明错误，或用 `Effect.flip` / `Effect.either` 观察错误值。
- `ClientError` 也是 tagged error（`_tag: "ClientError"`）。

✅ 实测（`client` 按上一节 `makeAuthedClient` 注入认证；否则会先得到 `UnauthorizedError`）：

```ts
import { Effect } from "effect"
import { Session } from "@opencode/client/effect"

const authHeaders = {
  authorization: "Basic " + Buffer.from("opencode:" + process.env.OPENCODE_PASSWORD).toString("base64"),
}

const program = Effect.gen(function* () {
  const client = yield* makeAuthedClient("http://127.0.0.1:47821", authHeaders) // 上一节定义的辅助函数

  const handled = yield* client.session.get({
    sessionID: Session.ID.make("ses_does_not_exist"),
  }).pipe(
    Effect.catchTag("SessionNotFoundError", (e) =>
      Effect.succeed({ caught: e._tag, sessionID: e.sessionID, message: e.message }),
    ),
  )
  return handled
})
// 实测输出：
// { caught: "SessionNotFoundError", sessionID: "ses_does_not_exist", message: "Session not found: ses_does_not_exist" }
```

- 不给 `FetchHttpClient.layer` 会在运行时缺少 `HttpClient` 服务而无法执行；给错认证会得到 `UnauthorizedError`。
- 网络失败等进入 `ClientError`（`_tag: "ClientError"`）；Schema 校验失败进入 `SchemaError`（具体错误类型见 `effect/Schema`）。
- 用 `Effect.timeout("10 seconds")` 等做超时；interruption 会自动取消底层请求。

---

## 6. Stream 事件

```ts
import { Deferred, Effect, Fiber, Stream } from "effect"

const session = yield* client.session.create({ location, title: "effect stream" })
const ready = yield* Deferred.make<void>()

// 1) 先启动消费：收到 server.connected 才标记就绪；三种终态都结束等待
const fiber = yield* client.event
  .subscribe({
    types: [
      "session.text.delta",
      "session.execution.succeeded",
      "session.execution.failed",
      "session.execution.interrupted",
    ],
  })
  .pipe(
    Stream.tap((event) =>
      event.type === "server.connected"
        ? Deferred.succeed(ready, undefined).pipe(Effect.asVoid)
        : Effect.void,
    ),
    Stream.filter((event) => event.type !== "server.connected" && event.data.sessionID === session.id),
    Stream.takeUntil(
      (event) =>
        event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted",
    ),
    Stream.tap((event) =>
      Effect.sync(() => {
        if (event.type === "session.text.delta") process.stdout.write(event.data.delta)
        else if (event.type !== "session.execution.succeeded") {
          console.error(`\n[${event.type}]`, JSON.stringify(event.data))
        }
      }),
    ),
    Stream.runDrain,
    Effect.forkChild,
  )

// 2) 等订阅真正连上（server.connected）再触发执行，最后等消费 fiber 结束
yield* Deferred.await(ready)
yield* client.session.prompt({ sessionID: session.id, text: "Reply with exactly: forked stream" })
yield* Fiber.join(fiber)
```

（外层用 `program.pipe(Effect.timeout("60 seconds"), Effect.provide(FetchHttpClient.layer))` 控制总超时。）

✅ 实测：用 `Deferred` 等到 `server.connected` 再 `prompt`，输出 `forked stream`；收到 `session.execution.succeeded` 后 `Fiber.join` 返回。✅ 另一次实测用 `Stream.takeUntil` + `runCollect` 得到事件序列 `["server.connected", "session.text.delta:effect", "session.execution.succeeded"]`。

要点：

- `event.subscribe()` 返回 `Stream`，构造本身不连接；消费（`runForEach` / `runDrain` / `runCollect`...）才连接。`Effect.forkChild` 只是并发启动 fiber，**不代表 SSE 已经连上**——必须用 `Deferred`（或等价同步原语）等到 `server.connected` 再 `prompt`，否则仍有竞态。
- 订阅要同时包含 `succeeded` / `failed` / `interrupted` 三种终态；只订阅 `succeeded` 时，失败或中断会让等待永远不结束（只能靠外层超时）。
- 与 Promise 一样：共享连接、惰性启动、无重放、无自动重连；`server.connected` 总会先到（类型联合里也包含它，所以先 `filter` 或单独 `tap` 处理，别直接访问 `event.data.sessionID`）。
- 没有 `signal`/`onActivity` 选项；用 Effect 的中断/超时（`Effect.timeout`、`Fiber.interrupt`、Scope 管理）取消。⚠️ 若需要 keepalive 看门狗，当前 2.6.6 的 Effect Stream 封装没有直接暴露 `onActivity`，需要自己包一层 `HttpClient` 或改用 Promise 入口的事件订阅。

---

## 7. Effect 本地服务入口

```ts
import { Effect } from "effect"
import { NodeFileSystem } from "@effect/platform-node"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { OpenCode } from "@opencode/client/effect"
import { Service } from "@opencode/client/effect/service"

const program = Effect.gen(function* () {
  const endpoint = yield* Service.ensure()          // 或 Service.discover()
  const httpClient = yield* HttpClient.HttpClient
  const client = yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.mapRequest(httpClient, (request) =>
        HttpClientRequest.setHeaders(request, Service.headers(endpoint) ?? {}),
      ),
    ),
  )
  return yield* client.server.info()
})

const info = await Effect.runPromise(
  program.pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provide(NodeFileSystem.layer),
  ),
)
```

- 需要 `@effect/platform-node@4.1.0`（或等价提供 `FileSystem` 的 layer）。
- 额外导出 `incumbent`（检查绑定到指定 URL 的已认证兼容服务，返回 endpoint + `state: "ready" | "waiting" | "failed"`）、`Info` Schema。
- ✅ 实测：`Service.discover()` + `headers` + `server.info()` 成功输出 `health 2.5.1 800211`。

---

## 8. Effect RPC（官方文档模式）

```ts
import { Effect, Stream } from "effect"
import { Acme } from "opencode-acme-plugin/rpc" // 插件导出的 RPC 契约

const acme = client.rpc(Acme)
const result = yield* acme.search({ query: "hello" }, { location: { directory: "/workspace" } })

yield* acme.events.subscribe("updated").pipe(
  Stream.runForEach((event) =>
    Effect.logInfo("Plugin event", { type: event.type, location: event.location, text: event.data.text }),
  ),
)
```

- Effect RPC 需要定义使用 Effect Schema（`Rpc.define` 来自 `@opencode/plugin/rpc` 或 `@opencode/schema/rpc`）；方法错误会解码进错误通道，返回类型是 `Effect`；事件是 `Stream`。
- 声明错误的细节在第 15 章展开。

---

## 9. 常见坑

- ❌ 忘记 `Effect.provide(FetchHttpClient.layer)` 或提供 `HttpClient` 服务 → 缺服务，程序跑不起来。
- ❌ 传普通字符串当 `directory` / `sessionID` → 类型报错或 `SchemaError`；用 `AbsolutePath.make`、`Session.ID.make` 等。
- ❌ 以为 Effect 入口方法齐全 → 先查 `dist/effect/client.d.ts`；2.6.6 缺 `file.read/file.write` 等。
- ❌ 把 Promise 的 `Location.Ref` 结构（`{ directory }`）直接传给 Effect：类型上要 `Location.Ref.make(...)`。
- ❌ 以为 Stream 自动重连/重放 → 和 Promise 一样是直播语义；需要重连对齐逻辑。
- ❌ 混用 Effect 的 `ClientError` 和 Promise 的 `ClientError` 做 `instanceof` → 它们来自不同入口/不同构造；在 Effect 程序里用 `_tag` / `catchTag` / `Effect.flip`。
- ❌ 在浏览器里导入 `@opencode/client/effect/service` → 需要 `FileSystem`/Node 文件系统能力。

---

## 10. 练习

1. 用 Effect 入口实现与 `examples/quickstart.mjs` 相同的流程（可参考 `examples/effect-client.mjs`），并用 `Effect.timeout("60 seconds")` 包住整个流程。
2. 用 `catchTag` 处理 `UnauthorizedError`：去掉认证头故意触发，打印它的 `_tag` 与 `message`。
3. 写一个 `Stream.runForEach` 打印本会话的 `session.text.delta`，并确保在 `prompt` 之前开始消费；结束后用 `Effect.ensuring` 中断订阅。
4. 查 `dist/effect/client.d.ts`，列出你打算用的方法里有哪些在 Effect 入口不存在（例如 `file.read`），并决定是改用 Promise 入口还是换方案。

下一章：[14 Solid 客户端](14-solid-client.md) —— 官方式响应式 store 工具箱。
