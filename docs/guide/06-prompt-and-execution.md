# 06 发送消息与执行：Prompt、Inbox、Execution、Step

> 这是全书最核心的一章。看懂它，你就懂了 OpenCode v2 客户端 80% 的行为。

## 本章你会学会

- `session.prompt()` 到底做了什么、返回什么、为什么不返回 AI 回答
- `delivery: "steer"`（默认）和 `"queue"` 的真实区别（附实测事件轨迹）
- 一次 `execution` 里发生了什么：`step`、assistant 消息、`idle` 消息、`outcome` 的关系
- 三种"等执行结束"的方式，以及为什么不能只等 `session.idle`
- 如何流式消费 `text / reasoning / tool` 事件
- 如何查/改/取消收件箱、如何中断执行
- `session.generate` 与 `session.prompt` 的区别（实测本次生成的问答没有出现在会话转录里）
- 多轮、并发、审批场景下的最佳实践

---

## 1. 核心结论：`prompt` 是"投递"，不是"提问"

```ts
const item = await client.session.prompt({
  sessionID: session.id,
  text: "解释一下这个项目",
})

// ✅ 实测返回值（SessionInboxUser）：
// {
//   id: "msg_2866d184e001rgsg9HYcRL8gj1",
//   sessionID: "ses_...",
//   time: { created: 1797551626320 },
//   type: "user",
//   payload: { text: "解释一下这个项目" },
//   delivery: "steer"
// }
```

它只说明：**服务器已经把这条输入放进会话收件箱**。之后：

- 如果会话空闲 → 执行引擎马上启动一次 `execution` 消费它；
- 如果会话正在跑 → 按 `delivery` 策略等合适的时机（step 边界或执行末尾）投递；
- 回答通过事件流实时发出（`session.text.delta` 等），结束后写入消息表，并留下 `idle` 消息。

```mermaid
flowchart LR
    subgraph 客户端
        P["session.prompt()"]
        E["event.subscribe()"]
        R["message.list()"]
    end
    subgraph 服务器["服务器 · 某个 Session"]
        IB["Inbox 收件箱"]
        EX["Execution 执行"]
        ST1["Step 1<br/>模型调用 #1"]
        ST2["Step 2<br/>模型调用 #2"]
        MSG["消息表 Transcript<br/>user / assistant / ... / idle"]
    end
    P -->|入队 SessionInboxUser| IB
    EX -->|到点取走| IB
    EX --> ST1 --> ST2 --> MSG
    EX -. 事件 .-> E
    MSG -->|读取| R
```

**一句话记忆：`prompt` 往收件箱放东西；`execution` 消费收件箱跑模型；`step` 是一次模型调用；`message` 是落库结果；`event` 是过程直播。**

---

## 2. `SessionPromptInput` 逐字段说明

```ts
interface SessionPromptInput {
  sessionID: string
  text: string                       // 必填
  id?: string | null                 // 可选：自定义消息 ID（会作为入队条目 id）
  files?: PromptFileAttachment[]     // 附件：文本/图片/任意文件
  agents?: { name: string; mention?: { start: number; end: number; text: string } }[]
  skills?: { id: string; mention?: { start: number; end: number; text: string } }[]
  metadata?: Record<string, JsonValue>
  delivery?: "steer" | "queue" | null // 默认实测为 "steer"
  resume?: boolean | null            // 透传给服务端的恢复选项（按版本语义使用）
}
```

### 2.1 附件（`files`）

Promise 客户端的 `files` 元素是 **`{ uri, source?, name?, description?, mention? }`**。最常用的是内联 data URI：

```ts
const base64 = Buffer.from("The secret codeword is: pineapple-42\n").toString("base64")

const item = await client.session.prompt({
  sessionID,
  text: "读一下附件的 note.txt，只回答暗号。",
  files: [{
    uri: `data:text/plain;base64,${base64}`,
    name: "note.txt",
    description: "attached note",
  }],
})
```

✅ 实测：

- 入队返回的 `payload.files` 已经被服务端正规化成 `{ data, mime, source: { type: "inline" }, name, description }`；
- 模型确实读到了附件内容并回答 `pineapple-42`；
- 落库后的 `user` 消息里 `files` 也是同样的内联结构；
- 附件（`reasoning`/`text` 之外）也会作为工具/多模态输入的一部分被模型看到，具体行为取决于模型能力。

⚠️ 注意事项：

- **大附件 = 大 base64**：内联会让请求体和 `message.list` 返回都很大。生产环境传图片/大文件时考虑服务端 blob / media 机制（第 16 章会提到 `withMediaRefs`、`mediaHashFromUri`、`experimental.media.get`、`experimental.blob.*`）。
- Effect 入口的 `files` 类型不一样（`PromptInput.FileAttachment`：`{ data, mime, source, ... }`，由 Schema 校验）；不要直接把 Promise 的结构照搬给 Effect，反之亦然。
- `agents` / `skills` 的 `mention` 是文本中的字符区间（start/end/text），用于把输入里的 `@agent` / `$skill` 提到与结构化参数关联；普通文本调用可以不传。

---

## 3. 收件箱与 `delivery`：steer vs queue

### 3.1 两种投递策略

| `delivery` | 含义（📦 类型注释 + ✅ 实测） | 适用场景 |
| --- | --- | --- |
| `"steer"`（**默认**） | 在下一次 step 边界（一次模型调用/工具调用结束时）尽早注入当前执行，用来"边跑边改方向" | 交互式聊天、用户追加纠正、打断式补充信息 |
| `"queue"` | 排在所有 steer 后面，等当前 steer 排空 / 本轮执行结束后再投递 | 批量任务、顺序指令、不想干扰当前步骤的后续请求 |

> ✅ 实测返回的默认 `delivery` 是 `"steer"`（不传时）。这和很多人的直觉相反——如果你想要"一条一条按顺序处理"，请显式传 `delivery: "queue"`。

### 3.2 实测轨迹：steer 插队、queue 等待

实验设计（隔离服务器，`deepseek-v4.1-flash-free`）：

1. 先发 A：让模型用 `read` 工具读 `.env` → 触发 `permission.asked`，执行卡住（这就是我们的"暂停点"）。
2. 卡住时依次发三条输入：
   - B（不传 delivery → 默认 steer）：`Reply with: default-delivery`
   - C（queue）：`Reply with only the word: banana`
   - D（steer）：`Important correction: ignore banana if it conflicts, reply only with the word: cherry`
3. 此时 `inbox.list` 返回 B、C、D 三条，`delivery` 分别是 `steer`、`queue`、`steer`，顺序与提交一致。
4. 回复权限 `once`，放开执行。

实测事件顺序（截取关键部分）：

```
permission.replied
  step.ended (assistantMessageID = A 那一步, finish = tool-calls)
session.inbox.delivered  B (steer)
session.inbox.delivered  D (steer)          ← 两条 steer 一起在 step 边界注入
  step.started (assistantMessageID = 新助手消息)
  step.ended (finish = stop)                ← 助手只回复了 cherry（D 的纠正生效）
session.inbox.delivered  C (queue)           ← queue 等到 steer 都处理完才来
  step.started (assistantMessageID = 另一条新助手消息)
  step.ended (finish = stop)                ← 助手回复 banana
session.execution.succeeded                 ← 整个 execution 结束
```

最终转录（`order: "asc"`，节选）：

```
USER: Read the file .env with the read tool, then summarize in one sentence.
USER: Reply with: default-delivery
USER: Important correction: ignore banana if it conflicts, reply only with the word: cherry
ASSISTANT: cherry
USER: Reply with only the word: banana
ASSISTANT: banana
idle
```

结论：

**本次实验观察到**：

- B、D 两条 steer 出现在**同一个 step 边界**、按入队顺序一起被投递；
- C（queue）在前两条 steer 对应的 step 结束后才被投递，由**同一个 execution** 继续消费（没有开启新的 execution）；
- 这一轮 execution 包含多个 step（处理 steer 的 step、处理 queue 的 step），最后只发了一次 `session.execution.succeeded`；
- 最终转录里助手先后回复了 `cherry`（遵循 D 的纠正）和 `banana`。

因此可以确认：一次 execution 能消化多条输入并跑多个 step。但**本次实验只有一条 queue 输入**，不足以证明"多条 queue 一定逐条执行、每条都有独立回答"；如果你需要严格的任务串行（一条完成再做下一条），最稳妥的做法是：发一条 → 等本次终态 → 再发下一条，而不是一次性把多条 queue 塞进收件箱。

### 3.3 收件箱操作：看、改、取消

```ts
const inbox = await client.session.inbox.list({ sessionID })
// ✅ 实测返回未投递条目数组：SessionInboxUser | SessionInboxSynthetic | SessionInboxCompaction | SessionInboxMove

await client.session.inbox.update({ sessionID, inboxID: item.id, delivery: "queue" })
// → 发 session.inbox.delivery.changed；✅ 实测 inbox.list 中该条 delivery 改变

await client.session.inbox.cancel({ sessionID, inboxID: item.id })
// → 发 session.inbox.cancelled；✅ 实测该条从 inbox.list 消失，不会被处理
```

📦 补充（来自 Solid store 的类型注释）：待处理条目相对于执行器的状态分为 `starting`（下一个空闲边界提升）、`steering`（等待已有输入的执行的下一 step 边界）、`stranded`（执行结束仍未投递）、`queued`（等待所有 steer 排空）。普通客户端用 `inbox.list` 里的 `delivery` 即可做基础 UI；做精细状态展示时再参考这些语义。

⚠️ 收件箱只包含**尚未投递**的条目；一旦 `session.inbox.delivered` 发生，它就从收件箱消失并转成执行上下文/转录消息。取消要趁早。

---

## 4. Execution 与 Step：服务器到底跑了什么

### 4.1 定义

- **Execution**：从"会话有输入且空闲"开始，到"没有更多可处理输入、模型结束"为止的一次完整运行。对应事件：
  - `session.execution.started`
  - `session.execution.succeeded`
  - `session.execution.failed`（`data.error: SessionStructuredError`）
  - `session.execution.interrupted`（`data.reason: "user" | "shutdown" | "superseded" | "inactivity"`）
- **Step**：执行里的一次模型调用。一个 step 产出一条 `assistant` 消息；如果模型调用工具，step 以 `finish: "tool-calls"` 结束，工具结果回填后在同一 execution 里开启下一个 step，直到模型给出最终回答（`finish: "stop"` 等）或失败。

✅ 实测一个有工具调用的 execution（读 `.env` 权限流程）里有**两个 step**：

```
step.ended  assistantMessageID=msg_...A  finish="tool-calls"  （模型决定调用 read 工具）
step.ended  assistantMessageID=msg_...B  finish="stop"        （拿到工具结果后给出最终回答）
session.execution.succeeded
```

对应的 `message.list`（`order: "asc"`）里就有两条 `assistant` 消息，各自包含不同内容。

### 4.2 判断执行结束与结果

- 成功结束：`session.execution.succeeded`，随后消息表末尾出现 `type: "idle", outcome: "succeeded"`；`session.get().outcome` 为 `"succeeded"`。
- 失败：`session.execution.failed` 的 `data.error`（`{ type, message, status?, response?, retryAfterMs? }`）说明原因；消息表出现 `idle.outcome: "failed"`（带 `error`）。
- 被中断：`session.execution.interrupted`，`reason` 说明谁中断的；`session.get().outcome` 实测为 `"interrupted"`（✅）。
- 重试：模型/Provider 可重试错误会发 `session.retry.scheduled`（`attempt`、`at`、`error`），最终可能成功也可能失败。

> ⚠️ 再次强调实测结论：**不要只等 `session.idle`**。类型里有 `session.idle` 和 `session.status`，但在 2.4.5 客户端 + 2.5.1 服务的本次实测中，普通执行**没有观察到**这两个事件。请用 `session.execution.*` 或 `experimental.session.wait`（并检查 `idle.outcome`）。

### 4.3 典型事件序（实测，普通单步回答）

下面是一个已存在会话在 prompt 后的典型事件顺序（会话创建阶段还会出现 `session.created`，这里未列出）：

```
server.connected            （订阅连接建立时，先于后续事件）
session.inbox.enqueued
session.execution.started
session.inbox.delivered
session.step.started
session.step.first-token
session.text.started
session.text.delta            (可多条)
session.text.ended
session.step.streamed
session.step.ended
session.usage.updated
session.execution.succeeded
```

> 实际事件集合可能多出无关事件（例如 `project.updated`、其他会话的事件、后台配置刷新），所以**必须按会话过滤**，不要假设事件只属于你。多数事件用 `event.data.sessionID`，但 `form.created` 的会话 ID 在 `event.data.form.sessionID`（见第 7 章 `sessionIdOf` 辅助函数）。

---

## 5. 等执行结束的三种方式

| 方式 | 代码 | 优点 | 缺点 / 适用场景 |
| --- | --- | --- | --- |
| **A. 实验性 wait** | `await client.experimental.session.wait({ sessionID })` | 写法最简单；服务端轮询/挂起直到空闲，✅ 实测空闲时约 4ms 返回，执行中约 2.9s 到执行结束才返回 | 不提供流式输出；**遇到权限/表单会一直等**；需要自己看 `idle.outcome`；受请求超时/abort 影响；实验接口 |
| **B. 事件驱动** | 订阅 `session.execution.succeeded/failed/interrupted`（并处理 `permission.asked`/`form.created`） | 实时、可流式、可处理审批、可精确知道失败原因 | 代码量大一些；事件不重放，必须**先订阅再触发**；断线要自己重连+对齐状态 |
| **C. 轮询** | 轮询 `session.active()` 或 `message.list` 里是否出现 `idle` | 实现简单，不需要长连接 | 延迟高、浪费请求；只建议作为兜底或测试用 |

### A 的正确用法（一次性任务）

```ts
await client.session.prompt({ sessionID, text: "Reply with exactly: one-shot works" })
await client.experimental.session.wait({ sessionID }, { signal: AbortSignal.timeout(120_000) })

const page = await client.message.list({ sessionID, order: "desc", limit: 20 })
const idle = page.data.find((m) => m.type === "idle")
if (idle && idle.outcome !== "succeeded") {
  throw new Error(`执行失败：${idle.outcome} ${JSON.stringify(idle.error ?? null)}`)
}
const answer = page.data.find((m) => m.type === "assistant")
```

- `wait` 没有返回值（`Promise<void>`），"空闲"≠"成功"。
- 超时/取消：第二个参数支持 `RequestOptions`（如 `signal`）。请求被取消/超时抛的是 `ClientError("Transport")`，底层 `cause` 可能是 `AbortError`（主动 abort）或 `TimeoutError`（`AbortSignal.timeout`）；保留 `signal` 引用并在 catch 中看 `signal.aborted` / `signal.reason` 区分，详见第 3 章。
- 如果执行在等你回复权限/表单，`wait` 会一直等 —— 这类场景用 B。

### B 的正确用法（真实产品）

见本章第 8 节完整代码与 `examples/stream-chat.mjs`。要点：

1. `client.event.subscribe({ signal })` 开始消费并等 `server.connected`（确保连接已建立）；
2. 创建会话、发 prompt；
3. 按 `sessionID` 过滤事件（⚠️ `form.created` 的会话 ID 在 `data.form.sessionID`，其余多数在 `data.sessionID`，统一用第 7 章的 `sessionIdOf`），收到 `session.text.delta` 就增量渲染；
4. 收到 `permission.asked` / `form.created` 就调用对应 API 回复（权限回复前确认该请求属于你的会话，默认交给人决定）；
5. 收到 `session.execution.succeeded/failed/interrupted` 就收尾；
6. 收尾后（或重连后）用 `message.list` 对齐完整转录。

---

## 6. 流式消费：text / reasoning / tool

### 6.1 文本

| 事件 | data 关键字段 | 用途 |
| --- | --- | --- |
| `session.text.started` | `sessionID, assistantMessageID, ordinal` | 某个 assistant 消息的第 `ordinal` 个文本块开始 |
| `session.text.delta` | 同上 + `delta: string` | 增量文本，直接追加显示 |
| `session.text.ended` | 同上 + `text: string` | 该文本块完整内容（可用于纠偏/替换） |

实测输出：`session.text.started` → `session.text.delta`（`"pong"`）→ `session.text.ended`（`text: "pong"`）。

一个 assistant 消息可能包含多个内容块（多个文本块、reasoning、工具调用各占 ordinal 序列）。做增量渲染时用 `(assistantMessageID, ordinal)` 定位；只做纯文本聊天时，通常每个 step 只有一个文本块，直接拼接 delta 即可。

### 6.2 推理（reasoning）

`session.reasoning.started` → `session.reasoning.delta`（`delta`）→ `session.reasoning.ended`（`text`）。字段结构与 text 类似（带 `assistantMessageID, ordinal`）。`reasoning.delta` 是**没有 `durable` 字段的临时事件**，不保证落库；要展示思考过程就实时消费，别指望事后从事件重放。

### 6.3 工具调用

工具调用的事件链（📦 类型 + 局部实测）：

```
session.tool.input.started   { sessionID, assistantMessageID, id, name }
session.tool.input.delta     { sessionID, assistantMessageID, id, delta }        （JSON 参数增量）
session.tool.input.ended     { sessionID, assistantMessageID, id, text }         （完整参数 JSON 字符串）
session.tool.called          { sessionID, assistantMessageID, id, input, executed }
session.tool.progress        { sessionID, assistantMessageID, id, metadata }     （工具进度，可选）
session.tool.durable         { sessionID, assistantMessageID, id, data }         （持久化附加数据，可选）
session.tool.success         { sessionID, assistantMessageID, id, content, metadata?, executed }
session.tool.failed          { sessionID, assistantMessageID, id, error, content?, metadata?, executed }
```

⚠️ **实测坑**：`session.tool.called` 的 data 里**没有 `name`**！工具名要么在 `session.tool.input.started` 里拿，要么执行完后从 `message.list` 的 assistant 内容块 `{ type: "tool", name, state }` 里拿。用 `id`（工具调用 ID）把各事件串起来。

工具最终状态以 assistant 消息的 `content` 中 `{ type: "tool" }` 块为准（第 8 章）：

```jsonc
{
  "type": "tool",
  "id": "call_5435fb591c0941549adb81d6",
  "name": "read",
  "executed": false,
  "state": {
    "status": "completed",
    "input": { "path": "/tmp/opencode/guide-lab/project/.env" },
    "content": [{ "type": "text", "text": "Read file ...\n1: DEMO_VALUE=hello" }],
    "metadata": { "truncated": false }
  },
  "time": { "created": 1797551978827, "ran": 1797551979081, "completed": 1797551979163 }
}
```

`state.status` 有 `streaming`（input 还是字符串）→ `running`（input 已解析为对象，可有 metadata/data）→ `completed` / `error`。

---

## 7. 控制执行：中断、命令、生成、压缩

### 7.1 中断：`session.interrupt`

```ts
const result = await client.session.interrupt({ sessionID })
// ✅ 实测：{ interrupted: true }
// 事件：session.execution.interrupted  { sessionID, reason: "user" }
// session.get() 的 outcome 变为 "interrupted"
```

- `interrupted: true` 表示确实中断了一个正在跑的执行；空闲时调用通常返回 `{ interrupted: false }`（建议自己测一下）。
- 中断后是否继续处理未投递的收件箱条目取决于服务端；用 `inbox.list` 检查并按需 `cancel`。
- 如果传 `resume`（`SessionInterruptInput.resume`），含义按版本类型使用；普通"停止"不传。

### 7.2 同步一次性生成：`session.generate`

```ts
const res = await client.session.generate({
  sessionID: session.id,
  prompt: "Reply with only this word: generated",
})
// ✅ 实测（约 2.4 秒）返回：
// { text: "generated", tokens: { input, output, reasoning, cache }, cost: 0 }
```

⚠️ **实测重要差异**：`session.generate` 完成后，`message.list({ sessionID })` 返回 **`[]`**——**本次实验里**这次问答没有写入会话转录。能确认的是"转录为空"；不能据此推断服务器没有任何其他持久化记录（例如统计/日志）。适合"用会话的模型/Agent 跑一次内部生成，不需要聊天记录"的场景（例如给自己生成摘要、分类标签），但若你需要审计/回看，请用 `session.prompt` 或自行保存 `generate` 的结果。`session.generate` 依赖当前会话配置与模型；如果模型需要工具/审批，它是否可用要按版本验证，拿不准就用 prompt + events。

### 7.3 命令、Shell、压缩的会话入口

```ts
await client.session.command({ sessionID, name: "review", text: "" })  // 执行 command.list 里的命令
await client.session.shell({ sessionID, command: "echo hello" })       // 后台 Shell（立即返回，不等结果）
const compaction = await client.session.compact({ sessionID })         // 请求压缩上下文，返回入队条目
```

- `session.command` 通过命令模板触发生成/操作；是否发事件与 prompt 类似取决于命令实现。
- `session.shell` 的完整机制（`shell.*` 事件、`type: "shell"` 消息、`shell.output` 轮询）在第 11 章。
- `session.compact` 会产生入队的 `compaction` 条目、`session.compaction.started/delta/ended/failed` 事件，以及转录里的 `type: "compaction"` 消息；在长会话里节省上下文。⚠️ 本指南未实测 compaction 全流程，请在你的提供商/模型上验证。

---

## 8. 完整示例：事件驱动流式对话

下面就是 `examples/stream-chat.mjs` 的完整代码（已实测，包含连接失败/超时处理、执行终态处理、权限交互和清理）：

```js
// 事件驱动的对话：流式打印文本，交互式处理权限申请，执行终态后退出。
// 非交互环境（无 TTY）默认拒绝权限申请；只有显式设置 OPENCODE_AUTO_APPROVE=1 才会自动同意一次。
import { createInterface } from "node:readline/promises"
import { connect, textOf } from "./lib.mjs"

const { client, directory } = await connect()
const prompt = process.argv.slice(2).join(" ") || "Reply with exactly: stream works"
const autoApprove = process.env.OPENCODE_AUTO_APPROVE === "1"
const CONNECT_TIMEOUT_MS = 10_000
const EXECUTION_TIMEOUT_MS = Number(process.env.OPENCODE_TIMEOUT_MS ?? 120_000)

const abort = new AbortController()
let markConnected, failConnected, markFinished, failFinished
const connected = new Promise((resolve, reject) => {
  markConnected = resolve
  failConnected = reject
})
const finished = new Promise((resolve, reject) => {
  markFinished = resolve
  failFinished = reject
})
let sessionID
let stopped = false

async function decidePermission(request) {
  console.log(`\n[permission] ${request.action} ${request.resources.join(", ")}（会话 ${request.sessionID}）`)
  if (autoApprove) {
    console.log("[permission] OPENCODE_AUTO_APPROVE=1 → once")
    return "once"
  }
  if (!process.stdin.isTTY) {
    console.log("[permission] 非交互环境默认拒绝；确实需要自动同意时请设置 OPENCODE_AUTO_APPROVE=1")
    return "reject"
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question("允许吗？[o]nce / [a]lways / [r]eject（默认 reject）: ")).trim().toLowerCase()
    if (answer === "o" || answer === "once") return "once"
    if (answer === "a" || answer === "always") return "always"
    return "reject"
  } finally {
    rl.close()
  }
}

async function readEvents() {
  try {
    for await (const event of client.event.subscribe({ signal: abort.signal })) {
      if (event.type === "server.connected") {
        markConnected()
        continue
      }
      // form.created 的会话 ID 在 data.form.sessionID，其它多数事件在 data.sessionID
      const eventSessionID = event.type === "form.created" ? event.data.form.sessionID : event.data?.sessionID
      if (event.type === "permission.asked") {
        if (eventSessionID !== sessionID) continue
        const decision = await decidePermission(event.data)
        await client.permission.reply({ sessionID: eventSessionID, requestID: event.data.id, decision })
        continue
      }
      if (event.type === "form.created" && eventSessionID === sessionID) {
        // 这个极简示例不渲染表单；真实产品应展示它并调用 session.form.reply / cancel
        console.log(`\n[form] 收到表单 ${event.data.form.id}（${event.data.form.title}），本示例不处理`)
        continue
      }
      if (eventSessionID !== sessionID) continue

      if (event.type === "session.text.delta") {
        process.stdout.write(event.data.delta)
        continue
      }
      if (event.type.startsWith("session.tool.")) {
        console.log(`\n[tool] ${event.type}`)
        continue
      }
      if (
        event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted"
      ) {
        stopped = true
        markFinished(event)
        return
      }
    }
    if (!abort.signal.aborted && !stopped) throw new Error("事件流在收到执行终态前结束")
  } catch (error) {
    if (abort.signal.aborted) return
    failConnected(error)
    failFinished(error)
  }
}

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const reading = readEvents()

try {
  await withTimeout(connected, CONNECT_TIMEOUT_MS, "连接事件流") // 先连上，再触发，避免漏事件
  const session = await client.session.create({ location: { directory }, title: "guide stream-chat" })
  sessionID = session.id
  console.log(`会话：${sessionID}`)

  await client.session.prompt({ sessionID, text: prompt })
  const end = await withTimeout(finished, EXECUTION_TIMEOUT_MS, "等待执行结束")
  console.log(`\n[${end.type}]`)
  if (end.type !== "session.execution.succeeded") {
    process.exitCode = 1 // 失败/被中断不是成功退出
  }
  if (end.type === "session.execution.failed") {
    console.error(JSON.stringify(end.data.error, null, 2))
  }

  // 事件流只给增量；落库后的完整内容从 message.list 读
  const page = await client.message.list({ sessionID, order: "desc", limit: 20 })
  const last = page.data.find((message) => message.type === "assistant")
  console.log(`[transcript] ${textOf(last)}`)
} finally {
  abort.abort()
  await reading
}
```

实测运行（普通回答，不需要权限）：

```
会话：ses_d796bd1d9ffeWYHcFfJBaVuo0L
stream works
[session.execution.succeeded]
[transcript] stream works
```

实测运行（带权限申请的 prompt：让模型读 `.env`；用 `OPENCODE_AUTO_APPROVE=1` 显式开启自动同意一次）：

```
...
[permission] read .env（会话 ses_...）
[permission] OPENCODE_AUTO_APPROVE=1 → once
[tool] session.tool.success
hello
[session.execution.succeeded]
[transcript] hello
```

不设置该环境变量且没有 TTY 时，示例会**默认拒绝**权限申请（并在提示里说明如何显式开启自动同意）；在真实终端里运行则会提示你选择 `once` / `always` / `reject`。

### 为什么这样写？

| 写法 | 原因 |
| --- | --- |
| 先 `readEvents()` 并 `await connected`，再 `prompt` | 事件不重放；确保 SSE 已连上再触发执行 |
| 连接/执行都包 `withTimeout`，异常 `reject` 传播 | 连接失败时不能继续发 prompt；执行卡住（如等权限或表单）要有超时；流提前结束也算失败 |
| 按会话 ID 过滤事件 | `permission.asked` 等事件的会话 ID 在 `data.sessionID`；**`form.created` 在 `data.form.sessionID`**，要单独取 |
| `permission.asked` 里先确认 `sessionID` 属于本会话，再决定 `once/always/reject` | 事件流是共享的，不确认就可能批准其他会话的请求；默认人工确认，`OPENCODE_AUTO_APPROVE=1` 才自动同意一次 |
| 收到 `succeeded` / `failed` / `interrupted` 三种终态之一才结束消费 | 不要等 `session.idle`（本次实测未观察到）；三种终态都要处理，不能只处理成功 |
| 结束后 `message.list`（`order: "desc"` 取最新） | 事件只给增量；最终转录以落库为准（例如 `session.text.ended` 是完整文本） |
| `finally` 里 `abort.abort()` 并 `await reading` | 取消 SSE 迭代，释放连接（最后一个订阅者离开时共享连接关闭） |

---

## 9. 常见误区清单

- ❌ 把 `await session.prompt()` 的返回值当 AI 回答。✅ 它是 `SessionInboxUser`。
- ❌ `prompt` 后立刻 `message.list` 找回答。✅ 等 `execution.*` 或 `wait`，或消费事件。
- ❌ 等 `session.idle` 事件。✅ 用 `session.execution.succeeded/failed/interrupted` 或 `experimental.session.wait`（实测行为）。
- ❌ 不传 `delivery` 但期望顺序批处理。✅ 默认是 `steer`；需要排队请传 `"queue"`。
- ❌ 认为一次 `prompt` 必对应一次 `execution.succeeded`。✅ 多条输入可能被同一个 execution 消化；一次 prompt 也可能触发多 step（工具调用）。
- ❌ 只靠 `session.generate` 做聊天记录。✅ 实测它不写转录；聊天用 `prompt`。
- ❌ 在事件体里做慢操作（数据库写入、大文件处理）。✅ 事件消费者每订阅者缓冲 4096 条，慢消费者会被断开；快速转交到自己的队列/状态机。
- ❌ `wait` 不带超时/取消。✅ 至少给 `AbortSignal.timeout(...)`，并处理 `ClientError("Transport")` 的取消。
- ❌ 把 `session.execution.succeeded` 当"内容一定正确完整落库"。✅ 它只表示执行成功；要读最终文本仍应 `message.list` 或保存 `text.ended`。

---

## 10. 练习

1. 写一个 `collectAnswer(client, sessionID)`：订阅事件直到该会话 `execution.succeeded/failed/interrupted`，返回 `{ outcome, text, error }`，其中 `text` 来自 `message.list` 最新 assistant 的文本（先用 `examples/stream-chat.mjs` 改）。
2. 在会话正在执行一个长任务时，投递一条 `queue` 和一条 `steer` 输入，打印 `inbox.list` 的变化和 `inbox.delivered` 顺序，再验证最终转录顺序。
3. 用 `session.interrupt` 中断一个正在流式输出的回答，记录返回值和 `session.get().outcome`。
4. 用 `session.generate` 生成一句话，然后检查 `message.list` 是否为空；再解释为什么这会影响"靠转录审计"的设计。
5. 对照 `message.list` 与事件 `session.text.ended`，思考：如果事件流在中间断开了 1 秒，你如何恢复 UI 的最终文本？

参考：1. 关键是用 `sessionIdOf(event)` 过滤（注意 `form.created` 的会话 ID 在 `data.form.sessionID`）并先订阅、等 `server.connected` 后再 prompt；同时处理权限/表单与三种终态。2. 参考 3.2 节实测轨迹；注意 `delivery.changed` 事件；严格串行请等上一任务终态再发下一条。3. `{ interrupted: true }`，`outcome: "interrupted"`。4. 本次实测返回 `{ text, tokens, cost }`、会话转录为空；审计需要改用 `prompt` 或自己持久化 generate 结果。5. 重连后用 `message.list({ order: "desc", limit })` 重新拉取最新一页并反转展示，用 `id` 对齐并替换本地临时内容（更早历史用 cursor 按需加载）。

下一章：[07 事件流](07-events.md) —— 把 SSE、共享连接、过滤、重连与事件清单彻底讲清。
