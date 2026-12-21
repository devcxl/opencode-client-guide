# 事件清单（`@opencode/client@2.6.6`）

> 来源：`dist/promise/client.d.ts` 中公开 `event.subscribe` 的 `types` 类型（比生成层 `EventSubscribeInput` 多出 3 个 `experimental.space.*` 事件）与 `dist/promise/generated/types.d.ts` 的事件定义；共 **108 个固定事件名 + 1 个 RPC 模板类型（`rpc.${string}`）**。`server.connected` 是客户端本地连接标记：**不能**放进 `subscribe({ types })`（类型上被排除），但总是自动投递给每个订阅者。
>
> 说明列中带"实测"的已在本指南隔离服务器上观察到；带"⚠️"的是版本行为提醒。各事件 data 字段可回到第 7 章速查，或在 `types.d.ts` 里搜索 `export type` 的对应类型（事件名 → 大驼峰，如 `session.inbox.enqueued` → `SessionInboxEnqueued`；少数名字略有差异）。


## `location.*`

| 事件 | 说明 |
| --- | --- |
| `location.shutdown` | Location 被关闭 |

## `models-dev.*`

| 事件 | 说明 |
| --- | --- |
| `models-dev.refreshed` | models.dev 模型目录刷新完成 |

## `credential.*`

| 事件 | 说明 |
| --- | --- |
| `credential.updated` | 凭据条目变化 |
| `credential.switched` | 当前使用的凭据切换 |

## `env_secret.*`

| 事件 | 说明 |
| --- | --- |
| `env_secret.updated` | 环境密钥变化，data 含 `name`、`scope`、`projectID?`（2.6.x；需开启 `experimental.env_secrets`） |

## `integration.*`

| 事件 | 说明 |
| --- | --- |
| `integration.updated` | 集成信息变化 |

## `provider.*`

| 事件 | 说明 |
| --- | --- |
| `provider.updated` | Provider 目录变化 |

## `model.*`

| 事件 | 说明 |
| --- | --- |
| `model.updated` | 模型目录变化 |

## `agent.*`

| 事件 | 说明 |
| --- | --- |
| `agent.updated` | Agent 目录变化 |

## `session.*`

| 事件 | 说明 |
| --- | --- |
| `session.created` | 会话创建 |
| `session.agent.selected` | 会话切换 Agent |
| `session.model.selected` | 会话切换模型 |
| `session.moved` | 会话移动到新位置 |
| `session.renamed` | 会话重命名 |
| `session.metadata.updated` | 会话 metadata 更新 |
| `session.permissions` | 会话权限规则更新 |
| `session.viewed` | 会话被查看（time.viewed） |
| `session.archived` | 会话归档 |
| `session.unarchived` | 会话取消归档 |
| `session.usage.updated` | 会话累计 tokens/cost 更新（实测 step 后出现） |
| `session.deleted` | 会话删除 |
| `session.forked` | 会话被 Fork |
| `session.asset.added` | 会话资源新增（2.6.x；需服务端开启 `session_asset`） |
| `session.asset.updated` | 会话资源更新（2.6.x；需服务端开启 `session_asset`） |
| `session.asset.removed` | 会话资源移除，data 含 `assetID`（2.6.x；需服务端开启 `session_asset`） |
| `session.inbox.delivered` | 收件箱条目已投递给执行（实测） |
| `session.inbox.enqueued` | 输入进入收件箱（实测） |
| `session.inbox.cancelled` | 收件箱条目被取消（实测） |
| `session.inbox.delivery.changed` | 收件箱条目 delivery 修改（实测） |
| `session.execution.started` | 执行开始（实测） |
| `session.execution.succeeded` | 执行成功结束（实测） |
| `session.execution.failed` | 执行失败结束，data.error 为结构化错误（实测） |
| `session.execution.interrupted` | 执行被中断，data.reason 说明原因（实测） |
| `session.instructions.updated` | （占位） |
| `session.synthetic` | 注入合成输入（合成消息） |
| `session.skill.activated` | 技能被激活 |
| `session.shell.started` | 会话级 Shell 开始（实测） |
| `session.shell.ended` | 会话级 Shell 结束，带输出摘要（实测） |
| `session.step.started` | step 开始（一次模型调用，实测） |
| `session.step.first-token` | 收到 step 首个 token（临时） |
| `session.step.streamed` | step 有流式输出（临时） |
| `session.step.ended` | step 结束，带 finish/tokens/cost（实测） |
| `session.step.failed` | step 失败，带错误 |
| `session.text.started` | 文本块开始（持久） |
| `session.text.delta` | 文本增量（临时） |
| `session.text.ended` | 文本块结束，data.text 为完整文本（持久） |
| `session.reasoning.started` | 推理块开始 |
| `session.reasoning.delta` | 推理增量（临时） |
| `session.reasoning.ended` | 推理块结束，data.text 完整 |
| `session.tool.input.started` | 工具参数开始生成，带 name（实测） |
| `session.tool.input.delta` | 工具参数 JSON 增量（临时） |
| `session.tool.input.ended` | 工具参数生成结束，带完整 JSON 字符串 |
| `session.tool.called` | 工具被调用，带 input、executed；⚠️ 无 name（实测） |
| `session.tool.durable` | 工具持久附加数据 |
| `session.tool.progress` | 工具进度 metadata（临时） |
| `session.tool.success` | 工具执行成功，带 content（实测） |
| `session.tool.failed` | 工具执行失败，带 error，可能带 content |
| `session.retry.scheduled` | 计划重试，带 attempt/at/error |
| `session.compaction.started` | 上下文压缩开始 |
| `session.compaction.delta` | 压缩过程中的文本增量（临时） |
| `session.compaction.ended` | 压缩完成，带 text/cost/tokens |
| `session.compaction.failed` | 压缩失败，带 error |
| `session.revert.staged` | 回滚点已暂存，带 revert |
| `session.revert.cleared` | 回滚暂存已清除 |
| `session.revert.committed` | 回滚已提交，带目标消息 to |
| `session.status` | 会话状态变化（idle/busy/retry）；⚠️ 2.4.5 + 2.5.1 本次普通执行实测未观察到 |
| `session.idle` | 会话空闲；⚠️ 2.4.5 + 2.5.1 本次普通执行实测未观察到 |

## `filesystem.*`

| 事件 | 说明 |
| --- | --- |
| `filesystem.changed` | 被监视文件变化，data: { file, event: add/change/unlink } |

## `reference.*`

| 事件 | 说明 |
| --- | --- |
| `reference.updated` | 参考资料目录变化 |

## `permission.*`

| 事件 | 说明 |
| --- | --- |
| `permission.asked` | 工具/请求需要权限审批（实测） |
| `permission.replied` | 权限已回复（实测） |

## `plugin.*`

| 事件 | 说明 |
| --- | --- |
| `plugin.updated` | 插件状态变化 |

## `project.*`

| 事件 | 说明 |
| --- | --- |
| `project.updated` | 项目信息/活跃时间变化（实测对话中也会出现） |

## `worktree.*`

| 事件 | 说明 |
| --- | --- |
| `worktree.updated` | 工作树变化 |
| `worktree.resolved` | 工作树解析完成 |

## `command.*`

| 事件 | 说明 |
| --- | --- |
| `command.updated` | 命令目录变化 |

## `config.*`

| 事件 | 说明 |
| --- | --- |
| `config.updated` | 配置变化 |

## `skill.*`

| 事件 | 说明 |
| --- | --- |
| `skill.updated` | 技能目录变化 |

## `pty.*`

| 事件 | 说明 |
| --- | --- |
| `pty.created` | PTY 创建 |
| `pty.updated` | PTY 更新 |
| `pty.exited` | PTY 退出 |
| `pty.deleted` | PTY 删除 |

## `persistent-pty.*`

| 事件 | 说明 |
| --- | --- |
| `persistent-pty.added` | 持久 PTY 新增 |
| `persistent-pty.removed` | 持久 PTY 移除 |
| `persistent-pty.updated` | 持久 PTY 更新 |

## `shell.*`

| 事件 | 说明 |
| --- | --- |
| `shell.created` | 非交互 Shell 任务创建（实测） |
| `shell.exited` | Shell 任务退出（实测） |
| `shell.deleted` | Shell 任务删除 |

## `experimental.*`

| 事件 | 说明 |
| --- | --- |
| `experimental.job.updated` | 实验性 Job 更新 |
| `experimental.mcp.event` | 实验性 MCP 事件 |
| `experimental.push.updated` | 推送状态变化 |
| `experimental.space.updated` | Space 状态更新（Space 见第 16 章） |
| `experimental.space.deleted` | Space 删除 |
| `experimental.space.resync` | Space 需要重新同步 |

## `form.*`

| 事件 | 说明 |
| --- | --- |
| `form.created` | 表单创建（实测） |
| `form.replied` | 表单已回复（实测） |
| `form.cancelled` | 表单已取消（实测） |

## `websearch.*`

| 事件 | 说明 |
| --- | --- |
| `websearch.updated` | Web 搜索目录变化 |

## `artifact.*`

| 事件 | 说明 |
| --- | --- |
| `artifact.updated` | Artifact 更新 |

## `tui.*`

| 事件 | 说明 |
| --- | --- |
| `tui.prompt.append` | TUI：追加提示文本 |
| `tui.command.execute` | TUI：执行命令 |
| `tui.toast.show` | TUI：显示 toast |
| `tui.session.select` | TUI：选择会话 |

## `installation.*`

| 事件 | 说明 |
| --- | --- |
| `installation.updated` | 安装状态更新 |
| `installation.update-available` | 有可用更新 |

## `vcs.*`

| 事件 | 说明 |
| --- | --- |
| `vcs.branch.updated` | Git 分支变化 |

## `mcp.*`

| 事件 | 说明 |
| --- | --- |
| `mcp.status.changed` | MCP 服务器状态变化（data.server） |
| `mcp.resources.changed` | MCP 资源变化（data.server） |

## `rpc.*`

| 事件 | 说明 |
| --- | --- |
| `rpc.${string}` | 模板类型：插件 RPC 事件，实际形如 `rpc.<rpcID>.<event>`，带 `location` 与 `data`（第 15 章） |

## 说明与提醒

- **带 `durable` 的事件 vs 不带 `durable` 的实时/通知事件**：以 `"durable" in event` 为准（不要凭事件名猜）。带 `durable` 的如 `session.created`、`session.inbox.*`、`session.execution.*`、`session.step.started / first-token / streamed / ended / failed`、`session.text.started / ended`、`session.reasoning.started / ended`、`session.tool.input.started / ended`、`session.tool.called / success / failed`、`session.retry.scheduled`、`session.compaction.started / ended / failed`、`session.revert.*`、`session.shell.started / ended` 等；**不带 `durable`** 的包括 `session.text.delta`、`session.reasoning.delta`、`session.tool.input.delta`、`session.tool.progress`、`session.status`、`session.idle`、`session.usage.updated`、`session.compaction.delta`、`permission.asked/replied`、`form.*`、`project.updated` 以及多数目录/环境通知事件。带 `durable` 也不等于一定写入会话转录（如 `step.started`）。
- **`session.status` / `session.idle`**：类型与订阅清单里存在，但"客户端 2.4.5 + 服务端 2.5.1"普通执行实测未收到（2.6.x 未单独复测）；判断结束请用 `session.execution.succeeded/failed/interrupted` 或 `experimental.session.wait` + `idle` 消息。
- **RPC 事件**：`rpc.${string}` 实际形如 `rpc.<rpcID>.<event>`，带必填 `location` 与 `data`；订阅方式见第 15 章。
- **服务端可能新增客户端类型里没有的事件**：以服务端版本为准做防御式处理（未知 `type` 忽略或记录）。
- **2.6.6 新增事件**：`session.asset.added/updated/removed`、`env_secret.updated`，已计入上面的固定事件数。
- **完整字段** 请直接在 `types.d.ts` 搜索事件对应类型；不要根据本表的简短说明猜测未列出的字段。

