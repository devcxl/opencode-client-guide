# 16 实验性与长尾 API 速览

## 本章你会学会

- 2.7.0 里还有哪些能力：生成（文本/图片/语音/转写/视频/决策）、实时语音、集成与凭据、Blob/媒体、自动化、Artifacts、任务、设备、推送、Space、上下文用量/会话资源、side threads、配额、特性开关等
- 每个能力解决什么问题、入口路径、主要方法、适用范围
- 为什么它们大多在 `experimental.*` 下，以及如何安全地使用实验性接口
- 遇到新需求时如何快速在类型里定位到对应 API

> 这一章是"地图"不是"教程"：方法都存在且类型明确（📦），但我们只对其中少量做过端到端实测（各节会标注）。生产使用前请在你锁定的服务器/客户端版本上验证。

---

## 1. 先理解 `experimental` 命名空间

在 `@opencode/client@2.7.0` 里，很多能力同时存在于两个位置：

```ts
client.experimental.session.wait(...)  // 新位置（推荐）
client.session.wait(...)               // 旧别名，类型标记 @deprecated，下个小版本可能删除
```

- 新代码统一使用 `experimental.*` 完整路径。
- `experimental` 意味着**契约可能变、字段可能调整、不保证兼容**；锁版本 + 集成测试 + 尽量隔离在适配层后面。
- 有些实验能力依赖服务端开关/配置（例如媒体 `media_blob`、会话资源 `session_asset`、客户端 MCP、部分 Provider 能力），没有开启时会返回空值、错误或走旧路径。
- 2.6.7 移除了 `experimental.secret.*`、`env_secret.updated` 与 `experimental.env_secrets` 配置项，并清理了 `codemode_wait`、`idle_compaction`、`identity_status` 等实验开关。
- 2.7.0 移除了 `experimental.location.scratch`；配置实验开关毕业/清理：`subagent_join`、`codemode_shell_timeout`、`opencode_api`、`compaction_jobs`、`litellm_gateways`、`no_project` 移除，新增 `tool_updates`、`side_threads`。

---

## 2. `experimental.session.*`：会话扩展

| 方法 | 输入要点 | 作用 | 实测状态 |
| --- | --- | --- | --- |
| `wait({ sessionID }, requestOptions?)` | sessionID | 等服务端"会话空闲"再返回；`Promise<void>` | ✅ 实测：执行中等到结束；空闲时立即返回；需检查 `idle.outcome` |
| `contextUsage({ sessionID, topItems?, includeText? })` | 会话 ID、按项截断 | 上下文占用估算：`SessionContextUsageInfo`（`window`、`cache`、`media`、`prompt`、`buckets`、`steps`） | 抽测可返回（空会话 `measured/limit` 为 0）；真实长上下文/压缩后的准确性未实测 |
| `contextRaw({ sessionID, includePrompt? })` | 会话 ID、是否包含提示词原文 | 原始上下文计量：`SessionContextUsageRawInfo`（`measuredPrompt`、`source`、`model`、`parts`） | 抽测可返回；注意 `includePrompt` 可能包含敏感提示词 |
| `asset({ sessionID, type?, order?, counts?, source?, messageID?, distinct?, limit?, cursor? })` | 会话 ID 与过滤/分页条件 | `SessionAssetListResponse`（`data`、`cursor`、`counts?`） | ⚠️ 需服务端开启 `session_asset` 开关；未开启返回 `ServiceUnavailableError` |
| `side.create({ sessionID, question })` | 父会话 ID、问题文本 | 创建 side thread 并返回 `SessionInfo` | 2.7.0 新增；详细实测状态见验证记录 |
| `side.list({ sessionID })` | 父会话 ID | 列出 side sessions：`SessionInfo[]` | 2.7.0 新增 |
| `side.metadata({ sessionID })` | side 会话 ID | 返回 `{ mainSessionID, agent?, model? } \| null` | 2.7.0 新增；用于找回 side 会话所属主会话/agent/model |

> ✅ 2.7.0 抽测（2.7.0 客户端 + 2.7.0 服务端）：`side.create/list/metadata` 可用；父会话必须已有消息，否则返回 `InvalidRequestError: Cannot fork empty session`；返回的 side `SessionInfo.title` 为传入的 `question`，`metadata` 的 `agent`/`model` 在本次实测为 `null`。
| `stats(input?)` | `from? to? project? timezone? tools?: "none"\|"summary"\|"detail"` | 跨会话统计：`SessionStatsInfo`（range、sessions、subagents、prompts、steps、tokens、cost、tools、activeDays、streak、activity、models） | 未实测；旧别名 `session.stats` |
| `export({ sessionID, sanitize? })` | sessionID、是否脱敏 | 导出 `SessionTransferData` 给 import/备份 | 未实测；旧别名 `session.export` |
| `import({ info })` | 导出数据 info | 导入会话并返回 `SessionInfo` | 未实测；旧别名 `session.import` |
| `skill({ ... })` | 见 `ExperimentalSessionSkillInput` | 会话级技能操作 | 未实测 |
| `instructions.entry.list/put/remove` | 条目 key/value | 管理会话指令条目（持久 KV 式） | 未实测；旧别名 `session.instructions.entry.*` |
| `log({ sessionID, after?, follow? })` | 事件日志游标/follow | 返回 `AsyncIterable<SessionLogItem>`（持久事件 + `log.synced`），用于回放/追赶事件日志 | 未实测；旧别名 `session.log` |

```ts
const stats = await client.experimental.session.stats({ project: projectID, tools: "summary" })
const transfer = await client.experimental.session.export({ sessionID, sanitize: true })
```

> `session.log` 与 `event.subscribe` 的区别：`event.subscribe` 是全局实时 SSE（不重放）；`session.log` 是会话级事件日志接口（可带 `after` 游标、可 `follow`），适合需要补齐历史的场景。⚠️ 未实测，行为请以服务器版本为准。

---

## 3. `experimental.generate.*`：直接生成（不经过会话收件箱/步骤）

| 方法 | 输入 | 返回 | 场景 |
| --- | --- | --- | --- |
| `text({ prompt, model? })` | 纯文本提示 + 可选模型 | `{ text }` | 快速一次性文本生成（无会话/工具） |
| `image({ model, prompt, images?, n?, aspect?, resolution? })` | 必须指定模型，可参考图、数量、宽高比、分辨率 | `GenerateImageResult`（含图片输出与可选 `warnings?`） | 文生图 / 图生图 |
| `speech({ model, text, voice?, format?, speed?, language?, instructions? })` | 必须指定模型与文本 | `Uint8Array`（音频字节） | 文本转语音（2.6.x 新增） |
| `transcription({ model, audio, images?, language?, prompt?, timestamps? })` | 必须指定模型与音频（base64 `data` + `mime`），可带图片/时间戳 | `GenerateTranscriptionResult`（`text`、`segments?`、`words?`、`cost?`、`tokens?`） | 音频转写（2.6.x 新增，也支持具备音频能力的 chat 模型） |
| `video.create({ ... })` | 见 `ExperimentalGenerateVideoCreateInput` | `GenerateVideoRunning` | 提交视频生成任务，之后轮询 |
| `video.get({ ... })` | 见 `ExperimentalGenerateVideoGetInput` | `GenerateVideoRunning \| GenerateVideoCompleted \| GenerateVideoError` | 查询视频生成结果 |
| `decisions({ model, input[], questions[] })` | 输入块（text/json/file）+ 问题（predicate/choice/score） | `GenerateDecisionResult` | 用模型做结构化判定（二值判断、选择、打分） |

- 旧别名：顶层 `generate.text` / `generate.image` / `generate.decisions`（`@deprecated`，缺 `video` / `speech` / `transcription`；2.6.x 新增能力只在 `experimental.generate.*`）。
- 这些接口不涉及会话/工具审批，模型由参数或服务端默认决定；计费与配额按 Provider 规则。⚠️ 本指南未实测（`session.generate` 已单独实测本次未写入会话转录，见第 6 章；这两者不是一回事）。

---

## 4. `experimental.voice.*` 与 `voice.*`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `voice.models()` | — | `{ models: VoiceModel[]; default?: string }` |
| `voice.session({ model, session?, transport })` | `transport` 是 `{ type: "webrtc", sdp, dcid? }` 或 `{ type: "websocket" }` | `{ transport: VoiceTransport }`（WebRTC 应答 / WebSocket 连接信息） |

用于实时语音会话（模型需支持 `realtime` 类型）。⚠️ 未实测。

---

## 5. 集成（Integration）与凭据（Credential）

这些 API 管理 OpenCode 与第三方服务的连接，**涉及真实密钥，面向受信后端/管理界面**。

| 方法 | 作用 |
| --- | --- |
| `integration.list({ location? })` / `integration.get({ integrationID, location? })` | 列出/查看集成：`IntegrationInfo { id, name, metadata, methods: IntegrationMethod[], connections }` |
| `integration.connect.key({ ... })` / `integration.connect.external({ ... })` | 用 API Key / 外部方式连接（输入结构见类型） |
| `integration.oauth.connect({ ... })` / `oauth.status` / `oauth.complete` / `oauth.cancel` | OAuth 授权流程的启动、轮询状态、完成、取消 |
| `integration.command.connect/status/cancel` | 命令式连接流程（如在服务器上执行 CLI 登录）的启动/查询/取消 |
| `experimental.integration.wellknown.add` | 添加 well-known 集成 |
| `credential.list()` | 列出凭据条目（不返回明文的设计请以服务端为准，仍不要在日志打印） |
| `credential.create({ integrationID, label?, value, activate? })` | 创建凭据：`value.type` 为 `"oauth"`（refresh/access/expires/methodID）、`"key"`（key）或 `"external"`（methodID） |
| `credential.update` / `credential.activate` / `credential.remove` | 更新 / 激活 / 删除凭据（输入见类型） |

⚠️ 未端到端实测；调试时不要把 `CredentialEntry.value` 写进日志。事件：`credential.updated`、`credential.switched`、`integration.updated`。

---

## 6. Blob 与媒体（Blob / Media）

面向"把二进制内容交给服务器存储/在会话里引用"的接口：

| 方法 | 输入/输出 | 说明 |
| --- | --- | --- |
| `experimental.blob.create({ payload: Uint8Array \| Blob, name?, sessionID? })` | 返回 `BlobAudio \| BlobFile \| BlobImage \| BlobVideo`（含 `id`、`mime`、`bytes`、`type`、`time` 等） | 上传二进制到服务器 Blob 存储 |
| `experimental.blob.list(input?)` | `{ data: BlobInfo[], cursor }` | 分页列出 blob |
| `experimental.blob.get({ blobID })` | blob 元数据 | 查元数据 |
| `experimental.blob.content({ blobID })` | `Uint8Array` | 下载内容 |
| `experimental.blob.update({...})` | 返回 blob | 更新元数据/关联会话（见输入类型） |
| `experimental.blob.remove({ blobID })` | void | 删除 |
| `experimental.media.get({ hash })` | `Uint8Array` | 按 `media:<sha256>` 里的 hash 读取存储媒体（配合 `withMediaRefs`，见第 8 章） |

- 何时用：上传大文件避免 prompt 里塞 base64；消息/收件箱读取时通过 `withMediaRefs` 获得 `media:` 引用并用 `media.get` 按需拉取（需服务端开启 `experimental.media_blob`）。
- ⚠️ 未实测；错误类型含 `BlobNotFoundError`、`InvalidCursorError` 等。

---

## 7. 自动化（Automation）：服务器上的定时/事件触发任务

`experimental.automation.*` 允许在服务端创建持久化的自动化任务，由触发器执行 prompt / code / shell：

```ts
const automation = await client.experimental.automation.create({
  name: "daily-summary",
  sessionID,                           // prompt 动作需要绑定会话：传 sessionID，或在 action 里指定 to
  trigger: { type: "cron", cron: "0 9 * * *", tz: "Asia/Shanghai" },
  // 其他触发器：{ type: "at", at: <时间>, tz? }、{ type: "every", every: <间隔>, tz? }、{ type: "event", server, event, args? }
  action: { type: "prompt", prompt: "总结昨天仓库的变更" }, // 若创建时没传 sessionID，则在 action 里加 to: { session: sessionID } 或 { subagent: "..." }
  // 其他动作：{ type: "code", code, args? }、{ type: "shell", command }
  // 只有 code / shell 动作允许 timeout；prompt 动作传 timeout 会被服务端拒绝
  expires: undefined,
})
// 返回 AutomationInfo：{ id, name, projectID, sessionID?, directory, trigger, tz, action, status, nextDueAt?, runCount, lastRunAt?, lastOutcome?, lastOutput?, timeout?, running?, state?, time }

const automationID = automation.id
await client.experimental.automation.list({ directory }) // 或 { sessionID }
await client.experimental.automation.get({ automationID })
await client.experimental.automation.update({ automationID, name: "new-name" }) // 2.6.x 新增：原地更新（code/shell 动作还可改 timeout）
await client.experimental.automation.pause({ automationID })
await client.experimental.automation.resume({ automationID })
await client.experimental.automation.run({ automationID })   // 立即运行一次
await client.experimental.automation.delete({ automationID })
```

- 事件：`experimental.job.updated`（配合 job 列表）；任务运行会关联会话/作业。
- `Outcome` 有 `fired / late / skipped / disabled / failed / expired`，`status` 有 `active / paused / done`。
- 何时用：定时总结、巡检、提醒；代替在自己进程里写 cron。✅ 2.7.0 抽测了 create / update / delete：`prompt` 动作必须绑定 `sessionID`（或在 `to` 里指定会话/子代理），`timeout` 只允许用于 `code` / `shell` 动作。其它触发/执行细节仍建议在小范围验证。

---

## 8. Artifacts（实验性产物/小应用）

`experimental.artifacts.*`：创建/管理由文件组成的 artifact（小型 Web 应用/报告），可指定 provider、入口文件、关联会话，通过 `view` 取文件字节。

```ts
const location = { location: { directory: "/repo" } }
const sessionID = "ses_..." // 可选：关联一个已有会话

const created = await client.experimental.artifacts.create({
  ...location,
  title: "构建报告",
  files: { "index.html": "<h1>Hello</h1>", "data.json": "{}" },
  entry: "index.html",
  sessionID,
})
const artifactID = created.data.id

const providers = await client.experimental.artifacts.providers()
const list = await client.experimental.artifacts.list(location)
const artifact = await client.experimental.artifacts.get({ artifactID, ...location })
const bytes = await client.experimental.artifacts.view({ artifactID, path: "index.html", ...location })
await client.experimental.artifacts.update({
  artifactID,
  ...location,
  title: "新标题",
  files: { "index.html": "<h1>Updated</h1>" },
})
await client.experimental.artifacts.delete({ artifactID, ...location })
// 事件：artifact.updated
```

- `ArtifactCapability` 有 `static / spa / server-code / sqlite / kv / blob / cron / durable-objects`（2.6.x 新增 `spa`、`kv`、`blob`、`cron`），具体取决于 provider。
- 2.6.x：`create` 可传 `visibility: "local" | "private" | "public"`；`ArtifactInfo` 带 `visibility?`，`ArtifactProvider` 带 `audiences` / `defaultAudience`，`view` 结果带 `source: "live" | "snapshot"` 与 `omitted` 统计。
- 返回结构（📦）：`create/get/update` 返回 `{ location, data: ArtifactInfo }`，`list` 返回 `{ location, data: ArtifactInfo[] }`，`view` 返回 `Uint8Array`，`providers` 返回 `{ location, data: ... }`（完整字段以 `ExperimentalArtifacts*Output` 类型为准）。
- ⚠️ 本节未端到端实测。

---

## 9. 任务（Job）、设备（Machine）、推送（Push）、Space

这些是较新的多端/后台能力，普通客户端很少直接用；知道存在即可：

| 能力 | 入口 | 说明 |
| --- | --- | --- |
| **Job 列表/取消** | `experimental.job.list({ sessionID?, kind?, status?, descendants? })`、`experimental.job.cancel({ id, quiet? })` | 统一查看会话下的后台作业：`kind` 为 `shell` / `subagent` / `image` / `video` / `codemode`，含 `status`、`time`、`progress?`（`JobProgress`：`progress/total/message/phase/etaSeconds/previews`）、`shellID/childSessionID/path` 等；事件 `experimental.job.updated` |
| **Machine** | `experimental.machine.list/add/remove/update`、`machine.file.ticket/read/list` | 管理多台 OpenCode 机器（`MachineInfo`、`MachineInvite`、`MachineUpdateResult`）及跨机器文件读取（需 ticket） |
| **Push 通知** | `experimental.push.get`、`experimental.push.device.register/remove/update`、`experimental.push.device.session.set/remove`、`experimental.push.session.set/remove`、`experimental.push.settings.set` | 移动端/推送设备注册（`platform: android/ios`、`callbackURL`、`publicKey`、设置等级）与会话铃铛（`PushBell`）；`session.set` 输入 `{ sessionID, level: "all"\|"attention"\|"none", until? }`，`settings.set` 输入 `{ paused, until? }`；事件 `experimental.push.updated` |
| **Space（共享状态）** | `experimental.space.write({ changes })`、`sync({ spaces })`、`subscribe/unsubscribe({ stream, spaces })`、`reset()` | 服务端 KV/状态空间（space/key/value + revision + cursor），支持分页同步与订阅；事件 `experimental.space.updated/deleted/resync`。⚠️ 语义未实测，输出含 `SpacePage` 等 |

---

## 10. 其他零散入口

| 方法 | 作用域 | 说明 |
| --- | --- | --- |
| `server.pair()` / `server.connect({ code })` | 无 | 配对流程：`pair` 返回 `{ code, expires_in }`；`connect` 用 code 换取 `{ token }`（`PairingSession`） |
| `plugin.list/check/gui/update` | `location` | 插件列表/检查更新/GUI bundle/更新；`plugin.updated` 事件。2.6.x 的 `plugin.gui` 支持 `include: "files"` / `revision`，`PluginGuiBundle` 从旧版的 `code` 改为 `directory`、`manifest`、`files?`、`filesError?` |
| `websearch.providers/query` | `location` | Web 搜索 Provider 发现与查询（见第 10 章） |
| `experimental.flag.get(input?)` | `location?` | 当前 Location 的特性开关 `{ [key]: boolean }` |
| `experimental.usage.limits`（旧别名 `usage.limits`） | `location` | 用量限额 `{ location, data: UsageLimitsInfo \| null }` |
| `experimental.config.update`（旧别名 `config.update`） | 全局 | 仅支持少量字段（`shell?`、`agents.title.model?`），其他配置直接改文件 + `location.reload()` |
| `experimental.migration.v1.status` | 无 | V1 数据迁移状态 |
| `debug.heapDump(input?)` | 无 | 触发堆转储，返回 `{ path, pid, memory: { rss, heapTotal, heapUsed, external, arrayBuffers } }` |
| `debug.location.list` / `debug.location.evict` | 无 | 查看/清理 Location 缓存 |
| `experimental.browser.tunnel` | 无 | 返回 boolean（浏览器隧道相关，实验性、语义按实现/版本） |
| `experimental.skill.file` | `location` + `skillID` + `path` | 读取技能目录下的文件，返回 `Uint8Array` |
| `experimental.mcp.app.resource/call` | `{ server, sessionID, uri }` / `{ server, sessionID, name, arguments? }` | 2.6.x 新增：读取 MCP App 资源（`McpResourceContent`）/调用 MCP App 工具（`McpAppCallResult`）；需对应 MCP 服务支持，未实测 |
| `experimental.voice` / `generate.video` 等 | 见上 | 同上 |

---

## 11. 如何安全使用实验性 API

1. **锁版本**：`@opencode/client` 精确版本 + 服务端精确版本；升级前跑集成测试。
2. **隔离适配层**：把实验接口包在 `src/opencode/experimental/*.ts` 里，业务代码只依赖你的稳定接口，接口变动只改一层。
3. **特性探测**：对依赖服务端开关的能力（媒体引用、客户端 MCP、部分生成模型）先调用只读接口或 `experimental.flag.get` 确认；不要假设一定可用。
4. **错误处理**：实验接口同样可能返回声明错误（如 `AutomationNotFoundError`、`ArtifactNotFoundError`、`BlobNotFoundError`、`Job*`、`PushDeviceNotFoundError`、`MachineNotFoundError`、`PtyFeatureUnsupportedError` 等）；按第 3 章守卫处理。2.6.x 的 `session.asset` 在服务端未开启对应开关时返回 `ServiceUnavailableError`，先查当前服务器特性开关。
5. **敏感信息**：集成、凭据、机器、推送涉及密钥/设备公钥/回调 URL，不要在前端或日志暴露；相关写操作放在受信后端。
6. **先小范围验证**：尤其是 automation（会真实执行 shell/code/prompt）、machine、artifacts、space 等有副作用的接口，先在测试项目验证。

---

## 12. 练习

1. 用类型文件找出 `experimental.generate.video.create` 和 `video.get` 的完整 Input/Output，并写出"创建任务 → 轮询直到 completed/error"的伪代码。
2. 写一个 `dumpExperimental()` 函数，列出当前 client 上 `experimental` 命名空间所有方法路径（用 `Object.keys` 递归），与[附录 A](../reference/api-map.md) 对照是否有差异。
3. 设计一个基于 `automation.create` 的每日摘要任务（只写出配置对象，不真正创建），说明 `trigger`、`action`、`directory`、`tz`、`expires` 各填什么，以及如何暂停/删除。
4. 阅读 `ExperimentalUsageLimitsInput/Output` 与 `experimental.flag.get` 的返回，设计一个"显示剩余额度并在超额时禁用输入框"的 UI 逻辑。

下一章：[17 常见任务配方](17-recipes.md) —— 把学到的拼成可复制的完整方案。
