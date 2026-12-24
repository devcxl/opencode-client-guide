# 08 消息与转录：读懂 `message.list` 的返回

## 本章你会学会

- 转录（transcript）里有哪些消息类型、每种代表什么
- `assistant` 消息的 `content` 数组：`text` / `reasoning` / `tool` 三种块与工具状态机
- `message.list` 的分页、排序、类型筛选；`session.message.get` 的用途
- 如何把"事件增量"和"落库消息"合并成一份不丢不重的 UI 状态
- token / 花费 / 上下文用量从哪里读
- 附件与 `media:` 引用（`withMediaRefs`、`mediaHashFromUri`、`experimental.media.get`）
- 实战渲染示例与常见坑

---

## 1. 消息列表 API

```ts
const page = await client.message.list({
  sessionID: "ses_...",
  limit: 20,          // 可选；不传用服务端默认
  order: "desc",      // "desc"（默认，最新在前）或 "asc"（最旧在前）
  type: "assistant",  // 可选：只看某类消息
  cursor: undefined,  // 可选：上一页 cursor.next 原样传回
})
// page: { data: SessionMessageInfo[], cursor: { previous?: string | null, next?: string | null } }

const one = await client.session.message.get({ sessionID, messageID: "msg_..." })
```

✅ 实测：

- 不传 `order` 时默认返回**最新在前**（`idle`、`assistant`、`user`...）；传 `order: "asc"` 得到时间正序，适合聊天 UI。
- 返回的 `cursor.previous` / `cursor.next` 都是不透明 base64 字符串，原样传回即可翻页；换筛选条件时不要复用旧 cursor（否则可能 `InvalidCursorError`）。
- 会话刚完成一轮时典型顺序（asc）：`user` →（可能多条 `assistant`，工具调用会拆成多条）→ `idle`。

---

## 2. 转录消息类型全表

`SessionMessageInfo` 是这些类型的联合（📦 2.6.7）：

| `type` | 说明 | 关键字段 |
| --- | --- | --- |
| `"user"` | 用户输入（由 `session.prompt`/部分 command 落库） | `text`、`files?`、`agents?`、`skills?`、`time.created` |
| `"assistant"` | 模型回复（一个 step 一条） | `agent`、`model`、`credentialID?`、`content[]`、`finish?`、`cost?`、`tokens?`、`error?`、`time`、`snapshot?` |
| `"idle"` | 一次执行结束的落库记录（✅ 实测每轮末尾都有） | `outcome: "succeeded" \| "failed" \| "interrupted"`、`error?` |
| `"shell"` | 会话内 Shell 记录（`session.shell` 或 Agent shell 工具） | `shellID`、`command`、`status: running/exited/timeout/killed`、`exit?`、`output?` |
| `"compaction"` | 上下文压缩记录：`status: running/completed/failed` | `reason: auto/manual`、`summary`、`model?`、`cost?`、`tokens?`、`error?` |
| `"synthetic"` | 合成输入（`session.synthetic` 注入） | `text`、`description?` |
| `"system"` | 系统消息 | `text`、`description?` |
| `"skill"` | 技能激活记录 | `skill`、`name`、`text` |
| `"agent-switched"` | 切换 Agent 的记录 | `agent`、`previous?` |
| `"model-switched"` | 切换模型的记录 | `model`、`previous?` |
| `"location-switched"` | 会话迁移位置的记录 | `location`、`previous?`、`projectID?`、`subpath?` |

> 渲染建议：聊天面板可以只突出 `user` / `assistant`，把 `idle` / `agent-switched` / `model-switched` 作为分隔线或状态标签；`shell` / `compaction` 作为可折叠卡片。

---

## 3. `assistant` 消息的 `content` 数组

一个 assistant 消息的 `content` 是内容块数组，每块有 `type`：

```ts
type AssistantContent = AssistantText | AssistantReasoning | AssistantTool
```

### 3.1 文本块 `text`

```json
{ "type": "text", "text": "hello" }
```

- 一个 step 可能有多个文本块（少量模型/情况）。
- 最终展示文本 = 所有 `text` 块按顺序拼接：
  ```ts
  const text = assistant.content.filter(p => p.type === "text").map(p => p.text).join("")
  ```
- 实时场景里，`session.text.started/delta/ended` 对应某个 step 的某个文本块（按 `ordinal`），最终与落库的 `content` 对应。

### 3.2 推理块 `reasoning`

```json
{ "type": "reasoning", "text": "The user wants ...", "time": { "created": 1797551692550, "completed": 1797551692600 } }
```

- 仅当模型/提供商返回推理内容时出现。
- `time.completed` 可能还没写入（流式进行中）；最终以落库或 `reasoning.ended` 为准。

### 3.3 工具块 `tool`

✅ 实测一个已完成工具块：

```json
{
  "type": "tool",
  "id": "call_5435fb591c0941549adb81d6",
  "name": "read",
  "executed": false,
  "state": {
    "status": "completed",
    "input": { "path": "/repo/.env" },
    "content": [{ "type": "text", "text": "Read file /repo/.env, lines 1-1\n1: DEMO_VALUE=hello" }],
    "metadata": { "truncated": false }
  },
  "time": { "created": 1797551978827, "ran": 1797551979081, "completed": 1797551979163 }
}
```

工具状态机（`state.status`）：

| 状态 | 字段 | 含义 |
| --- | --- | --- |
| `"streaming"` | `input: string` | 模型还在流式生成参数 JSON；字符串尚未解析 |
| `"running"` | `input: object`、`metadata: object`、`data?` | 工具开始执行；`metadata` 可被 `session.tool.progress` 更新 |
| `"completed"` | `input`、`content: ToolContent[]`、`metadata?` | 执行成功；`content` 至少有 text 或 file 项 |
| `"error"` | `input`、`error: SessionStructuredError`、`content?`、`metadata?` | 执行失败 |

- `ToolContent`：`{ type: "text", text }` 或 `{ type: "file", ... }`（文件内容可能是 data URI / `media:` 引用，**可能非常大**，渲染时注意懒加载与 base64 内存）。
- 一个 assistant 消息里可能有多个工具块；同一个 `id` 可能对应事件流里的多步（input → called → success/failed）。
- ⚠️ **不要用 `executed` 判断工具是否执行成功**：✅ 实测中 `read` 工具已经成功读取文件、`state.status === "completed"`，但该工具块的 `executed` 仍是 `false`。`executed` 的具体语义类型没有说明；展示结果请用 `state.status`、`state.content` 和 `state.error`，或事件 `session.tool.success/failed`。

---

## 4. 把事件增量和最终消息合并

### 4.1 为什么需要合并

- 流式体验需要事件（delta 到达快）。
- 但事件可能漏（断线、晚订阅）且 delta 不会出现在消息转录里（无 `durable`）。
- 所以 UI 状态最好维护"以消息 `id` 为键的 map"，事件只做乐观/增量更新，`message.list` 负责最终校准。

### 4.2 一次完整执行在消息表里的样子

✅ 实测"读 `.env` 后回答"的会话（`order: "asc"`）：

```
user       "Use the read tool to read the file .env ..."          （msg_28672705...）
assistant  [reasoning, tool(read)]     finish = "tool-calls"       （msg_2867270c...）
assistant  [text: "The value of DEMO_VALUE is hello."] finish = "stop" （msg_286727b0...）
idle       outcome = "succeeded"                                 （msg_28672820...）
```

- 第一条 assistant 没有最终文本但有工具块（模型决定调用 `read`）；
- 第二条 assistant 是拿到工具结果后的最终回答；
- `idle` 是一条独立消息，不是 assistant 的一部分。

### 4.3 建议的合并算法（示意）

```ts
type UiState = {
  order: string[]                       // 消息 id 顺序
  byId: Map<string, SessionMessageInfo>
}

function applySnapshot(state: UiState, messages: SessionMessageInfo[]) {
  // 服务端是权威：直接替换
  state.order = messages.map((m) => m.id)
  state.byId = new Map(messages.map((m) => [m.id, m]))
}

function applyAssistantDelta(state: UiState, event: SessionTextDelta) {
  // ⚠️ event 是整个事件信封：assistantMessageID / ordinal / delta 都在 event.data 里
  const existing = state.byId.get(event.data.assistantMessageID)
  if (existing?.type === "assistant") {
    // 更新本地临时内容后替换 byId（Solid 用 store 的 produce，React 用不可变更新）：
    // 把 event.data.delta 追加到第 event.data.ordinal 个文本块
  } else {
    // 如果事件比消息先到：先建一个占位项，等 message.list 校准
  }
}
```

实现顺序建议：

1. 进入页面：`message.list` 拉快照 → 建状态；
2. 订阅事件；收到 `server.connected` 后重新拉一次快照（防备加载期间漏事件）；
3. 增量/事件只更新对应 `assistantMessageID` / 工具 `id` / `sessionID` 的本地视图；
4. 收到 `session.execution.succeeded/failed/interrupted` 后，再 `message.list` 拉最新一页做最终校准（或用 `session.get` 更新 outcome）。

> ⚠️ 落库消息的 `id` 与事件里的 `assistantMessageID` 是同一个 ID 体系（`msg_...`）；用户消息在 `session.prompt` 返回值/入队事件里拿到 `id`，落库后 `user` 消息也用同一个 `id`（实测：`session.prompt` 返回的 `inbox.id` 就是最后 user 消息的 id）。利用这一点可以对上号。

---

## 5. 花费、Token 与上下文用量

- 会话级：`session.cost`、`session.tokens`，更新时发 `session.usage.updated` 事件。
- step 级：`session.step.ended` 的 `cost`、`tokens`；落库在 assistant 消息的 `cost?`、`tokens?`。
- `TokenUsageInfo`：`{ input, output, reasoning, cache: { read, write } }`；`MoneyUSD` 是美元数值。
- **上下文窗口占用**：不是简单累加所有消息的 tokens（存在缓存、压缩、回滚）。Solid 入口提供了官方前端用的计算函数：

  ```ts
  import { lastAssistantWithUsage } from "@opencode/client/solid"

  // 在包含最后一条完成压缩之后、revert 边界之前的 assistant 中，取最新一条带 tokens 的
  const step = lastAssistantWithUsage(messages, revertBoundary)
  // 用 step.tokens + 模型 limit.context 计算占用率
  ```

  普通客户端也可以按同样思路自己算：取"最后一次完成 compaction 之后、最后一个 revert 边界之前"的最新 assistant 的 `tokens`。
- 会话统计（跨会话）：`client.experimental.session.stats({ from, to, project, timezone, tools })` 或旧别名 `session.stats`，返回 `{ sessions, prompts, steps, tokens, cost, activity, models, ... }`。

---

## 6. 附件与媒体引用

### 6.1 普通附件

调用 `session.prompt({ files: [{ uri: "data:text/plain;base64,...", name }] })` 后：

- 入队条目 `payload.files` 和落库 `user.files` 都是 `{ data: base64, mime, source: { type: "inline" }, name?, description?, mention? }`（✅ 实测）。
- 工具结果里的文件内容 `{ type: "file", ... }` 结构以实际返回为准，可能是 data URI。

### 6.2 `withMediaRefs` 与 `mediaHashFromUri`（实验性媒体优化）

📦 2.6.7 导出了两个辅助函数：

```ts
import { withMediaRefs, mediaHashFromUri } from "@opencode/client"

// 包一层：只在 message.list / session.message.get / session.inbox.list 上附加能力头
const mediaClient = withMediaRefs(client)

const page = await mediaClient.message.list({ sessionID })

// 媒体引用出现在工具结果的 file 内容块里（ToolFileContent：{ type: "file", uri, mime, name? }）
for (const message of page.data) {
  if (message.type !== "assistant") continue
  for (const part of message.content) {
    if (part.type !== "tool" || part.state.status !== "completed") continue
    for (const item of part.state.content) {
      if (item.type !== "file") continue
      const hash = mediaHashFromUri(item.uri) // "media:<64位hex>" -> hash；否则 undefined
      if (!hash) {
        // 不是存储媒体引用（例如仍是 data: URI）→ 按内联内容处理
        continue
      }
      const bytes = await mediaClient.experimental.media.get({ hash }) // Uint8Array
      console.log(bytes.byteLength)
    }
  }
}
```

- 作用：让存储的媒体以 `media:<sha256>` 引用返回，而不是每次把 base64 塞进 JSON；字节用 `experimental.media.get({ hash })` 按需读。
- `withMediaRefs` 只包装了 `message.list`、`session.message.get`、`session.inbox.list` 三个读方法；它们的第二个参数变成 `MediaRequestOptions`（`RequestOptions & { mediaRefs?: false }`）。**第二个参数**传 `{ mediaRefs: false }` 时不附加能力头，读取内联字节（例如导出场景）：
  ```ts
  const inline = await mediaClient.message.list({ sessionID }, { mediaRefs: false })
  ```
- 是否真的返回 `media:` 引用取决于服务端开关 `experimental.media_blob`；没开时函数不会改变返回结构。⚠️ 本指南未在开启该开关的服务器上实测，使用前先确认服务端版本/配置（上面这段类型用法已通过 TypeScript 编译检查）。

### 6.3 会话导出 / 导入

`experimental.session.export({ sessionID, sanitize? })` 返回 `SessionTransferData`，`experimental.session.import({ info })` 用导出的 info 导入会话（旧别名 `session.export/import` 已弃用）。导出/导入包含完整消息时可能很大，注意媒体与敏感信息（`sanitize` 选项按版本语义使用）。

---

## 7. 实战：把转录渲染成可读文本

```ts
function renderMessage(message: SessionMessageInfo): string {
  switch (message.type) {
    case "user":
      return `你：${message.text}`
    case "assistant": {
      const parts: string[] = []
      for (const part of message.content) {
        if (part.type === "text") parts.push(part.text)
        else if (part.type === "reasoning") parts.push(`（思考：${part.text.slice(0, 80)}…）`)
        else if (part.type === "tool") {
          const status = part.state.status
          parts.push(`（工具 ${part.name} · ${status}）`)
        }
      }
      return parts.join("")
    }
    case "idle":
      return message.outcome === "succeeded" ? "— 本轮结束 —" : `— 本轮${message.outcome} —`
    case "shell":
      return `（Shell ${message.status}：${message.command}）`
    case "compaction":
      return `（上下文压缩 ${message.status}）`
    case "agent-switched": return `（切换 Agent → ${message.agent}）`
    case "model-switched": return `（切换模型 → ${message.model.providerID}/${message.model.id}）`
    default: return `（${message.type}）`
  }
}
```

工具卡片最小信息：`name`、`state.status`、`state.input`、完成后的 `state.content` 文本、失败时的 `state.error.message`。

---

## 8. 常见误区

- ❌ 只按默认顺序（desc）展示还以为是时间正序。✅ 传 `order: "asc"`。
- ❌ 把所有 `assistant` 消息拼起来时把 reasoning 也算进回答。✅ 回答只取 `type === "text"`。
- ❌ 用 `message.list` 拉取整个历史（无 `limit` 循环）。✅ 分页并用 `cursor.next`；大工具输出（图片 base64）考虑 `omitToolFileData`（Solid store 支持）或 `withMediaRefs`。
- ❌ 用 `assistant.finish === "stop"` 判断整个执行结束。✅ 一个执行可能有多个 step，某个中间 step 的 finish 是 `tool-calls`；看 `idle` 消息 / execution 事件。
- ❌ 以为 `idle` 是模型消息。✅ 它是独立的消息类型，带 `outcome` 和可选 `error`。
- ❌ 把 `files` 的 `data:` URI 原样丢进 `<img src>` 并缓存到全局 store（内存爆炸）。✅ 按需加载/释放；开启媒体引用能力。

---

## 9. 练习

1. 拉取一个带工具调用的会话转录，打印每条消息的 `type` 和 assistant 的块类型列表；确认工具步与最终文本步是两条 assistant 消息。
2. 实现 `extractFinalAnswer(messages): string`：忽略 `idle`、`reasoning`、`tool`，只取最后一条 assistant 的 `text` 块；再用 `idle.error` 处理失败情况。
3. 用 `message.list({ limit: 2, order: "desc" })` 翻完一个有多条消息的会话，打印每页 id，验证 cursor 翻页不重不漏。
4. 在 `session.prompt` 返回的 `inbox.id` 与落库 `user.id` 之间做匹配，验证它们是否一致（预期一致）。

下一章：[09 权限与表单](09-human-in-the-loop.md) —— 让 AI 停下来等你点头、填表。
