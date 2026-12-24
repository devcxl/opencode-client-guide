# 03 客户端与请求：`OpenCode.make`、请求选项与错误体系

## 本章你会学会

- `OpenCode.make` 的每个选项具体怎么生效：URL 拼接、fetch 替换、请求头合并
- 请求选项 `{ signal, headers, onActivity }` 的用途和边界
- 一个客户端方法调用最终变成什么 HTTP 请求
- 返回值有哪几种形态（JSON / 二进制 / 空响应 / SSE）
- 错误的两大体系：`ClientError` 与带 `_tag` 的业务错误，以及如何正确捕获
- 几个只有读源码才会知道的坑（例如中止请求为什么是 `Transport` 错误）

---

## 1. `OpenCode.make(options)` 解剖

签名（📦 `dist/promise/generated/client.d.ts`）：

```ts
interface ClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: RequestInit["headers"]
}
interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: RequestInit["headers"]
  /** 流式响应每收到一块数据就回调一次，包括不产生事件的 keepalive 注释 */
  readonly onActivity?: () => void
}

const client = OpenCode.make(options) // 返回按资源分组的客户端对象
```

### 1.1 `baseUrl` 怎么拼 URL

📦 生成客户端的拼法：

```js
const baseUrl = new URL(options.baseUrl)
if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/"
const url = new URL(descriptor.path.slice(1), baseUrl)
```

含义：

- `baseUrl` 可以带路径前缀：`http://host:port/prefix` 会被当作目录，最终请求 `/prefix/api/session`。
- 所有接口路径都以 `/api/...` 开头；不要自己把 `/api` 拼进 `baseUrl`。
- 查询参数由输入对象里的 `location` 等字段按 `appendQuery` 规则生成：嵌套对象变 `location[directory]=...`，数组重复 key，`null` 变字符串 `"null"`，`undefined` 忽略。

> ✅ 实测：`client.location.get({ location: { directory } })` 在服务端日志中对应 `GET /api/location?location[directory]=...` 这类请求。

### 1.2 `fetch`：替换传输层

不传时用 `globalThis.fetch`。你可以注入自己的 `fetch` 来做：

- 统一代理（公司代理、Unix socket、mTLS）；
- 单元测试 mock（不启服务器也能测业务代码）；
- 追踪请求耗时 / 记录日志（**注意过滤 authorization 头和请求体里的敏感内容**）；
- 兼容非标准运行时。

```ts
const client = OpenCode.make({
  baseUrl: "http://127.0.0.1:47821",
  fetch: (input, init) => {
    const started = Date.now()
    return fetch(input, init).finally(() => {
      // 生产环境请只记录路径与耗时，不要打印完整 init（可能含密码 / prompt）
      console.error("request", Date.now() - started, "ms")
    })
  },
})
```

> ⚠️ `fetch` 抛出的任何异常都会被包成 `ClientError("Transport", { cause })`。所以自定义 fetch 里的超时、DNS 失败、TLS 错误都会以 Transport 形式暴露。

### 1.3 `headers` 合并顺序

📦 `prepare()` 的逻辑（从低到高覆盖）：

1. `OpenCode.make({ headers })` 的默认请求头；
2. 端点描述里自带的头（例如某些端点要求 `x-opencode-ticket` 之类的参数，但它们通常来自输入对象）；
3. 每次调用的 `requestOptions.headers`（用 `new Headers(...)` 逐项 `set`，同名覆盖）。

- 有 body 且没设 `content-type` 时，自动设 `application/json`（二进制 body 则 `application/octet-stream`）。
- **事件订阅是例外**：`client.event.subscribe(...)` 不接受 headers，只使用 `make` 时的默认头（和订阅自己的 `signal`、`types`、`onActivity`）。

### 1.4 请求选项 `RequestOptions`

每个方法最后一个可选参数都是 `RequestOptions`：

```ts
await client.session.list(undefined, {
  signal: AbortSignal.timeout(10_000), // 取消 / 超时
  headers: { "x-trace-id": "abc-123" }, // 单次请求附加/覆盖头
})
```

> ⚠️ **坑：被取消/超时的请求不会抛原生 `AbortError`，而是 `ClientError("Transport")`**，底层异常在 `cause` 里：
> - 主动 `abortController.abort()`：`cause` 是 `DOMException("AbortError")`，`message` 形如 `Transport: This operation was aborted`（✅ 实测）；
> - `AbortSignal.timeout(10)` 到点：`cause` 是 `DOMException("TimeoutError")`，`message` 形如 `Transport: The operation was aborted due to timeout`（✅ 实测）。
>
> 所以不要只判断 `error.name` 或 `cause.name === "AbortError"`。**保留你传给请求的 `signal` 引用**，在 `catch` 里检查：`error instanceof ClientError && error.reason === "Transport" && signal.aborted`，再用 `signal.reason?.name` / `error.cause?.name` 区分主动取消（`AbortError`）与超时（`TimeoutError`），其余情况才当网络错误处理。
>
> 事件订阅的取消不同：`event.subscribe({ signal })` 被 abort 时迭代器**正常结束**（`done: true`），不抛错（✅ 实测）。

`onActivity` 只对 SSE 等流式响应有意义：每读到一块原始数据（包括服务端 keepalive 注释）就调用一次；普通 JSON 请求不会回调。第 7 章会用它做"断流看门狗"。

---

## 2. 一个方法调用长什么样

以 `session.create` 为例（📦 生成实现）：

```js
// 你写的：
await client.session.create({ location: { directory: "/repo" }, title: "demo" })

// 实际 HTTP（📦 生成的描述符：location 放在 JSON body 里；不同端点有的放 query，有的放 body/path）：
POST /api/session
Content-Type: application/json
Authorization: Basic ...

{ "location": { "directory": "/repo" }, "title": "demo" }
```

生成的每个方法内部都是一份描述符：`method`、`path`、`query`、`body`、`successStatus`、`declaredStatuses`、`empty`/`binary`。客户端不负责做业务校验（除了类型层面的提示），**参数是否合法由服务器**决定，非法时返回 `InvalidRequestError` 之类的声明错误。

### 快捷别名与实验命名空间

📦 `make` 在返回前会把一部分实验性方法**别名**到旧位置（标记 `@deprecated`），方便迁移。例如（2.6.7）：

| 旧 / 便捷位置（已弃用或将来移走） | 新位置（当前推荐） |
| --- | --- |
| `session.wait` / `session.stats` / `session.import` / `session.export` / `session.skill` / `session.log` | `experimental.session.*` |
| `generate.text` / `generate.image` / `generate.decisions` | `experimental.generate.*` |
| `voice.models` / `voice.session` | `experimental.voice.*` |
| `mcp.add` / `remove` / `connect` / `disconnect` / `client.token` | `experimental.mcp.*` |
| `file.write` / `file.watch` / `file.unwatch` | `experimental.file.*` |
| `usage.limits`、`config.update` | `experimental.usage.limits`、`experimental.config.update` |

新代码建议直接写 `experimental.*` 的完整路径；老的顶层别名可能在下一个小版本消失（类型注释里已写 `Removed in the next minor`）。

---

## 3. 返回值有哪几种形态

| 形态 | 判断方式 | 例子 | 你拿到什么 |
| --- | --- | --- | --- |
| JSON 对象 | 大多数方法 | `session.create`、`model.list` | 已 `JSON.parse` 的对象 |
| 二进制 | 返回类型 `Uint8Array` 或 `Blob` 等 | `file.read`、`experimental.media.get` | `Uint8Array`（不是字符串！） |
| 空响应 | 成功状态如 204 / 空 body | `session.update`、`permission.reply`、`location.reload` | `undefined` |
| SSE 流 | 返回类型 `AsyncIterable<...>` | `event.subscribe`、`experimental.session.log` | 异步迭代器，逐条 yield 解析后的 JSON 事件 |
| RPC 子客户端 | `client.rpc(definition)` | 见第 15 章 | 带方法和事件的对象 |

SSE 解析细节（📦 源码）：

- 响应必须 `content-type: text/event-stream`，否则抛 `ClientError("UnsupportedContentType")`；
- 只处理 `data:` 行；多行 `data:` 用换行拼接后再 `JSON.parse`；
- 单个缓冲区上限 16MiB（`maxSseEventBytes = 16 * 1024 * 1024`），超限抛 `ClientError("SseEventTooLarge")`；
- JSON 解析失败抛 `ClientError("MalformedResponse")`；
- 读完 / 取消时都会 `reader.cancel()` 释放连接。

---

## 4. 错误体系：先分两大类

### 4.1 客户端层：`ClientError`

当请求没走到"服务器明确返回业务错误"这一步时，客户端抛 `ClientError`（从 `@opencode/client` 导出）：

```ts
import { ClientError } from "@opencode/client"

try {
  await client.session.get({ sessionID })
} catch (error) {
  if (error instanceof ClientError) {
    console.error(error.reason, error.cause, error.message)
  }
}
```

| `reason` | 何时出现 | 典型排查 |
| --- | --- | --- |
| `"Transport"` | `fetch` 抛错（网络失败、DNS、TLS、**AbortError / TimeoutError**、流读取中断） | 服务是否可达、signal 是否被取消/超时（看 `signal.aborted` 与 `signal.reason`）、代理/证书 |
| `"UnexpectedStatus"` | HTTP 状态码不等于该端点的成功码，且不在该端点声明的错误状态里 | 看 `error.cause.status`（如 `{ status: 500 }`）；常见于代理返回 502/504、路由不匹配、服务端未捕获异常 |
| `"UnsupportedContentType"` | 期望 JSON 却收到别的类型（如 HTML 登录页、纯文本） | `error.detail` 是实际 content-type；检查 baseUrl / 反向代理是否改写了响应 |
| `"MalformedResponse"` | JSON 解析失败、JSON 响应为空、SSE 事件不是合法 JSON | 看 `error.cause`；检查代理/网关是否截断或注入了内容 |
| `"SseEventTooLarge"` | 单条 SSE 数据超过 16MiB | 服务端异常事件过大；不要靠调大客户端限制解决 |

> ⚠️ `UnexpectedStatus` 的 `cause` 是普通对象 `{ status }`，不是 `Error`；`Transport` 的 `cause` 通常是底层异常（如 `TypeError`、`DOMException`）。

### 4.2 服务器声明错误：带 `_tag` 的 `Error`

OpenCode 的 HTTP 契约声明了很多业务错误。它们返回 JSON `{ _tag, message, ...额外字段 }`，客户端会构造一个 `Error` 实例，把响应 body 的字段**全部挂上去**，并把 `name` 设为 `_tag`：

```ts
import { isSessionNotFoundError } from "@opencode/client"

try {
  await client.session.get({ sessionID: "ses_does_not_exist" })
} catch (error) {
  // 严格模式下 catch 参数是 unknown：先收窄再访问字段
  if (isSessionNotFoundError(error)) {
    console.log(error.name)      // "SessionNotFoundError"（✅ 实测）
    console.log(error._tag)      // "SessionNotFoundError"
    console.log(error.message)   // "Session not found: ses_does_not_exist"
    console.log(error.sessionID) // 额外字段：出错涉及的 sessionID
  }
}
```

✅ 实测一个 `SessionNotFoundError` 的形态：`Error` 实例，自有属性 `["_tag", "sessionID", "name"]`，`isSessionNotFoundError(error)` 返回 `true`，但**不是** `ClientError`。

常用类型守卫（都从 `@opencode/client` 导出）：

```ts
import { isSessionNotFoundError, isUnauthorizedError, isLocationNotFoundError, isInvalidRequestError } from "@opencode/client"

if (isSessionNotFoundError(error)) { /* error.sessionID */ }
if (isLocationNotFoundError(error)) { /* error.location */ }
if (isInvalidRequestError(error)) { /* error.kind 可选，如 "Payload" / "empty_session" */ }
```

所有内置守卫（2.6.7，共 46 个）：

`isInvalidRequestError`、`isUnauthorizedError`、`isLocationNotFoundError`、`isServiceUnavailableError`、`isAgentNotFoundError`、`isPluginNotFoundError`、`isInvalidCursorError`、`isSessionNotFoundError`、`isMessageNotFoundError`、`isConflictError`、`isSkillLoadError`、`isCommandNotFoundError`、`isCommandExecutionError`、`isSessionBusyError`、`isUnknownError`、`isFormNotFoundError`、`isFormInvalidAnswerError`、`isFormAlreadySettledError`、`isSkillNotFoundError`、`isInstructionEntryValueTooLargeError`、`isProviderNotFoundError`、`isModelNotFoundError`、`isUnsupportedModelError`、`isProviderRequestError`、`isVideoNotFoundError`、`isIntegrationNotFoundError`、`isIntegrationAttemptNotFoundError`、`isIntegrationMethodNotFoundError`、`isMcpServerNotFoundError`、`isForbiddenError`、`isProjectNotFoundError`、`isPermissionSavedNotFoundError`、`isPermissionNotFoundError`、`isFileNotFoundError`、`isRpcError`、`isRpcInternalError`、`isPtyNotFoundError`、`isPtyFeatureUnsupportedError`、`isBlobNotFoundError`、`isAutomationNotFoundError`、`isArtifactNotFoundError`、`isMachineNotFoundError`、`isPushDeviceNotFoundError`、`isShellNotFoundError`、`isWorktreeError`、`isVcsInitNotSupportedError`。

### 4.3 统一的错误处理模板

```ts
import { ClientError, isSessionNotFoundError, isLocationNotFoundError, isUnauthorizedError } from "@opencode/client"

function describeError(error: unknown): string {
  if (error instanceof ClientError) {
    switch (error.reason) {
      case "Transport": return `连不上服务器或被取消：${error.message}`
      case "UnexpectedStatus": return `服务器返回了未声明的状态码：${JSON.stringify(error.cause)}`
      case "UnsupportedContentType": return `响应格式不对（content-type=${error.detail}），检查 baseUrl/代理`
      case "MalformedResponse": return "响应不是合法 JSON / SSE"
      case "SseEventTooLarge": return "SSE 事件过大"
    }
  }
  if (isUnauthorizedError(error)) return "认证失败：检查 Service.headers / token"
  if (isLocationNotFoundError(error)) return `目录不存在或不可见：${error.location}`
  if (isSessionNotFoundError(error)) return `会话不存在：${error.sessionID}`
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}
```

### 4.4 常见错误速查

| 错误 | 常见触发 | 处理建议 |
| --- | --- | --- |
| `UnauthorizedError` | 无/错认证头 | 本机用 `Service.headers`；远端检查 token / 代理是否剥掉 Authorization |
| `InvalidRequestError` | 字段缺失/类型错/非法状态转换 | 看 `message`、`kind`；对照 `generated/types.d.ts` 的 Input 类型 |
| `LocationNotFoundError` | 目录不存在 | 确认目录在**服务器机器**存在；检查路径是否被 URL 编码破坏 |
| `SessionNotFoundError` | 会话 ID 错 / 已删除 | 列表刷新；确认连的是同一个服务器/项目 |
| `SessionBusyError` | 会话正忙且调用了要求空闲的操作 | 等 `execution.*` 结束或先 `interrupt` / 调整 `delivery` |
| `InvalidCursorError` | 分页 cursor 来自别的筛选条件或已损坏 | cursor 是不透明字符串，必须原样传回并保持查询参数一致 |
| `ConflictError` | 重复 ID、重复 Fork 等冲突 | 换 ID 或先读取现状 |
| `ForbiddenError` | 权限策略不允许（如某些 ticket 接口缺头） | 检查输入里的特殊头（例如 PTY token 的 `x-opencode-ticket: "1"`） |
| `ServiceUnavailableError` | 服务启动中/正在关闭/依赖不可用 | 重试或检查服务状态 |

---

## 5. 调试请求的四个手段

1. **先看类型**：`node_modules/@opencode/client/dist/promise/generated/types.d.ts` 里每个 Input/Output 都有精确定义；用 `grep "^export type SessionPromptInput"` 很快定位。
2. **自定义 fetch 打点**：记录 method、path、status、耗时；**不要记录 headers / body**。
3. **直接用 curl 验证服务器**：排除客户端问题，例如 `curl -i -u opencode:<password> http://127.0.0.1:47821/api/info`。
4. **捕获完整错误对象**：`console.error({ name, _tag, reason, message, cause, ...error })`，很多答案就在额外字段里。

---

## 6. 练习

1. 写一个 `OpenCode.make` 调用，使所有请求都带上 `x-request-source: my-app`，同时某一个 `session.list` 请求带上 `x-debug: 1` 覆盖/追加。
2. 用自定义 `fetch` 包一层，统计 `session.prompt` 的 HTTP 耗时，并验证它只花了几十毫秒（不代表模型答完了）。
3. 触发并识别三种错误：连不上端口（`Transport`）、不存在的目录（`LocationNotFoundError`）、不存在的会话（`SessionNotFoundError`）。分别打印它们的类型特征。
4. 为什么 `AbortSignal.timeout(10)` 触发的超时不应该只按 `error.name === "AbortError"` 判断？你会怎么改？

参考思路：

1. `headers` 放 `make`；单次覆盖放第二个参数 `{ headers: { "x-debug": "1" } }`。
2. 见 1.2 节；`prompt` 的 HTTP 返回只代表入队。
3. 见 4.4 节表格与 4.3 模板。
4. 因为超时和取消都会被包成 `ClientError`（`reason: "Transport"`），且 `AbortSignal.timeout` 的原因通常是 `TimeoutError` 而不是 `AbortError`；调用前记录 `signal.aborted` 也不能判断**请求期间**是否超时。应保留 `signal` 引用，在 catch 中看 `signal.aborted` 与 `signal.reason?.name` / `error.cause?.name` 来区分主动取消、超时与网络错误。

下一章：[04 Location 与作用域](04-locations.md) —— 解决"为什么到处都要传目录、字段名还各不相同"。
