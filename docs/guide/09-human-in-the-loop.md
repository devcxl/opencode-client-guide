# 09 人在回路：权限（Permission）与表单（Form）

## 本章你会学会

- OpenCode 的权限模型：`action`、`resource`、`effect`（allow / ask / deny）以及"会话级规则"和"项目级已保存规则"
- 一次工具审批的完整流程（订阅 → 收到 `permission.asked` → `permission.list` → `permission.reply` → 工具继续/失败）
- `once` / `always` / `reject` 的区别，`always` 保存了什么，怎么查看和撤销已保存规则
- 如何主动发起权限请求（`permission.create`）以及它为什么是异步的
- 表单（Form）：什么场景用表单而不是权限？字段定义、conditional `when`、回复、取消、事件
- 审批/表单处理的安全与并发注意事项

---

## 1. 两种"停下来等人"的机制

| 机制 | 回答什么 | 典型触发 | 数据结构 | 结果 |
| --- | --- | --- | --- | --- |
| **Permission（权限）** | "这个工具能不能用这个资源？" —— 是/否/以后总是 | Agent 调用工具（如 `read` 读 `.env`）前，按权限规则算出来是 `ask` | `{ id, sessionID, action, resources[], save?, metadata?, source?, message? }` | `permission.reply({ decision: "once" \| "always" \| "reject", message? })` |
| **Form（表单）** | "请给我一组结构化输入" | 工具/插件/服务端需要多字段信息（选择环境、输入参数、确认开关） | `{ id, sessionID, title, fields[], metadata? }` | `session.form.reply({ answer: { key: value } })` 或 `session.form.cancel(...)` |

- **权限**是执行路径上的门禁：不回复，Agent 的工具调用就卡在那里，执行不结束。
- **表单**是数据收集：可以独立于执行存在（`session.form.create` 主动创建），也可以被工具等待；不回复通常不会自动阻塞模型（是否等待取决于创建方），但 UI 应该让用户能处理。
- 两者都会在服务端广播事件：权限用 `permission.asked` / `permission.replied`，表单用 `form.created` / `form.replied` / `form.cancelled`。

---

## 2. 权限模型

### 2.1 规则结构

权限规则集是数组：

```ts
type PermissionRule = {
  action: string    // 例如 "read"、"edit"、"shell"、"*"
  resource: string  // 例如 "*.env"、"*"、具体路径
  effect: "allow" | "ask" | "deny"
}
```

- 规则可以来自：服务端/项目配置（默认 Agent 的 `permissions`）、会话创建时的 `permissions`、`session.update({ permissions })`；已保存的"总是允许"规则存在项目级（`permission.saved.*`）。
- 实测 `agent.list` 返回的 `build` Agent 默认规则片段（节选）：

  ```jsonc
  "permissions": [
    { "action": "*", "resource": "*", "effect": "allow" },
    { "action": "read", "resource": "*.env", "effect": "ask" },
    { "action": "read", "resource": "*.env.*", "effect": "ask" },
    { "action": "read", "resource": "*.env.example", "effect": "allow" },
    ...
  ]
  ```

  这就是为什么我们让模型读 `.env` 时会弹出 `permission.asked`（`action: "read"`, `resources: [".env"]`）。

### 2.2 权限请求对象

`PermissionRequest`（`permission.list` / `permission.get` / `permission.request.list` 的元素，也是 `permission.asked` 的 `data`）：

```ts
type PermissionRequest = {
  id: string                  // per_...
  sessionID: string
  action: string              // "read" ...
  resources: string[]         // [".env"]；一次请求可涉及多个资源
  save?: string[]             // 回复 "always" 时可保存的资源模式，例如 ["*"]
  metadata?: Record<string, JsonValue>
  source?: { type: "tool"; messageID: string; id: string } // 来自哪条 assistant 消息的哪个工具调用
  message?: string
}
```

✅ 实测 `permission.asked` 的 `data`：

```json
{
  "id": "per_286727a61001UMjUaonwBL0rUz",
  "sessionID": "ses_d798d8fe5ffenHjAv0L99PtRBD",
  "action": "read",
  "resources": [".env"],
  "save": ["*"],
  "source": { "type": "tool", "messageID": "msg_2867270c6001Ru3GblBQA5zUpG", "id": "call_5435fb591c0941549adb81d6" }
}
```

---

## 3. 一次工具审批的完整流程（实测）

### 3.1 时序

```mermaid
sequenceDiagram
    autonumber
    participant App as 客户端
    participant Bus as SSE 事件流
    participant Server as 服务器执行引擎
    participant Tool as 工具（read）

    App->>Bus: 先订阅（types 包含 permission.asked）
    App->>Server: session.prompt("读 .env")
    Server-->>Bus: session.execution.started
    Server-->>Bus: session.step.started
    Server-->>Bus: session.tool.input.started / called
    Server-->>Bus: permission.asked {id, action:"read", resources:[".env"], save:["*"]}
    Note over Server,Tool: 工具执行暂停，等待决定
    App->>Server: permission.list({ sessionID }) → 待处理列表
    App->>Server: permission.reply({ sessionID, requestID, decision: "once" })
    Server-->>Bus: permission.replied {reply:"once"}
    Server->>Tool: 执行 read(".env")
    Tool-->>Server: 文件内容
    Server-->>Bus: session.tool.success
    Server-->>Bus: session.step.ended (finish:"tool-calls")
    Server-->>Bus: 下一 step ... → session.execution.succeeded
```

### 3.2 代码

```ts
// 前提：已经订阅事件；targetSessionID 是"你要处理的会话"（事件流是共享的，会收到别的会话的请求）
if (event.type === "permission.asked" && event.data.sessionID === targetSessionID) {
  const request = event.data
  const { id, sessionID, action, resources, save, message } = request

  // 可选：再查一次该会话所有待处理权限（适合 UI 展示列表/并发多个请求）
  const pending = await client.permission.list({ sessionID })
  console.log(pending.map((p) => ({ id: p.id, action: p.action, resources: p.resources })))

  // 真实产品必须由用户或有据可查的策略给出决定（默认人工确认；自动同意策略见第 17 章）
  const decision = await askUser({ action, resources, save, message }) // "once" | "always" | "reject" | 尚未决定

  // 还没有决定就什么都不做：请求保持 pending，等用户之后回复（不要自动回复 once！）
  if (decision === "once" || decision === "always" || decision === "reject") {
    await client.permission.reply({
      sessionID,
      requestID: id,
      decision,
      message: decision === "reject" ? "用户拒绝了该操作" : undefined,
    })
  }
}
```

其他读取/查询方法：

```ts
await client.permission.list({ sessionID })      // 该会话当前待处理（✅ 实测）
await client.permission.get({ sessionID, requestID }) // 单个待处理详情
await client.permission.request.list({ location: { directory } }) // 该 Location 下所有待处理（✅ 实测）
```

✅ 实测 `permission.reply` 成功返回 `undefined`（204），随后事件流收到 `permission.replied`：

```json
{ "sessionID": "ses_...", "requestID": "per_...", "reply": "once" }
```

之后工具继续执行，事件流出现 `session.tool.success`，最终 `session.execution.succeeded`。

### 3.3 `decision` 的三种取值

| decision | 效果（✅ 实测 / 📦 类型） | 后续 |
| --- | --- | --- |
| `"once"` | 只允许这一次请求 | 工具执行；规则不保存 |
| `"always"` | 允许，并把请求里的 `save` 模式保存为项目的已保存权限规则 | ✅ 实测：对 `read .env` 选 `always` 后，`permission.saved.list({ projectID })` 出现 `{ action: "read", resource: "*" }`（因为请求的 `save: ["*"]`） |
| `"reject"` | 拒绝；工具调用会失败/返回错误给模型 | 事件 `permission.replied { reply: "reject" }`；assistant 的工具状态变成 `error` 或模型收到拒绝并调整回答；可选 `message` 说明原因 |

> ⚠️ `"always"` 可能保存比你想的更宽的规则！上例请求里 `save: ["*"]`，点"总是允许"保存的是 `read:*`（所有路径），不是只允许 `.env`。UI 上展示 `save` 字段并在保存前提示用户。

### 3.4 查看、修改、撤销已保存规则

```ts
const projectID = session.projectID
const saved = await client.permission.saved.list({ projectID })
// [{ id: "psv_...", projectID, action: "read", resource: "*", time: { created, updated } }]

await client.permission.saved.update({ id: saved[0].id, action: "read", resource: "*.env" }) // 修改
await client.permission.saved.remove({ id: saved[0].id })                                  // 撤销
```

（✅ 实测 `saved.list` 与 `saved.remove` 生效；`saved.update` 为类型签名，未单独实测字段变更边界。）

### 3.5 主动发起权限请求：`permission.create`

不只有工具会请求权限；你也可以用 API 发起一个：

```ts
const res = await client.permission.create({
  sessionID,
  action: "read",
  resources: [".env"],
  metadata: { demo: true },
})
// ✅ 实测：立即返回 { id: "per_...", effect: "ask" }（5ms，不阻塞）
// 事件流异步收到 permission.asked；随后可 permission.reply(...)
```

- 返回的 `effect` 是服务端按规则评估的结果：可能是 `"allow"`（直接允许，不产生等待？）、`"deny"` 或 `"ask"`（产生 asked 事件等人回复）。实测在默认 build Agent 下对 `read .env` 得到 `"ask"`，随后收到 `permission.asked`；`permission.request.list({ location })` 能看到待处理，回复后消失。
- 你可以在输入里传 `save`（允许 `always` 时保存的模式）、`metadata`、`source`（指向 `{ type: "tool", messageID, id }`）、`agent`。实测手动创建时没有 `save` 字段，因此即使回复 `always` 也不会生成已保存规则（📦 逻辑：以请求携带的 `save` 为准）。
- 对 `permission.create` 的 `effect` 语义（`allow`/`deny` 时是否真的还会触发等待）建议在自己的服务端版本上验证后再用于强约束场景。

---

## 4. 表单（Form）：收集结构化输入

### 4.1 字段类型（📦 `FormField`）

| `type` | 关键属性 | 值类型（回复时） |
| --- | --- | --- |
| `"string"` | `format?`（email/uri/date/date-time）、`minLength?`、`maxLength?`、`pattern?`、`placeholder?`、`default?`、`options?`（给了 options 就是下拉/单选）、`custom?` | `string` |
| `"number"` | `minimum?`、`maximum?`、`default?`（支持 `"Infinity"` 等特殊值） | `number` |
| `"integer"` | 同上 | `number`（整数） |
| `"boolean"` | `default?` | `boolean` |
| `"multiselect"` | `options`（必填）、`minItems?`、`maxItems?`、`default?`、`custom?` | `string[]` |
| `"external"` | `url`（外部组件） | 外部处理（取决于实现） |

所有字段共有：`key`（答案的键）、`title?`、`description?`、`required?`、`hidden?`、`when?`（条件显示：`{ key, op: "eq" \| "neq", value }[]`）。

> 没有 `"select"` 这个 type：下拉选择用 `type: "string"` + `options: [{ value, label, description? }]`（✅ 实测：误用 `"select"` 会得到 `InvalidRequestError: Expected Form.Field`）。

### 4.2 创建、查询、回复、取消（实测）

```ts
const form = await client.session.form.create({
  sessionID,
  title: "Deploy target",
  fields: [
    {
      key: "env", type: "string", title: "Environment", required: true,
      options: [
        { value: "staging", label: "Staging" },
        { value: "prod", label: "Production" },
      ],
    },
    { key: "confirm", type: "boolean", title: "Confirm deploy", required: true },
  ],
})
// ✅ 返回 FormInfo（id: "frm_..."），并异步广播 form.created { form }

const list = await client.session.form.list({ sessionID })  // FormInfo[]；✅ 实测含新建表单
const detail = await client.session.form.get({ sessionID, formID: form.id })
// ✅ { ...form, state: { status: "pending" } }

await client.session.form.reply({
  sessionID,
  formID: form.id,
  answer: { env: "staging", confirm: true }, // 键对应字段 key，值类型对应上面表格
})
// ✅ 事件 form.replied { id, sessionID, answer }

const form2 = await client.session.form.create({
  sessionID,
  title: "Second",
  fields: [{ key: "name", type: "string", title: "Name" }],
})
await client.session.form.cancel({ sessionID, formID: form2.id, message: "not needed" })
// ✅ 事件 form.cancelled { id, sessionID }
```

- 全局待处理表单（跨会话，Location 级）：`client.form.list({ location: { directory } })`，返回 `{ location, data: FormInfo[] }`。
- 表单处理失败时的声明错误（第 3 章守卫）：`FormNotFoundError`、`FormInvalidAnswerError`（必填缺失/类型不对等）、`FormAlreadySettledError`（已回复/已取消后再次操作）。生产 UI 应对"已被别处处理"做幂等处理。
- 字段条件 `when` 简单示意：`{ key: "advanced", type: "boolean" }, { key: "endpoint", type: "string", when: [{ key: "advanced", op: "eq", value: true }] }` —— 只有 `advanced` 为 true 时显示/校验 `endpoint`。

### 4.3 权限 vs 表单，怎么选？

| 需求 | 选 Permission | 选 Form |
| --- | --- | --- |
| 同意/拒绝某个工具对某个资源的操作 | ✅ | ❌ |
| 收集 2 个以上字段（如环境 + 分支 + 确认） | ❌ | ✅ |
| 给用户展示可选项/校验（数字范围、多选、格式） | ❌ | ✅ |
| 临时放行一次或永久保存规则 | ✅ | ❌ |
| 与模型执行强绑定（不答就不跑） | ✅（自动阻塞工具） | 取决于创建方是否等待结果 |

---

## 5. 安全与实现建议

- **永远先订阅再触发**：`permission.asked` 和 `form.created` 都不会重放；进入会话或重连后，先用 `permission.list` / `session.form.list` / `form.list` 拉取待处理项补齐 UI。
- **不要盲目自动同意**：`examples/stream-chat.mjs` 默认在终端交互式询问（非交互环境默认拒绝），只有显式设置 `OPENCODE_AUTO_APPROVE=1` 才会对该会话的请求自动回复 `once`；真实产品应根据 `action`、`resources`、`save` 决定（默认人工确认），拒绝时给出 `message`。
- **回复前确认会话**：事件流是共享的，`permission.asked` 可能来自别的会话；先判断 `event.data.sessionID === targetSessionID` 再处理。
- **`always` 保存前展示要保存的模式**：把 `save` 字段（如 `["*"]`）显示给用户；保存后可用 `permission.saved.list` 查看、`remove` 撤销。
- **防止重复回复**：用户可能在两个窗口同时点；处理 `PermissionNotFoundError` / `FormAlreadySettledError` 并刷新列表。
- **并发多个请求**：一次执行可能产生多个工具调用和多个权限/表单请求；用 `id` 维护 pending map，不要假设只有一个。
- **超时策略**：如果用户不回复，执行会一直挂着；可以由 UI 在超时后 `reject` 权限或 `cancel` 表单（表单取消是否解除工具等待取决于创建方）。
- **权限 `source` 可以定位到消息和工具调用**：用 `source.messageID` / `source.id` 关联到 assistant 的工具块，在 UI 中高亮是哪个工具在请求什么。

---

## 6. 练习

1. 创建一个会话，让模型用 `read` 读取一个受保护文件（如 `.env`）；订阅事件，分别用 `once`、`always`、`reject` 各跑一次，比较 `permission.saved.list` 的变化和最终转录中工具块的状态。
2. 写一个 `pendingApprovals(client, sessionID)` 函数，把 `permission.list` 和 `session.form.list` 合并成一个待办数组，每项带 `kind: "permission" | "form"`。
3. 用 `session.form.create` 创建一个含条件字段（`when`）的表单，尝试提交不满足 required 的答案，捕获并打印 `FormInvalidAnswerError`；修正后再次提交。
4. 解释为什么 `permission.create` 返回 `effect: "ask"` 却不会阻塞 HTTP 调用；用户回复的入口是什么？

下一章：[10 模型、Agent 与目录数据](10-catalog-models-agents-commands.md) —— 怎么知道有哪些模型、Agent、命令、技能可用。
