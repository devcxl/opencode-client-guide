# 10 目录数据：模型、Provider、Agent、命令、技能与其他

## 本章你会学会

- 如何发现某个目录下有哪些 Agent、模型、Provider、命令、技能、MCP 服务器、参考资料、Web 搜索能力
- `ModelInfo` 里哪些字段用于选型（`providerID`/`id`/`variant`、能力、上下文限制、费用、状态）
- 会话创建 / 切换模型与 Agent 时该传什么
- 项目、配置、凭据/集成等"服务器级"目录数据的读取方式
- 这些目录数据什么时候刷新（`*.updated` 事件与 `location.reload`）

> 本章所有列表接口都是**只读目录查询**，作用域规则见第 4 章（大多数是 `location: { directory }`）。

---

## 1. Agent：谁来执行

```ts
const agents = await client.agent.list({ location: { directory } })
// → { location, data: AgentInfo[] }

const build = await client.agent.get({ agentID: "build", location: { directory } })
// → { location, data: AgentInfo }
```

`AgentInfo` 字段（📦）：

```ts
{
  id: string                 // "build" / "plan" / "general" / "explore" ...
  name: string
  description?: string
  mode: "primary" | "subagent" | "all"   // 可直接对话的主 Agent / 只能被委派的子 Agent / 两者皆可
  hidden: boolean
  model?: ModelRef           // 该 Agent 默认模型
  request: ProviderRequest   // 请求附加设置（headers/body/settings 等）
  system?: string            // 系统提示相关（如果服务端暴露）
  permissions: PermissionRule[] // 权限规则集
  steps?: number
  color?: string
}
```

✅ 实测隔离服务器默认有 7 个 Agent：`build`、`general`、`explore`、`compaction`、`title`、`summary`、`plan`。其中 `build` 描述为 "The default agent. Executes tools based on configured permissions."，`general` 的 `mode` 是 `"subagent"`。

用法：

- 创建会话时 `session.create({ ..., agent: "plan" })` 可指定主 Agent；不传则由服务端选默认。
- 运行中切换：`session.switchAgent({ sessionID, agent: "build" })`。
- 做 Agent 选择器时：过滤 `mode !== "subagent"` 且 `!hidden` 的作为可选主 Agent；展示 `description` 和 `permissions` 帮用户理解能力边界。
- 子 Agent（`mode: "subagent"`）不是给用户直接开聊的，而是主 Agent 在执行过程中委派并用 `parentID` 建子会话（见第 5 章）。

---

## 2. 模型与 Provider：用哪个模型

### 2.1 查模型

```ts
const models = await client.model.list({ location: { directory } })
// → { location, data: ModelInfo[] }

// 只看聊天模型（types 过滤）
const chatModels = await client.model.list({ location: { directory }, types: ["chat"] })

const def = await client.model.default({ location: { directory } })
// → { location, data: ModelInfo | null }；没有默认模型时 data 是 null
```

`ModelInfo` 关键字段（📦，✅ 实测）：

```jsonc
{
  "id": "deepseek-v4.1-flash-free",
  "modelID": "deepseek-v4.1-flash-free",
  "providerID": "opencode",
  "canonical": "...",             // 可选，规范 Provider
  "type": "chat",                 // chat / image / video / realtime / embedding / decision / transcription / speech ...
  "family": "deepseek-flash-free",
  "name": "DeepSeek V4.1 Flash 1214 Free",
  "capabilities": { "tools": true, "input": ["text", "image"], "output": ["text"], "temperature": true },
  "variants": [],                 // 可选的变体（如 reasoning 强度等）
  "status": "active",             // active / alpha / beta / deprecated
  "enabled": true,
  "limit": { "context": 200000, "input": 160000, "output": 32000 },
  "cost": [ { "input": 0, "output": 0, "cache": { "read": 0, "write": 0 } } ], // 每百万 token 美元，按条件分组
  "time": { "released": 1760659200000 },
  "settings": { ... },            // Provider 相关设置（可能含 baseURL 等，注意不要泄漏）
  "compatibility": { "reasoningField": "reasoning_content" }
}
```

选模型时关注：

| 需求 | 看哪个字段 |
| --- | --- |
| 能不能调工具 / 能不能看图 / 能不能输出文本 | `capabilities.tools`、`capabilities.input`、`capabilities.output` |
| 上下文是否够长 | `limit.context`、`limit.input`、`limit.output` |
| 是否免费 / 成本 | `cost`（按 token 计费分组），结合 `session.usage.updated` 观察实际花费 |
| 是否可用 | `enabled === true && status !== "deprecated"`（弃用模型仍可能出现） |
| 变体（variant） | `variants` 数组；创建会话/切换时传 `{ providerID, id, variant }` |
| 工具兼容性 | `compatibility.supportsToolUpdates`（2.7.0 新增，`Array<"add" \| "remove" \| "replace">`） |

### 2.2 提交模型引用 `ModelRef`

创建会话、切换模型等原生方法都用同一种结构：

```ts
const model = { providerID: "opencode", id: "deepseek-v4.1-flash-free", variant: "default" }

await client.session.create({ location: { directory }, model })
await client.session.switchModel({ sessionID, model })
```

> 注意：原生 `session.compact` 的输入是 `{ sessionID, id?, delivery? }`，**不接受** `model`。只有 Solid 入口封装的 `data.session.compact({ sessionID, model? })` 会先帮你 `switchModel` 再发请求（见第 14 章），不要把它当成原生 API。

- `providerID` + `id` 必填，`variant` 可选。
- 注意创建会话输入的字段名是 `id`（不是 `modelID`）；从 `ModelInfo` 里取 `providerID`、`modelID`（通常和 `id` 相同；稳妥用 `model.modelID ?? model.id`）。实测 `ModelInfo` 的 `id` 与 `modelID` 相同。
- `model.default` 返回 `null` 时不要硬选；要么让用户选，要么不传 `model` 让服务端用默认规则（可能仍失败）。
- 切换模型后，会话后续 step 用新模型；事件 `session.model.selected` 和转录里的 `model-switched` 消息可做审计。

### 2.3 Provider

```ts
const providers = await client.provider.list({ location: { directory } })
// → { location, data: ProviderInfo[] }
const one = await client.provider.get({ providerID: "opencode", location: { directory } })
```

`ProviderInfo` 包含 Provider 的模型列表、配置、认证状态等（结构随版本变化较大，类型见 `ProviderInfo`）。**一般选模型用 `model.list` 就够了**；需要展示 Provider 分组、认证来源时再用 `provider.list/get`。

> ⚠️ `provider.list` / `model.list` / `config.get` 的返回里可能包含敏感配置（例如 `settings.apiKey`、baseURL）。不要原样打进前端页面或日志；只提取你需要的字段。

---

## 3. 命令与技能

### 3.1 命令 `command.list` + `session.command`

```ts
const commands = await client.command.list({ location: { directory } })
// → { location, data: CommandInfo[] }；CommandInfo = { name, description? }

// ✅ 实测隔离服务器（无用户配置）默认内置命令：init、review、goal、automation
const names = commands.data.map((c) => c.name)

// 在会话中执行命令：
await client.session.command({ sessionID, name: "review", text: "" })
```

- 命令由服务端/插件/配置提供，本质是预定义的提示模板或操作；执行后与普通 prompt 一样产生执行、事件与消息（具体是否产生 inbox 条目取决命令实现）。
- 用户自定义命令来自项目/全局配置（`commands`）或插件；不同目录的 `command.list` 可能不同（`command.updated` 事件表示目录刷新）。

### 3.2 技能 `skill.list`

```ts
const skills = await client.skill.list({ location: { directory } })
// → { location, data: SkillInfo[] }
// SkillInfo: { id, name, description?, autoinvoke?, path, content }
```

- ✅ 实测隔离服务器默认发现 3 个技能：`OpenCode`、`Report`、`Browser`（来自服务端安装的技能目录，具体的技能集合取决于你的环境/配置）。
- `content` 是技能正文（SKILL.md），用于在 UI 里预览技能；`autoinvoke` 表示是否可由模型自动激活。
- 技能可以在 prompt 里通过 `skills: [{ id, mention? }]` 显式引用；模型激活技能时会产生 `session.skill.activated` 事件和 `skill` 类型消息。
- ⚠️ `SkillLoadError` / `SkillNotFoundError` 是可能的声明错误。

---

## 4. 参考资料、Web 搜索、MCP

```ts
// 参考资料（references，项目/全局配置提供的本地或 Git 文档源）
const refs = await client.reference.list({ location: { directory } })
// → { location, data: ReferenceInfo[] }（name、path、description?、source...）

// Web 搜索
const wsProviders = await client.websearch.providers({ location: { directory } })
const result = await client.websearch.query({
  location: { directory },
  query: "opencode v2 client",
  providerID: wsProviders.data[0]?.id, // 可选；不传用默认
})
// → { location, data: { providerID, results: [{ url, title?, content?, time }] } }

// MCP 服务器与资源目录
const mcp = await client.mcp.list({ location: { directory } })
// → { location, data: McpServer[] }：{ name, status: connected/pending/disabled/failed/needsAuth..., title?, integrationID? }
const catalog = await client.mcp.resource.catalog({ location: { directory } })
// → { location, data: { resources: McpResource[], templates: McpResourceTemplate[] } }
// ✅ 实测：无 MCP 资源时 data 为 { resources: [], templates: [] }
```

- `mcp.list` 的状态字段帮助 UI 展示 MCP 连接健康度；另有 `mcp.status.changed` / `mcp.resources.changed` 事件可触发刷新（`data: { server }`）。
- MCP 的增删/连接管理在 2.7.0 里位于 `experimental.mcp.add/remove/connect/disconnect`（顶层 `mcp.add/...` 是旧别名）。客户端托管 MCP 工具（反方向）见第 15 章。
- Web 搜索是否可用取决于配置与 Provider；⚠️ 本指南未在真实外部搜索 Provider 上实测 `websearch.query`，请按类型调用并处理 `ProviderNotFoundError` 等错误。

---

## 5. 项目、配置与服务器级目录

### 5.1 项目 `project.list` / `project.update`

```ts
const projects = await client.project.list() // → Project[]（✅ 实测是数组，不是 { data } 包裹）
const project = projects[0]
// { id, canonical, vcs?, name?, icon?, commands?, time: { created, updated, active }, sandboxes: [] }

await client.project.update({ projectID: project.id, name: "我的项目", commands: { start: "npm run dev" } })
```

- `project.list({ archived? })` 可选参数；项目级持久权限用 `projectID`（第 9 章）。
- 修改 `name/icon/commands/canonical` 等字段会发 `project.updated` 事件。
- ✅ 实测 `project.list()` 返回带 `canonical`、`vcs: "git"`、`time.active`（最近使用时间）等。

### 5.2 配置 `config.get` / `config.shells` / `config.update`

```ts
const entries = await client.config.get({ location: { directory } })
// → ConfigEntry[]（✅ 实测是数组；元素可能是 { type: "document", path?, info } 或目录项）
// entry.info 里是配置文档：shell、model、default_agent、agents、commands、instructions、permissions...

const shells = await client.config.shells()
// → ConfigShellOption[]（✅ 实测包含 /bin/sh、/bin/bash、/bin/zsh 等可选 shell 及 acceptable 标志）
```

- 配置文档只读，用于 UI 展示"当前生效配置来源"；修改配置主要走 `experimental.config.update({ shell?, agents? })`（实验性，仅支持部分字段）或直接改配置文件后 `location.reload()`。
- 配置中可能有密钥（例如 Provider apiKey），**不要整体透传给浏览器**。
- 事件 `config.updated` 表示配置变化，收到后可重新拉取。

### 5.3 凭据与集成（敏感，简略）

- 集成：`client.integration.list/get`、`connect.key/external`、`oauth.connect/status/complete/cancel`、`command.connect/status/cancel` 等——用于把第三方服务（GitHub、OAuth 应用等）接入 OpenCode。
- 凭据：`client.credential.list/create/update/activate/remove`——管理集成的密钥/OAuth 凭据。`CredentialCreateInput.value` 支持 `oauth` / `key` / `external` 三种。
- 这些 API 涉及真实密钥：只应在受信后端使用；不要在前端暴露；本指南未展开实测，使用前请阅读对应 Input/Output 类型（`CredentialCreateInput` 等）并遵循最小权限原则。

### 5.4 其他目录/状态

| API | 用途 |
| --- | --- |
| `client.plugin.list/check/gui/update` | 插件清单、检查、GUI bundle、更新 |
| `client.integration.*` | 集成连接管理（见上） |
| `client.debug.heapDump`、`client.debug.location.list/evict` | 调试：堆转储、查看/清理 Location 缓存（`debug.location.list` 返回 Location 列表） |
| `client.usage.limits` / `experimental.usage.limits` | 用量限额信息（`UsageLimitsInfo | null`） |
| `client.experimental.flag.get` | 特性开关映射 `Record<string, boolean>` |
| `client.experimental.migration.v1.status` | V1 数据迁移状态 |

---

## 6. 目录什么时候刷新？

目录数据（Agent、模型、Provider、命令、技能、MCP、配置……）由服务端根据当前 Location 的配置/插件/环境构建，可能缓存。

| 触发 | 你会看到 |
| --- | --- |
| 会话内切换模型/Agent | `session.model.selected` / `session.agent.selected` |
| 服务端配置/模型目录变化 | `config.updated`、`model.updated`、`provider.updated`、`agent.updated`、`command.updated`、`skill.updated`、`mcp.status.changed`、`mcp.resources.changed` 等 |
| 手动修改项目配置后 | 调 `location.reload()` 或重新 `agent.list`/`model.list`；必要时先 `location.reload()`（⚠️ 效果按版本验证） |

```ts
// 一个简单的"模型目录"刷新策略
// 注意：不要把 "server.connected" 写进 types —— 类型上被排除，且它总是自动投递
for await (const event of client.event.subscribe({
  types: ["model.updated", "provider.updated", "config.updated"],
  signal,
})) {
  if (event.type === "server.connected") continue // 连接/重连标记（总是会来）
  models = (await client.model.list({ location: { directory } })).data
  renderModelPicker(models)
}
```

---

## 7. 练习

1. 写一个 `pickModel(client, location, prefer)`：优先选 `name/id` 包含 `prefer`、`enabled && status === "active"` 且 `capabilities.tools` 为 true 的聊天模型；没有则回退 `model.default`。
2. 列出当前目录的主 Agent（`mode !== "subagent" && !hidden`）和子 Agent，并在创建会话时指定一个主 Agent。
3. 在隔离环境里调用 `command.list`、`skill.list`、`mcp.list`、`reference.list`，记录默认返回，思考哪些会随项目配置变化而变化。
4. 为什么不应该把 `provider.list` 或 `config.get` 的原始返回直接发送到浏览器？请指出至少两个可能含敏感信息的字段路径。

参考：1. 结合 `capabilities.tools`、`enabled`、`status`、`limit.context` 过滤；`model.default` 可能为 `null`。4. `provider.data[].settings` 里的 `apiKey`/`baseURL`、`config` 文档里的 Provider 配置/headers 等；应按需裁剪字段。

下一章：[11 文件、VCS、Shell 与 PTY](11-files-vcs-shell-pty.md) —— 在 Location 里真正动手干活。
