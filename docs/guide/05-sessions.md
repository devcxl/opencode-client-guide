# 05 会话：Session 的完整生命周期

## 本章你会学会

- 一个 `SessionInfo` 里每个字段是什么意思
- 创建会话时可以指定什么：目录、标题、模型、Agent、权限、metadata、父会话
- 列表、搜索、翻页、归档、更新、Fork、删除的正确用法（含实测细节）
- 会话级切换模型 / Agent / 移动目录
- 会话转录 `message.list`、上下文 `session.context`、文件差异 `session.diff`、回滚 `revert` 各管什么
- 哪些会话操作会发什么事件

---

## 1. `SessionInfo` 字段导游

✅ 实测返回（创建后）：

```jsonc
{
  "id": "ses_d7992e7bdffeHBa6g9ErHSHwBg",
  "projectID": "d8f712dfdd6fa7ef374a69821985c73851ea5b1d",
  "model": { "id": "deepseek-v4.1-flash-free", "providerID": "opencode", "variant": "default" },
  "cost": 0,
  "tokens": { "input": 0, "output": 0, "reasoning": 0, "cache": { "read": 0, "write": 0 } },
  "time": { "created": 1797551626309, "updated": 1797551626309 },
  "title": "guide demo",
  "location": { "directory": "/tmp/opencode/guide-lab/project" }
}
```

完整类型（📦）：

| 字段 | 含义 | 备注 |
| --- | --- | --- |
| `id` | 会话 ID，形如 `ses_...` | 所有会话级 API 的主键 |
| `parentID?` | 父会话 ID（子会话 / subagent 场景） | 普通创建为空；Fork 后**不是**通过 parentID 关联，见 `fork` |
| `fork?` | Fork 来源 `{ sessionID, boundary: { type: "before" \| "through", messageID } }` | ✅ 实测 fork 出来的会话 `parentID` 是 `undefined`，关系在 `fork` 字段 |
| `projectID` | 所属项目 | 用于 worktree / permission.saved 等 |
| `agent?` | 当前 Agent ID（如 `build`） | 创建时可指定，未指定则由服务端选择 |
| `model?` | 当前模型 `{ providerID, id, variant? }` | 创建时可指定 |
| `cost` / `tokens` | 会话累计花费 / token 用量 | 每次 step 结束后更新，并触发 `session.usage.updated` |
| `outcome?` | 最近一次执行的结局：`succeeded \| failed \| interrupted` | 执行后出现；✅ 实测中断后为 `"interrupted"` |
| `time` | `created/updated` 以及可选的 `busy/idle/viewed/archived` | 归档时间在 `time.archived` |
| `title?` | 标题 | 不传时服务端可能根据对话自动生成（实测首轮后改变了标题） |
| `subpath?` | 相对子路径 | 会话位于某 Location 子路径时 |
| `metadata?` | 自定义 JSON 元数据 | 你放业务关联 ID 的地方 |
| `permissions?` | 会话级权限规则集 | `{ action, resource, effect }[]` |
| `revert?` | 当前暂存的回滚点 | `{ messageID, partID?, snapshot?, files? }` |
| `location` | 会话所属 Location | `{ directory, workspaceID? }` |

---

## 2. 创建会话 `session.create`

```ts
const session = await client.session.create({
  location: { directory: "/repo" },       // 必填（在 location 内）；强烈建议永远显式传
  title: "重构订单模块",                    // 可选；不传服务端可自动生成
  model: { providerID: "opencode", id: "deepseek-v4.1-flash-free", variant: "default" }, // 可选
  agent: "build",                         // 可选
  metadata: { ticketID: "JIRA-123" },     // 可选，自定义 JSON
  permissions: [{ action: "read", resource: "*.env", effect: "ask" }], // 可选，会话级权限
  parentID: null,                         // 可选，创建子会话时传父会话 ID
  id: null,                               // 可选，自定义会话 ID（需要服务端格式校验通过）
})
```

输入类型（📦 `SessionCreateInput`）：`id? | parentID? | title? | agent? | model? | location? | metadata? | permissions?`。

建议：

- **模型选择**：不确定可用模型时，先 `const def = await client.model.default({ location })` 或 `client.model.list({ location })`，再传 `{ providerID, id, variant? }`。不传则按服务端默认模型。
- **`metadata` 是放业务关联的好地方**：例如工单号、外部用户 ID；之后用 `session.update({ sessionID, metadata })` 更新。✅ 实测从无 metadata 的会话更新为 `{ guide: true }` 后，`session.get` 返回 `{ guide: true }`；**与已有 metadata 的合并/覆盖语义本指南未验证**，若依赖保留旧键，请先写测试或每轮传完整对象。
- **`id` 自定义**：服务端用 Schema 校验格式（例如必须符合会话 ID 规则），普通业务不需要自定义，交给服务端生成即可。
- 事件：创建成功会发 `session.created`（含 sessionID、projectID、location、title、model 等）。

---

## 3. 列表、搜索、翻页与归档

```ts
const query = {
  directory: "/repo",     // 顶层 directory，不是 location
  limit: 20,
  order: "desc",          // 实测按更新时间倒序
  search: "demo",         // ✅ 实测按标题模糊搜索
  archived: undefined,    // 不传 = 不按归档过滤（实测归档会话仍会出现在结果里！）
} as const

const page = await client.session.list(query)

// 翻下一页：cursor 是不透明字符串，原样传回，并保持其它查询条件完全一致（直接复用 query）
if (page.cursor.next) {
  const next = await client.session.list({ ...query, cursor: page.cursor.next })
}
```

`SessionListInput` 支持的筛选（📦）：`limit`、`order: "asc" | "desc"`、`search`、`parentID`（`string | null`）、`archived`、`directory`、`project`、`subpath`、`cursor`。

> ⚠️ **实测坑：归档筛选**
> 把一个会话 `archived: true` 后：
> - `session.list({ directory, archived: true })` 能查到它；
> - `session.list({ directory })`（不传 archived）**仍然包含它**；
> - 所以"排除已归档"需要自己在客户端按 `session.time.archived == null` 过滤（以你使用的服务端版本为准，建议写测试固定行为）。
>
> 恢复归档：`session.update({ sessionID, archived: false })`；对应事件 `session.archived` / `session.unarchived`。

### 当前正在跑的会话

```ts
const active = await client.session.active()
// ✅ 实测返回：{ "ses_xxx": { "type": "running" } }；空闲时是 {}
```

`session.list` 的 `cursor` 结构：`{ previous?: string | null, next?: string | null }`。

---

## 4. 读取、更新与变更

```ts
const current = await client.session.get({ sessionID })

await client.session.update({
  sessionID,
  title: "新标题",
  metadata: { guide: true },
  archived: false,
  // permissions?: PermissionRuleset 也可以更新
})

await client.session.switchAgent({ sessionID, agent: "plan" })
await client.session.switchModel({ sessionID, model: { providerID: "opencode", id: "deepseek-v4.1-flash-free" } })
await client.session.move({ sessionID, directory: "/another/dir", delivery: "queue" })
```

- `switchAgent` / `switchModel` 是**切换会话后续执行使用的默认**，不会中断当前正在进行的执行（如需影响进行中的执行，语义请按版本验证）；会分别发 `session.agent.selected` / `session.model.selected` 事件，并在转录里留下 `agent-switched` / `model-switched` 类型消息。
- `session.move` 把会话迁到新目录；产生 `session.location-switched` 消息与 `session.moved` 事件。
- 归档 / 取消归档 / 重命名 / 删除各自有对应事件（`session.archived`、`session.unarchived`、`session.renamed`、`session.deleted`）。

---

## 5. Fork 与删除

```ts
// 完整复制（through 最后一条消息）
const copy = await client.session.fork({ sessionID })
// 在某个消息之前切一份（before）
const before = await client.session.fork({ sessionID, before: messageID })
```

✅ 实测行为：

- 对**空会话** Fork 会失败：`InvalidRequestError`，`kind: "empty_session"`，消息 `Cannot fork empty session: ...`。
- 有消息的会话 Fork 成功：

  ```jsonc
  // fork 完整会话
  {
    "id": "ses_...",
    "title": "Reading .env for DEMO_VALUE (fork #1)",
    "fork": {
      "sessionID": "ses_原始会话",
      "boundary": { "type": "through", "messageID": "msg_最后一条消息" }
    }
  }
  // fork before 某条用户消息
  {
    "fork": {
      "sessionID": "ses_原始会话",
      "boundary": { "type": "before", "messageID": "msg_该用户消息" }
    }
  }
  ```

- `before` 指向第一条用户消息时，新会话转录为空（实测 `message.list` 返回 `[]`）。
- Fork 会产生 `session.forked` 事件（📦 data 字段：`sessionID`、`parentID`、`boundary`、可选 `instructions`/`instructionEntries`）。⚠️ 我们未在实测中订阅该事件来确认 `sessionID` 指的是新会话还是原会话，做审计时请以事件实际值为准。

删除：

```ts
await client.session.remove({ sessionID })
```

- 成功返回 `undefined`（204）。是**硬删除**，谨慎在 UI 里加确认；服务端会发 `session.deleted` 事件。
- 删除一个不存在/已删除的会话行为请按版本测试（通常会得到 `SessionNotFoundError` 或幂等成功，不要假设）。

---

## 6. 会话里的"读"操作：消息、上下文、差异、回滚

### 6.1 转录：`message.list` / `session.message.get`

```ts
const page = await client.message.list({ sessionID, order: "asc", limit: 50 })
const one = await client.session.message.get({ sessionID, messageID: "msg_..." })
```

- 详细内容在[第 8 章](08-messages.md)。
- ✅ 实测默认顺序是**最新在前**（desc）；`order: "asc"` 是最旧在前。UI 通常用 asc 展示，或用 desc 拿最新一条。
- `limit` 不传时用服务端默认页大小；`cursor` 用于翻页。
- `type` 可筛选消息类型（如只要 `"assistant"`）。

### 6.2 上下文：`session.context`

```ts
const contextMessages = await client.session.context({ sessionID })
```

返回"当前对模型有效的上下文消息数组"（📦 `SessionMessageInfo[]`）。✅ 实测对普通会话返回 `[user, assistant, assistant, idle]`，与转录一致；存在 compaction / revert 时它可能不等于完整转录（以服务端语义为准）。做"发给模型的上下文预览"用它，做聊天记录展示用 `message.list`。

### 6.3 文件差异：`session.diff`

```ts
const diffs = await client.session.diff({ sessionID, from: undefined, to: undefined, context: 3 })
// FileDiffInfo[]: { file, patch, additions, deletions, status: "added"|"deleted"|"modified", more? }
```

`from` / `to` 可传消息 ID 限定两消息之间的变更；`context` 是补丁上下文行数。✅ 实测普通无文件改动会话返回 `[]`；`vcs.diff` 是工作区相对 VCS 的差异，注意区别（第 11 章）。

### 6.4 回滚：`session.revert.stage / clear / commit`

```ts
await client.session.revert.stage({ sessionID, messageID, files: true }) // 暂存回滚点，返回 SessionRevert
await client.session.revert.clear({ sessionID })                          // 放弃暂存
await client.session.revert.commit({ sessionID })                         // 提交回滚
```

语义（📦 类型 + 事件）：`stage` 把回滚标记写到会话的 `revert` 字段并发 `session.revert.staged`；`commit` 真正执行回滚并发 `session.revert.committed`（data 里有 `to` 消息 ID）；`clear` 清除暂存并发 `session.revert.cleared`。`files: true` 表示连同文件变更一起回滚（依赖会话快照，需要服务端开启/支持 snapshots）。⚠️ 这是破坏性操作，本指南未在实测中覆盖全部副作用，生产前请在测试项目验证文件恢复、消息截断与后续 `message.list` 的表现。

---

## 7. 其余会话方法速查

这些在特定场景有用，放在这里方便查阅（完整签名见[附录 A](../reference/api-map.md)）：

| 方法 | 作用（根据类型与官方契约） | 注意 |
| --- | --- | --- |
| `session.prompt(input)` | 投递用户输入到收件箱 | 第 6 章核心 |
| `session.command(input)` | 执行命令（`{ sessionID, name, text, ... }`） | 命令来自 `command.list`；`text` 是参数文本 |
| `session.synthetic(input)` | 注入合成输入（`type: synthetic`，不当作真实用户消息） | 返回 `SessionInboxSynthetic`，属于实验/内部用法较多，慎用 |
| `session.shell(input)` | 在会话上下文挂一个后台 Shell 任务（`command`） | ✅ 实测立即返回，生成 `type: "shell"` 消息与 `session.shell.started/ended` 事件，见第 11 章 |
| `session.compact(input)` | 触发上下文压缩（`{ sessionID, id?, delivery? }`） | 返回 `SessionInboxCompaction`；产生 compaction 事件和 `type: "compaction"` 消息 |
| `session.interrupt(input)` | 中断当前执行（`{ sessionID, resume? }`） | ✅ 实测返回 `{ interrupted: true }`，详见第 6 章 |
| `session.generate(input)` | 同步一次性生成 `{ sessionID, prompt }` → `{ text, tokens, cost }` | ✅ 实测本次调用**未在会话转录中留下消息**（`message.list` 为空），见第 6 章 |
| `session.inbox.list/cancel/update` | 查/取消/修改未投递输入及其 delivery | ✅ 实测，见第 6 章 |
| `session.environment(input)` | 设置/读取会话环境相关（具体字段见 Input 类型） | 低频，按需查类型 |
| `session.view(input)` | 标记会话已被查看（更新 `time.viewed`） | 发 `session.viewed` 事件 |
| `session.background(input)` | 把会话执行转入后台/相关控制 | 低频，按需查类型 |
| `session.log(input)` | 事件日志流（异步迭代） | 已移到 `experimental.session.log` |
| `session.stats/import/export` | 统计 / 导入导出会话 | 已移到 `experimental.session.*`，见第 16 章 |

---

## 8. 会话生命周期与事件对照

```mermaid
stateDiagram-v2
    state "创建" as Created
    state "空闲" as Idle
    state "执行中" as Running
    state "等待人工" as Waiting
    state "已归档" as Archived
    state "已删除" as Removed

    [*] --> Created
    Created --> Idle: 无输入
    Created --> Running: prompt 入队并立即开始
    Idle --> Running: prompt / command / shell / compact
    Running --> Running: step 边界投递 steer / 继续 step
    Running --> Waiting: permission.asked / form
    Waiting --> Running: permission.reply / form.reply
    Running --> Idle: execution.succeeded / failed
    Running --> Idle: interrupt -> execution.interrupted
    Idle --> Archived: update archived=true
    Archived --> Idle: update archived=false
    Idle --> Removed: session.remove
    Archived --> Removed: session.remove
```

| 动作 | 事件 |
| --- | --- |
| 创建 | `session.created` |
| 重命名 / 改 metadata / 改权限 | `session.renamed` / `session.metadata.updated` / `session.permissions` |
| 切 Agent / 切模型 | `session.agent.selected` / `session.model.selected` |
| 移动 | `session.moved` |
| 查看 | `session.viewed` |
| 归档 / 取消 | `session.archived` / `session.unarchived` |
| Fork | `session.forked` |
| 删除 | `session.deleted` |
| 用量更新 | `session.usage.updated` |
| 执行与步骤 | 见第 6、7 章 |
| 权限 / 表单 / Shell / 压缩 / 回滚 | 见对应章节 |

---

## 9. 自测 / 练习

1. 写一个函数 `ensureSession(client, directory, metadata)`：如果 `metadata.ticketID` 已存在对应会话就复用，否则创建。提示：`session.list({ directory })` 返回的是分页对象，要遍历 `data` 并按 `metadata` 匹配。
2. 创建一个会话，`prompt` 一句"你好"，结束后用 `session.fork` 做一份完整副本和一份 `before` 第一条消息的副本；观察三者的 `fork.boundary`、标题和消息数量差异。
3. 把会话归档后，分别调用带 `archived: true` 和不带 `archived` 的 `session.list`，解释结果并写出"只显示未归档"的过滤代码。
4. `session.context` 和 `message.list` 你会在什么场景分别使用？Fork 出来的会话与原会话是什么关系字段？

参考：1. 用 `metadata.ticketID` 比较；注意分页。2. 完整副本 `boundary.type = "through"`，before 副本 `type = "before"`，标题可能带 `(fork #n)`；before 第一条消息的副本可能为空。3. 不传 archived 仍包含归档；过滤 `s.time.archived == null`。4. 展示聊天记录用 `message.list`，预览模型上下文用 `session.context`；Fork 关系在 `fork` 字段（`fork.sessionID` + `boundary`），不是 `parentID`。

下一章：[06 发送消息与执行](06-prompt-and-execution.md) —— 全书最核心的一章。
