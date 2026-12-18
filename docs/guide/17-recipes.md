# 17 常见任务配方

> 每个配方都是"可以直接抄去改"的完整模式；标 ✅ 的与 `examples/` 中实测脚本一致。错误处理和超时不要省。

## 本章你会学会

- 本地 CLI 流式聊天（含自动权限处理）
- 后台/批处理一次性任务（正确等待结果、检查失败、清理）
- Web 审批面板后端：事件扇出、断线重连、待办对齐
- 模型/Agent 选择器：怎么列、怎么筛、怎么存
- 恢复/继续已有会话并观察实时输出
- 多项目并行会话与资源清理

---

## 配方 1：本地 CLI 流式聊天 ✅

**需求**：终端里输入任务，实时打印 AI 文本；遇到工具权限申请时询问用户；结束时退出。

完整可运行代码见 `examples/stream-chat.mjs`（第 6 章也贴了全文），已实测：

- 先启动事件消费并 `await connected`（带 10 秒超时），连接失败会**抛错**而不是继续发 prompt；
- 连接与执行都有超时（`CONNECT_TIMEOUT_MS`、`OPENCODE_TIMEOUT_MS`）；
- 收到三种终态 `succeeded` / `failed` / `interrupted` 才收尾；
- 权限默认交互式询问；非交互环境默认 `reject`；只有显式设置 `OPENCODE_AUTO_APPROVE=1` 才自动同意一次；
- 权限与事件都按当前会话 ID 过滤（`form.created` 的会话 ID 在 `data.form.sessionID`）；
- `finally` 中 `abort()` 并 `await reading`，进程干净退出。

**扩展 1：多轮对话**

`stream-chat.mjs` 是单轮脚本（收到终态就 `return`）。做多轮时，保持同一个事件消费者不退出，把终态事件当作"**这一轮结束**"的信号来唤醒当前等待者：

```js
let pendingTurn = null

// 在事件消费循环里（把原来终态分支的 return 改成通知后 continue）：
function onTerminal(event) {
  const resolve = pendingTurn
  pendingTurn = null
  resolve?.(event) // 只结束当前这一轮，不退出循环
}

async function readEventsMultiTurn() {
  for await (const event of client.event.subscribe({ signal: abort.signal })) {
    if (event.type === "server.connected") { markConnected(); continue }
    const sid = event.type === "form.created" ? event.data.form.sessionID : event.data?.sessionID
    if (sid !== sessionID) continue
    if (event.type === "permission.asked") {
      const decision = await decidePermission(event.data) // 同一套安全策略
      await client.permission.reply({ sessionID: sid, requestID: event.data.id, decision })
      continue
    }
    if (event.type === "session.text.delta") { process.stdout.write(event.data.delta); continue }
    if (
      event.type === "session.execution.succeeded" ||
      event.type === "session.execution.failed" ||
      event.type === "session.execution.interrupted"
    ) {
      onTerminal(event)
    }
  }
}

// 每一轮：先挂好这一轮的完成 Promise，再发 prompt，再等
async function ask(text, timeoutMs = 120_000) {
  const finished = new Promise((resolve) => { pendingTurn = resolve })
  await client.session.prompt({ sessionID, text })
  const end = await Promise.race([
    finished,
    new Promise((_, reject) => setTimeout(() => reject(new Error("本轮超时")), timeoutMs)),
  ])
  if (end.type !== "session.execution.succeeded") throw new Error(`本轮结束：${end.type}`)
  return end
}
```

要点：`connected` 的 Promise 只等一次；每轮的完成用新的 Promise；不要在终态时 `break`/`return`；离开程序时再 `abort.abort(); await reading`。

**扩展 2：其他事件**

- 思考过程：同时打印 `session.reasoning.delta`（建议灰色/折叠）。
- 工具状态：按 `session.tool.input.started` 里的 `id → name` 建映射，在 `session.tool.called/success/failed` 时更新 UI（`called` 没有 name！）。
- 表单：收到 `form.created`（注意会话 ID 在 `data.form.sessionID`）时展示并调用 `session.form.reply` / `cancel`，否则等待表单的工具可能卡住。

---

## 配方 2：后台/批处理一次性任务 ✅

**需求**：在 CI/定时脚本里跑若干个提示，拿最终文本；不需要流式 UI；任务失败要能发现；用完清理会话（可选）。

参考 `examples/one-shot.mjs`：

```js
export async function runOnce(client, directory, prompt, { keepSession = false, timeoutMs = 120_000 } = {}) {
  const session = await client.session.create({ location: { directory }, title: "one-shot" })
  try {
    await client.session.prompt({ sessionID: session.id, text: prompt })
    await client.experimental.session.wait(
      { sessionID: session.id },
      { signal: AbortSignal.timeout(timeoutMs) },
    )

    const page = await client.message.list({ sessionID: session.id, order: "desc", limit: 20 })
    const idle = page.data.find((m) => m.type === "idle")
    if (idle && idle.outcome !== "succeeded") {
      const error = new Error(`execution ${idle.outcome}: ${JSON.stringify(idle.error ?? null)}`)
      error.outcome = idle.outcome
      throw error
    }
    const answer = page.data.find((m) => m.type === "assistant")
    const text = answer?.content.filter((p) => p.type === "text").map((p) => p.text).join("") ?? ""
    return { sessionID: session.id, text }
  } finally {
    if (!keepSession) await client.session.remove({ sessionID: session.id }).catch(() => {})
  }
}
```

**要点与坑**：

- **需要工具/权限的任务不要用这个配方**：`wait` 会卡在 `permission.asked`，直到 `timeoutMs` 超时（`AbortSignal.timeout` 触发，抛 `ClientError("Transport")`，`cause.name` 为 `TimeoutError`；✅ 实测超时行为）。这类任务要么改用事件模式处理权限（默认人工确认、注意安全），要么在创建会话时用 `permissions` 明确放开特定规则。
- `session.generate` 也可以做"只拿文本"的一次性生成，但本次实测它**没有写进会话转录**，不能靠 `idle`/转录审计；见第 6 章。
- 如果超时但不想丢失会话，`keepSession: true` 保留现场，之后可以 `session.get` 看状态或 `session.interrupt`。
- 批量循环时串行或限制并发（每个任务都会占用服务器执行资源与模型配额）：

```js
export async function runBatch(client, directory, prompts, concurrency = 2) {
  const results = []
  let index = 0
  const workers = Array.from({ length: Math.min(concurrency, prompts.length) }, async () => {
    while (index < prompts.length) {
      const current = index++
      try {
        results[current] = { ok: true, ...(await runOnce(client, directory, prompts[current])) }
      } catch (error) {
        results[current] = { ok: false, error: String(error?.message ?? error) }
      }
    }
  })
  await Promise.all(workers)
  return results
}
```

---

## 配方 3：Web 审批/控制台后端

**需求**：浏览器前端展示一个会话的实时文本、工具状态、待审批权限和待填表单；断线后自动重连并恢复 UI；用户操作通过 HTTP 转发到 OpenCode。

**架构**：

```mermaid
flowchart LR
    Browser["浏览器 UI<br/>WebSocket/SSE"] -->|订阅/操作| BFF["你的后端（Node）<br/>BFF：持有 OpenCode client + 密码"]
    BFF -->|event.subscribe| OC["OpenCode 服务器"]
    BFF -->|session.* / permission.* / form.*| OC
    OC -->|SSE 事件| BFF
    BFF -->|整理后的事件 + 快照| Browser
```

**做法**：

1. 后端只创建一个（或按用户/项目少量）`OpenCode.make` 客户端，**密码不进浏览器**。
2. 后端对每个需要展示的会话维护一个"快照 + 事件扇出"器：

```js
// 简化示意：把每个会话的 OpenCode 事件转给订阅它的浏览器连接
// 会话 ID 提取：form.created 在 data.form.sessionID，其余事件在 data.sessionID（详见第 7 章 sessionIdOf）
function sessionIdOf(event) {
  if (event.type === "form.created") return event.data.form.sessionID
  if (event.type === "server.connected") return undefined
  return typeof event.data?.sessionID === "string" ? event.data.sessionID : undefined
}

async function watchSession(client, sessionID, send) {
  let attempts = 0
  while (!send.closed) {
    try {
      for await (const event of client.event.subscribe({ signal: send.signal })) {
        if (event.type === "server.connected") {
          // 每次（重）连上都用最新快照替换本地状态（loadSnapshot 见第 7 章，内部用 order: "desc" 取最新一页）
          send({ type: "snapshot", snapshot: await loadSnapshot(client, sessionID) })
          attempts = 0
          continue
        }
        if (sessionIdOf(event) !== sessionID) continue
        send({ type: "event", event })
      }
    } catch (error) {
      if (send.closed) break
      send({ type: "stream-error", message: String(error?.message ?? error) })
    }
    await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempts++, 10_000)))
  }
}
```

> 注意：`server.connected` 到达后再拉快照，快照已经包含了连接建立之前的所有事件结果，所以不再需要循环外先拉一次；UI 可以在连接建立前显示"连接中"。

3. 浏览器操作路由（全部先按"用户是否有权操作该 sessionID/projectID"鉴权）：

| 前端动作 | 后端调用 |
| --- | --- |
| 发送消息（steer/queue） | `client.session.prompt({ sessionID, text, delivery, files? })` |
| 改排队的 delivery / 取消排队 | `client.session.inbox.update` / `client.session.inbox.cancel` |
| 中断 | `client.session.interrupt({ sessionID })` |
| 审批权限 | `client.permission.reply({ sessionID, requestID, decision, message? })` |
| 提交/取消表单 | `client.session.form.reply` / `client.session.form.cancel` |
| 加载更早消息 | `client.message.list({ sessionID, order: "desc", limit, cursor })`（沿用快照时的 `order: "desc"` 与 `cursor`） |
| 查询待办（重连/刷新） | `permission.list({ sessionID })`、`session.form.list({ sessionID })`、`session.inbox.list({ sessionID })` |

4. 前端状态机：`snapshot` 到达时整体替换本地 store；`event` 到达时只做增量/失效；遇到 `tool.*` 用 `id` 合并；最终以 `execution.*` 和下一次 `snapshot` 校准。

**权限策略示例（默认人工审批）**：

真实项目里**默认把权限请求交给人决定**，不要写"资源里没有 `..` 就自动通过"这种脆弱判断——它拦不住绝对路径、工作区里的 `.env`/密钥文件、空资源数组，也处理不了符号链接。

```js
// 默认：一律需要人工确认（UI 展示 action / resources / save / source，由用户选择 once/always/reject）
async function defaultPolicy(request) {
  return { needsHuman: true }
}

// 只有当你明确接受风险、并验证过服务器视角的路径规则后，才考虑白名单自动同意。
// 这里示例为"精确匹配的相对路径白名单 + 只读 + 非空资源"，不包含任何目录推导或通配。
const AUTO_ALLOWED_READS = new Set(["README.md", "package.json"]) // 按你的项目定义；不要放敏感文件

async function handlePermission(client, request) {
  if (request.action !== "read" || request.resources.length === 0) return { needsHuman: true }
  if (request.save?.length) return { needsHuman: true } // 可能被"总是允许"放大范围时，交给人
  const allAllowlisted = request.resources.every((resource) => AUTO_ALLOWED_READS.has(resource))
  if (!allAllowlisted) return { needsHuman: true }

  await client.permission.reply({ sessionID: request.sessionID, requestID: request.id, decision: "once" })
  return { needsHuman: false }
}
```

> ⚠️ 即使使用白名单，也要确认服务端对相对路径/符号链接/大小写的解析规则（例如 `read` 的 `resources` 是相对工作目录还是真实路径、是否跟随 symlink）。不确定时保持 `defaultPolicy`（人工确认）；不要在示例基础上直接放开整个目录。

---

## 配方 4：模型与 Agent 选择器 ✅（基于第 10 章实测数据）

```ts
async function loadChoices(client, directory) {
  const location = { directory }
  const [agents, models, defaultModel] = await Promise.all([
    client.agent.list({ location }),
    client.model.list({ location, types: ["chat"] }),
    client.model.default({ location }),
  ])
  const primaryAgents = agents.data.filter((a) => a.mode !== "subagent" && !a.hidden)
  const usableModels = models.data.filter(
    (m) => m.enabled && m.status !== "deprecated" && m.capabilities?.tools !== false,
  )
  return { primaryAgents, usableModels, defaultModel: defaultModel.data }
}

// 创建会话时：
const session = await client.session.create({
  location: { directory },
  agent: "build",
  model: { providerID: chosen.providerID, id: chosen.modelID ?? chosen.id, variant: chosen.variants?.[0] },
  title: "新会话",
})
```

**注意**：

- 建会话时 `model.id` 用 `ModelInfo.modelID ?? ModelInfo.id`；`variant` 必须是该模型 `variants` 支持的值或省略。
- 模型列表可能为空（未配置 Provider）：给出明确错误提示，而不是静默用 `undefined`。
- 缓存目录数据：监听 `model.updated` / `provider.updated` / `agent.updated` / `config.updated` 后刷新（第 10 章）。
- 切换已有会话用 `session.switchAgent` / `session.switchModel`（第 5 章）。

---

## 配方 5：恢复已有会话并继续观察

**需求**：用户重新打开应用时，加载最近的会话列表，选中一个历史会话，拉取历史消息，并继续对话（能实时看到新输出）。

```js
async function resumeLatest(client, directory) {
  const page = await client.session.list({ directory, limit: 20, order: "desc" })
  const recent = page.data.filter((s) => s.time.archived == null)
  const session = recent[0]
  if (!session) return null

  // 1) 先取"最新"一页（desc），再反转成时间正序展示；
  //    更早的历史用 cursor.next（保持 order: "desc"）按需加载，别用 asc + limit 100（那是最旧的 100 条）
  const latest = await client.message.list({ sessionID: session.id, order: "desc", limit: 100 })

  // 2) 当前未完成/待处理状态
  const [inbox, pendingPermissions, pendingForms, active] = await Promise.all([
    client.session.inbox.list({ sessionID: session.id }),
    client.permission.list({ sessionID: session.id }),
    client.session.form.list({ sessionID: session.id }),
    client.session.active(),
  ])

  return {
    session,
    messages: latest.data.toReversed(),
    olderCursor: latest.cursor.next ?? null, // 有值说明还有更早的消息
    inbox,
    pendingPermissions,
    pendingForms,
    running: Boolean(active[session.id]),
  }
}
```

**继续对话**时复用配方 1 的事件循环：

- 如果 `running` 为 true（上次执行还在跑，比如应用崩溃/重启但服务器继续执行）：先订阅事件，再展示已有待办（权限/表单）并处理；
- 如果会话在等权限：`pendingPermissions` 非空，直接渲染审批卡片；回复后继续从事件流收尾；
- 不要重复发送"用户最后一条消息"来"续聊"——服务器的转录与收件箱已经是状态；直接等当前执行结束或发新 prompt。

---

## 配方 6：多项目并行会话

```ts
const directories = ["/work/a", "/work/b", "/work/c"]
const sessions = await Promise.all(
  directories.map(async (directory) => {
    const loc = await client.location.get({ location: { directory } }) // 顺便校验目录存在
    const session = await client.session.create({ location: { directory }, title: `watch ${directory}` })
    return { directory, projectID: loc.project.id, session }
  }),
)

// 一个共享事件流同时观察全部会话；按 sessionID 路由（表单的会话 ID 在 data.form.sessionID）
const bySession = new Map(sessions.map((s) => [s.session.id, { ...s, done: false, terminal: "" }]))
const abort = new AbortController()
let markConnected
const connected = new Promise((resolve) => (markConnected = resolve))
let markAllDone
const allDone = new Promise((resolve) => (markAllDone = resolve))

const reading = (async () => {
  try {
    for await (const ev of client.event.subscribe({ signal: abort.signal })) {
      if (ev.type === "server.connected") {
        markConnected() // 1) 先等连接就绪，再 prompt
        continue
      }
      const sid = ev.type === "form.created" ? ev.data.form.sessionID : ev.data?.sessionID
      const target = sid && bySession.get(sid)
      if (!target || target.done) continue

      if (
        ev.type === "session.execution.succeeded" ||
        ev.type === "session.execution.failed" ||
        ev.type === "session.execution.interrupted"
      ) {
        target.done = true
        target.terminal = ev.type
        // 退出码/结果：失败时 ev.data.error 有结构化错误
        if ([...bySession.values()].every((s) => s.done)) markAllDone()
        continue
      }
      // 其余事件（text.delta / tool.* / permission.asked / form.created ...）按 target 更新对应项目 UI；
      // 本片段省略权限与表单处理：真实任务若会触发它们，必须先在这里处理，否则相关会话不会结束、allDone 永远不会 resolve
    }
  } catch (error) {
    if (!abort.signal.aborted) console.error("事件流错误：", error)
  }
})()

try {
  await connected // 连接就绪屏障
  await Promise.all(
    sessions.map(({ session }) =>
      client.session.prompt({ sessionID: session.id, text: "汇报这个仓库的结构", delivery: "queue" }),
    ),
  )
  if (sessions.length > 0) {
    // 真实代码请加超时：Promise.race([allDone, timeout])
    await allDone
  }
} finally {
  abort.abort()
  await reading // 结束消费并释放共享连接
}
```

**注意**：

- **先等 `server.connected` 再并发 prompt**：事件不重放，提前发的对话可能漏掉开头事件；`finally` 里记得 `abort()` 并 `await reading`。
- 一个 client 内所有订阅共享一条 SSE 连接（第 7 章），多会话场景很省资源；
- 权限/表单事件同样要按会话路由并处理，否则相关会话可能一直不结束，`allDone` 永远等不到；
- 并发太多会压模型配额/服务器执行资源，按场景限流；
- 每个会话结束后按需 `session.remove` 或归档，避免数据库无限增长。

---

## 配方 7：一次性发现本地服务并复用

```ts
// 应用启动时调用一次；返回一个长期复用的 client 工厂
async function createOpenCode() {
  const endpoint = await Service.ensure({ version: (v) => v.startsWith("2.") })
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
  return { client, endpoint }
}
```

- 服务重连/重启后，endpoint 可能变化：捕获 `ClientError("Transport")` 后重新 `Service.ensure()` 重建 client（并重新订阅事件、拉快照）。
- 不要在每次请求前 ensure；不要对用户的主服务随意 `Service.stop()`（第 12 章）。

---

## 练习

1. 把配方 2 的 `runOnce` 改造成支持自动审批"只读工具"的版本（结合配方 1 和配方 3 的权限策略），并加 120 秒超时。
2. 用配方 5 的 `resumeLatest` + 事件循环实现"重启应用后自动接上正在运行的会话"。
3. 在配方 3 的后端为每个浏览器连接加限流与鉴权：只允许访问 `projectID` 白名单内的 `sessionID`。
4. 用配方 4 的 `loadChoices` 做一个简单的 CLI 选择菜单，创建会话后打印所选 Agent 与模型的返回字段（验证服务端实际接受了你的选择）。

下一章：[18 踩坑与排障](18-pitfalls.md) —— 症状 → 原因 → 解决。
