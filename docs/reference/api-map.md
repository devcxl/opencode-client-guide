# API 地图：Promise 客户端（`@opencode/client@2.7.0`）

> 由 `dist/promise/generated/client.d.ts` 自动提取后人工校对。路径就是你在 `client` 上调用的属性链；"输入"列是第一个参数的类型名（在 `dist/promise/generated/types.d.ts` 里 `export type <名字>` 可查，Effect 入口的对应类型在 `dist/effect/api/api.d.ts`）；返回类型里的 `import(...)` 前缀已去掉，过长的联合类型用 `…` 截断，完整定义以 `.d.ts` 为准。

**读表提醒**

- 路径为 `xxx.yyy` 表示 `client.xxx.yyy(input?, requestOptions?)`；所有 Promise 方法都可选传最后的 `RequestOptions`（`{ signal?, headers?, onActivity? }`）。`event.subscribe` 是例外：公开入口把它包装成 `subscribe(options?: SubscribeOptions)`，`options` 为 `{ types?, signal?, onActivity? }`，**不接受 headers**；`types` 的类型排除了 `server.connected`（它总是自动投递），`rpc.${string}` 也在允许的 `types` 里（见第 7 章、[附录 B](events.md)）。
- 带 `（已弃用别名）` 的条目在源码中有 `@deprecated` 注释，多数指向同名的 `experimental.*` 方法；新代码请用 `experimental.*`。
- 2.6.6 新增的方法（`session.contextUsage` / `contextRaw` / `asset`、`generate.speech` / `transcription`、`mcp.app.*`、`automation.update`）只在 `experimental.*` 下提供，没有顶层别名；2.6.6 短暂提供的 `experimental.secret.*` 已在 2.6.7 移除，`experimental.location.scratch` 已在 2.7.0 移除。
- 2.7.0 新增 `experimental.session.side.create/list/metadata`（side threads）。
- `experimental.*` 不代表不可用，但契约可能随小版本变化；本指南其它章节有选择地实测了其中一部分。
- Effect 入口不是 Promise 入口的一一镜像（例如 2.7.0 Effect 入口无 `file.read` / `file.write`）；用前查 `dist/effect/client.d.ts`。
- 同一份类型里可能同时导出完全同名但重复的 `Foo1`/`Foo2` 类型（生成器产物）；以方法实际引用的类型名为准。
- 源码位置：`node_modules/@opencode/client/dist/promise/generated/client.d.ts`、`types.d.ts`；请求路径/状态码在 `dist/chunks/service-probe-c6ykrskb.js`（生成实现）。

### `server`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `server.info` | — | `Promise<ServerInfo>` |
| `server.pair` | — | `Promise<PairingCode>` |
| `server.connect` | `ServerConnectInput` | `Promise<PairingSession>` |

### `location`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `location.get` | `LocationGetInput` | `Promise<LocationPublicInfo>` |
| `location.reload` | — | `Promise<void>` |

### `agent`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `agent.list` | `AgentListInput` | `Promise<AgentListOutput>` |
| `agent.get` | `AgentGetInput` | `Promise<AgentGetOutput>` |

### `plugin`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `plugin.list` | `PluginListInput` | `Promise<PluginListOutput>` |
| `plugin.gui` | `PluginGuiInput`（2.6.x 支持 `include: "files"`、`revision`） | `Promise<PluginGuiOutput>`（`data` 为 `PluginGuiBundle`：`directory`、`manifest`、`revision`、`options`、`files?`、`filesError?`） |
| `plugin.check` | `PluginCheckInput` | `Promise<PluginCheckOutput>` |
| `plugin.update` | `PluginUpdateInput` | `Promise<void>` |

### `experimental`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `experimental.session.stats` | `ExperimentalSessionStatsInput` | `Promise<SessionStatsInfo>` |
| `experimental.session.import` | `ExperimentalSessionImportInput` | `Promise<SessionInfo>` |
| `experimental.session.export` | `ExperimentalSessionExportInput` | `Promise<SessionTransferData>` |
| `experimental.session.skill` | `ExperimentalSessionSkillInput` | `Promise<void>` |
| `experimental.session.wait` | `ExperimentalSessionWaitInput` | `Promise<void>` |
| `experimental.session.contextUsage` | `ExperimentalSessionContextUsageInput` | `Promise<SessionContextUsageInfo>` |
| `experimental.session.contextRaw` | `ExperimentalSessionContextRawInput` | `Promise<SessionContextUsageRawInfo>` |
| `experimental.session.asset` | `ExperimentalSessionAssetInput` | `Promise<SessionAssetListResponse>` |
| `experimental.session.side.create` | `ExperimentalSessionSideCreateInput` | `Promise<SessionInfo>` |
| `experimental.session.side.list` | `ExperimentalSessionSideListInput` | `Promise<SessionInfo[]>` |
| `experimental.session.side.metadata` | `ExperimentalSessionSideMetadataInput` | `Promise<{ mainSessionID: SessionID; agent?: AgentID \| null; model?: ModelRef \| null } \| null>` |
| `experimental.session.instructions.entry.list` | `ExperimentalSessionInstructionsEntryListInput` | `Promise<InstructionEntryInfo[]>` |
| `experimental.session.instructions.entry.put` | `ExperimentalSessionInstructionsEntryPutInput` | `Promise<void>` |
| `experimental.session.instructions.entry.remove` | `ExperimentalSessionInstructionsEntryRemoveInput` | `Promise<void>` |
| `experimental.session.log` | `ExperimentalSessionLogInput` | `AsyncIterable<ExperimentalSessionLogOutput>` |
| `experimental.generate.text` | `ExperimentalGenerateTextInput` | `Promise<{ text: string }>` |
| `experimental.generate.image` | `ExperimentalGenerateImageInput` | `Promise<GenerateImageResult>` |
| `experimental.generate.speech` | `ExperimentalGenerateSpeechInput` | `Promise<ExperimentalGenerateSpeechOutput>`（`Uint8Array`） |
| `experimental.generate.transcription` | `ExperimentalGenerateTranscriptionInput` | `Promise<GenerateTranscriptionResult>` |
| `experimental.generate.video.create` | `ExperimentalGenerateVideoCreateInput` | `Promise<GenerateVideoRunning>` |
| `experimental.generate.video.get` | `ExperimentalGenerateVideoGetInput` | `Promise<GenerateVideoCompleted | GenerateVideoError | GenerateVideoRunning>` |
| `experimental.generate.decisions` | `ExperimentalGenerateDecisionsInput` | `Promise<GenerateDecisionResult>` |
| `experimental.voice.models` | — | `Promise<{ models: VoiceModel[]; default?: string }>` |
| `experimental.voice.session` | `ExperimentalVoiceSessionInput` | `Promise<{ transport: VoiceTransport }>` |
| `experimental.integration.wellknown.add` | `ExperimentalIntegrationWellknownAddInput` | `Promise<void>` |
| `experimental.mcp.add` | `ExperimentalMcpAddInput` | `Promise<void>` |
| `experimental.mcp.remove` | `ExperimentalMcpRemoveInput` | `Promise<void>` |
| `experimental.mcp.connect` | `ExperimentalMcpConnectInput` | `Promise<void>` |
| `experimental.mcp.disconnect` | `ExperimentalMcpDisconnectInput` | `Promise<void>` |
| `experimental.mcp.app.resource` | `ExperimentalMcpAppResourceInput` | `Promise<ExperimentalMcpAppResourceOutput>` |
| `experimental.mcp.app.call` | `ExperimentalMcpAppCallInput` | `Promise<ExperimentalMcpAppCallOutput>` |
| `experimental.mcp.client.token` | `ExperimentalMcpClientTokenInput` | `Promise<ExperimentalMcpClientTokenOutput>` |
| `experimental.file.write` | `ExperimentalFileWriteInput` | `Promise<ExperimentalFileWriteOutput>` |
| `experimental.file.watch` | `ExperimentalFileWatchInput` | `Promise<void>` |
| `experimental.file.unwatch` | `ExperimentalFileUnwatchInput` | `Promise<void>` |
| `experimental.skill.file` | `ExperimentalSkillFileInput` | `Promise<ExperimentalSkillFileOutput>` |
| `experimental.persistentPty.read` | `ExperimentalPersistentPtyReadInput` | `Promise<PersistentPtyReadResult | null>` |
| `experimental.persistentPty.list` | `ExperimentalPersistentPtyListInput` | `Promise<PersistentPtyInfo[]>` |
| `experimental.persistentPty.create` | `ExperimentalPersistentPtyCreateInput` | `Promise<PersistentPtyInfo>` |
| `experimental.persistentPty.shutdown` | — | `Promise<void>` |
| `experimental.persistentPty.handoff` | — | `Promise<ExperimentalPersistentPtyHandoffOutput>` |
| `experimental.persistentPty.get` | `ExperimentalPersistentPtyGetInput` | `Promise<PersistentPtyInfo>` |
| `experimental.persistentPty.update` | `ExperimentalPersistentPtyUpdateInput` | `Promise<PersistentPtyInfo>` |
| `experimental.persistentPty.snapshot` | `ExperimentalPersistentPtySnapshotInput` | `Promise<PersistentPtySnapshot>` |
| `experimental.persistentPty.remove` | `ExperimentalPersistentPtyRemoveInput` | `Promise<void>` |
| `experimental.persistentPty.connectToken` | `ExperimentalPersistentPtyConnectTokenInput` | `Promise<PtyTicketConnectToken>` |
| `experimental.media.get` | `ExperimentalMediaGetInput` | `Promise<ExperimentalMediaGetOutput>` |
| `experimental.blob.list` | `ExperimentalBlobListInput` | `Promise<BlobListResponse>` |
| `experimental.blob.create` | `ExperimentalBlobCreateInput` | `Promise<BlobAudio | BlobFile | BlobImage | BlobVideo>` |
| `experimental.blob.get` | `ExperimentalBlobGetInput` | `Promise<BlobAudio | BlobFile | BlobImage | BlobVideo>` |
| `experimental.blob.content` | `ExperimentalBlobContentInput` | `Promise<ExperimentalBlobContentOutput>` |
| `experimental.blob.update` | `ExperimentalBlobUpdateInput` | `Promise<BlobAudio | BlobFile | BlobImage | BlobVideo>` |
| `experimental.blob.remove` | `ExperimentalBlobRemoveInput` | `Promise<void>` |
| `experimental.browser.tunnel` | — | `Promise<boolean>` |
| `experimental.automation.create` | `ExperimentalAutomationCreateInput` | `Promise<AutomationInfo>` |
| `experimental.automation.list` | `ExperimentalAutomationListInput` | `Promise<AutomationInfo[]>` |
| `experimental.automation.get` | `ExperimentalAutomationGetInput` | `Promise<AutomationInfo>` |
| `experimental.automation.update` | `ExperimentalAutomationUpdateInput` | `Promise<AutomationInfo>` |
| `experimental.automation.pause` | `ExperimentalAutomationPauseInput` | `Promise<AutomationInfo>` |
| `experimental.automation.resume` | `ExperimentalAutomationResumeInput` | `Promise<AutomationInfo>` |
| `experimental.automation.run` | `ExperimentalAutomationRunInput` | `Promise<AutomationInfo>` |
| `experimental.automation.delete` | `ExperimentalAutomationDeleteInput` | `Promise<void>` |
| `experimental.artifacts.providers` | `ExperimentalArtifactsProvidersInput` | `Promise<ExperimentalArtifactsProvidersOutput>` |
| `experimental.artifacts.list` | `ExperimentalArtifactsListInput` | `Promise<ExperimentalArtifactsListOutput>` |
| `experimental.artifacts.create` | `ExperimentalArtifactsCreateInput` | `Promise<ExperimentalArtifactsCreateOutput>` |
| `experimental.artifacts.get` | `ExperimentalArtifactsGetInput` | `Promise<ExperimentalArtifactsGetOutput>` |
| `experimental.artifacts.update` | `ExperimentalArtifactsUpdateInput` | `Promise<ExperimentalArtifactsUpdateOutput>` |
| `experimental.artifacts.delete` | `ExperimentalArtifactsDeleteInput` | `Promise<void>` |
| `experimental.artifacts.view` | `ExperimentalArtifactsViewInput` | `Promise<ExperimentalArtifactsViewOutput>` |
| `experimental.job.list` | `ExperimentalJobListInput` | `Promise<JobInfo[]>` |
| `experimental.job.cancel` | `ExperimentalJobCancelInput` | `Promise<void>` |
| `experimental.machine.list` | — | `Promise<MachineInfo[]>` |
| `experimental.machine.add` | `ExperimentalMachineAddInput` | `Promise<MachineInvite>` |
| `experimental.machine.remove` | `ExperimentalMachineRemoveInput` | `Promise<void>` |
| `experimental.machine.update` | `ExperimentalMachineUpdateInput` | `Promise<MachineUpdateResult>` |
| `experimental.machine.file.ticket` | `ExperimentalMachineFileTicketInput` | `Promise<MachineFileTicket>` |
| `experimental.machine.file.read` | `ExperimentalMachineFileReadInput` | `Promise<ExperimentalMachineFileReadOutput>` |
| `experimental.machine.file.list` | `ExperimentalMachineFileListInput` | `Promise<MachineFileEntry[]>` |
| `experimental.push.get` | — | `Promise<PushInfo>` |
| `experimental.push.device.register` | `ExperimentalPushDeviceRegisterInput` | `Promise<PushRegistered>` |
| `experimental.push.device.remove` | `ExperimentalPushDeviceRemoveInput` | `Promise<void>` |
| `experimental.push.device.update` | `ExperimentalPushDeviceUpdateInput` | `Promise<PushDevice>` |
| `experimental.push.device.session.set` | `ExperimentalPushDeviceSessionSetInput` | `Promise<PushBell>` |
| `experimental.push.device.session.remove` | `ExperimentalPushDeviceSessionRemoveInput` | `Promise<void>` |
| `experimental.push.session.set` | `ExperimentalPushSessionSetInput` | `Promise<PushBell>` |
| `experimental.push.session.remove` | `ExperimentalPushSessionRemoveInput` | `Promise<void>` |
| `experimental.push.settings.set` | `ExperimentalPushSettingsSetInput` | `Promise<PushSettings>` |
| `experimental.space.write` | `ExperimentalSpaceWriteInput` | `Promise<ExperimentalSpaceWriteOutput>` |
| `experimental.space.sync` | `ExperimentalSpaceSyncInput` | `Promise<ExperimentalSpaceSyncOutput>` |
| `experimental.space.subscribe` | `ExperimentalSpaceSubscribeInput` | `Promise<void>` |
| `experimental.space.unsubscribe` | `ExperimentalSpaceUnsubscribeInput` | `Promise<void>` |
| `experimental.space.reset` | — | `Promise<void>` |
| `experimental.migration.v1.status` | — | `Promise<ExperimentalMigrationV1StatusOutput>` |
| `experimental.usage.limits` | `ExperimentalUsageLimitsInput` | `Promise<ExperimentalUsageLimitsOutput>` |
| `experimental.flag.get` | `ExperimentalFlagGetInput` | `Promise<ExperimentalFlagGetOutput>` |
| `experimental.config.update` | `ExperimentalConfigUpdateInput` | `Promise<void>` |

### `message`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `message.list` | `MessageListInput` | `Promise<SessionMessagesResponse>` |

### `model`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `model.list` | `ModelListInput` | `Promise<ModelListOutput>` |
| `model.default` | `ModelDefaultInput` | `Promise<ModelDefaultOutput>` |

### `provider`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `provider.list` | `ProviderListInput` | `Promise<ProviderListOutput>` |
| `provider.get` | `ProviderGetInput` | `Promise<ProviderGetOutput>` |

### `credential`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `credential.list` | — | `Promise<CredentialEntry[]>` |
| `credential.create` | `CredentialCreateInput` | `Promise<CredentialEntry>` |
| `credential.update` | `CredentialUpdateInput` | `Promise<void>` |
| `credential.activate` | `CredentialActivateInput` | `Promise<void>` |
| `credential.remove` | `CredentialRemoveInput` | `Promise<void>` |

### `project`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `project.list` | `ProjectListInput` | `Promise<ProjectListOutput>` |
| `project.update` | `ProjectUpdateInput` | `Promise<Project>` |

### `form`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `form.list` | `FormListInput` | `Promise<FormListOutput>` |

### `permission`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `permission.request.list` | `PermissionRequestListInput` | `Promise<PermissionRequestListOutput>` |
| `permission.saved.list` | `PermissionSavedListInput` | `Promise<PermissionSavedInfo[]>` |
| `permission.saved.update` | `PermissionSavedUpdateInput` | `Promise<PermissionSavedInfo>` |
| `permission.saved.remove` | `PermissionSavedRemoveInput` | `Promise<void>` |
| `permission.create` | `PermissionCreateInput` | `Promise<{ id: PermissionID; effect: PermissionEffect }>` |
| `permission.list` | `PermissionListInput` | `Promise<PermissionRequest[]>` |
| `permission.get` | `PermissionGetInput` | `Promise<PermissionRequest>` |
| `permission.reply` | `PermissionReplyInput` | `Promise<void>` |

### `command`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `command.list` | `CommandListInput` | `Promise<CommandListOutput>` |

### `skill`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `skill.list` | `SkillListInput` | `Promise<SkillListOutput>` |

### `rpc`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `rpc.call` | `RpcCallInput` | `Promise<RpcOutput>` |

### `event`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `event.subscribe` | `EventSubscribeInput` | `AsyncIterable<EventSubscribeOutput>` |

### `pty`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `pty.list` | `PtyListInput` | `Promise<PtyListOutput>` |
| `pty.create` | `PtyCreateInput` | `Promise<PtyCreateOutput>` |
| `pty.get` | `PtyGetInput` | `Promise<PtyGetOutput>` |
| `pty.update` | `PtyUpdateInput` | `Promise<PtyUpdateOutput>` |
| `pty.remove` | `PtyRemoveInput` | `Promise<void>` |
| `pty.connect.token` | `PtyConnectTokenInput` | `Promise<PtyConnectTokenOutput>` |

### `shell`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `shell.list` | `ShellListInput` | `Promise<ShellListOutput>` |
| `shell.create` | `ShellCreateInput` | `Promise<ShellCreateOutput>` |
| `shell.get` | `ShellGetInput` | `Promise<ShellGetOutput>` |
| `shell.output` | `ShellOutputInput` | `Promise<ShellOutputOutput>` |
| `shell.remove` | `ShellRemoveInput` | `Promise<void>` |

### `reference`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `reference.list` | `ReferenceListInput` | `Promise<ReferenceListOutput>` |

### `worktree`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `worktree.list` | `WorktreeListInput` | `Promise<WorktreeList>` |
| `worktree.create` | `WorktreeCreateInput` | `Promise<WorktreeInfo>` |
| `worktree.remove` | `WorktreeRemoveInput` | `Promise<void>` |
| `worktree.refresh` | `WorktreeRefreshInput` | `Promise<void>` |

### `vcs`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `vcs.init` | `VcsInitInput` | `Promise<void>` |
| `vcs.get` | `VcsGetInput` | `Promise<VcsGetOutput>` |
| `vcs.base` | `VcsBaseInput` | `Promise<VcsBaseOutput>` |
| `vcs.status` | `VcsStatusInput` | `Promise<VcsStatusOutput>` |
| `vcs.branch.list` | `VcsBranchListInput` | `Promise<VcsBranchListOutput>` |
| `vcs.diff` | `VcsDiffInput` | `Promise<VcsDiffOutput>` |

### `debug`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `debug.heapDump` | `DebugHeapDumpInput` | `Promise<DebugHeapDumpOutput>` |
| `debug.location.list` | — | `Promise<DebugLocationListOutput>` |
| `debug.location.evict` | `DebugLocationEvictInput` | `Promise<void>` |

### `websearch`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `websearch.providers` | `WebsearchProvidersInput` | `Promise<WebsearchProvidersOutput>` |
| `websearch.query` | `WebsearchQueryInput` | `Promise<WebsearchQueryOutput>` |

### `session`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `session.list` | `SessionListInput` | `Promise<SessionsResponse>` |
| `session.create` | `SessionCreateInput` | `Promise<SessionInfo>` |
| `session.active` | — | `Promise<Record<SessionID, SessionActive>>` |
| `session.get` | `SessionGetInput` | `Promise<SessionInfo>` |
| `session.remove` | `SessionRemoveInput` | `Promise<void>` |
| `session.fork` | `SessionForkInput` | `Promise<SessionInfo>` |
| `session.switchAgent` | `SessionSwitchAgentInput` | `Promise<void>` |
| `session.switchModel` | `SessionSwitchModelInput` | `Promise<void>` |
| `session.update` | `SessionUpdateInput` | `Promise<void>` |
| `session.move` | `SessionMoveInput` | `Promise<void>` |
| `session.prompt` | `SessionPromptInput` | `Promise<SessionInboxUser>` |
| `session.command` | `SessionCommandInput` | `Promise<void>` |
| `session.synthetic` | `SessionSyntheticInput` | `Promise<SessionInboxSynthetic>` |
| `session.shell` | `SessionShellInput` | `Promise<void>` |
| `session.compact` | `SessionCompactInput` | `Promise<SessionInboxCompaction>` |
| `session.revert.stage` | `SessionRevertStageInput` | `Promise<SessionRevert>` |
| `session.revert.clear` | `SessionRevertClearInput` | `Promise<void>` |
| `session.revert.commit` | `SessionRevertCommitInput` | `Promise<void>` |
| `session.context` | `SessionContextInput` | `Promise<SessionMessageInfo[]>` |
| `session.diff` | `SessionDiffInput` | `Promise<FileDiffInfo[]>` |
| `session.inbox.list` | `SessionInboxListInput` | `Promise<SessionInboxInfo[]>` |
| `session.inbox.cancel` | `SessionInboxCancelInput` | `Promise<void>` |
| `session.inbox.update` | `SessionInboxUpdateInput` | `Promise<void>` |
| `session.generate` | `SessionGenerateInput` | `Promise<{ text: string; tokens: TokenUsageInfo; cost: MoneyUSD }>` |
| `session.interrupt` | `SessionInterruptInput` | `Promise<SessionInterruptResponse>` |
| `session.background` | `SessionBackgroundInput` | `Promise<void>` |
| `session.message.get` | `SessionMessageGetInput` | `Promise<SessionMessageAgentSelected | SessionMessageAssistant | SessionMessageCompactio…` |
| `session.form.list` | `SessionFormListInput` | `Promise<FormInfo[]>` |
| `session.form.create` | `SessionFormCreateInput` | `Promise<FormInfo>` |
| `session.form.get` | `SessionFormGetInput` | `Promise<FormDetail>` |
| `session.form.reply` | `SessionFormReplyInput` | `Promise<void>` |
| `session.form.cancel` | `SessionFormCancelInput` | `Promise<void>` |
| `session.environment` | `SessionEnvironmentInput` | `Promise<void>` |
| `session.view` | `SessionViewInput` | `Promise<void>` |
| `session.stats` | `ExperimentalSessionStatsInput` | `Promise<SessionStatsInfo>` |
| `session.import` | `ExperimentalSessionImportInput` | `Promise<SessionInfo>` |
| `session.export` | `ExperimentalSessionExportInput` | `Promise<SessionTransferData>` |
| `session.skill` | `ExperimentalSessionSkillInput` | `Promise<void>` |
| `session.wait` | `ExperimentalSessionWaitInput` | `Promise<void>` |
| `session.instructions.entry.list` | `ExperimentalSessionInstructionsEntryListInput` | `Promise<InstructionEntryInfo[]>` |
| `session.instructions.entry.put` | `ExperimentalSessionInstructionsEntryPutInput` | `Promise<void>` |
| `session.instructions.entry.remove` | `ExperimentalSessionInstructionsEntryRemoveInput` | `Promise<void>` |
| `session.log` | `ExperimentalSessionLogInput` | `AsyncIterable<ExperimentalSessionLogOutput>` |

### `generate`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `generate.text`（已弃用别名） | `ExperimentalGenerateTextInput` | `Promise<{ text: string }>` |
| `generate.image` | `ExperimentalGenerateImageInput` | `Promise<GenerateImageResult>` |
| `generate.decisions` | `ExperimentalGenerateDecisionsInput` | `Promise<GenerateDecisionResult>` |

### `voice`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `voice.models`（已弃用别名） | — | `Promise<{ models: VoiceModel[]; default?: string }>` |
| `voice.session`（已弃用别名） | `ExperimentalVoiceSessionInput` | `Promise<{ transport: VoiceTransport }>` |

### `integration`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `integration.list` | `IntegrationListInput` | `Promise<IntegrationListOutput>` |
| `integration.get` | `IntegrationGetInput` | `Promise<IntegrationGetOutput>` |
| `integration.connect.key` | `IntegrationConnectKeyInput` | `Promise<void>` |
| `integration.connect.external` | `IntegrationConnectExternalInput` | `Promise<void>` |
| `integration.oauth.connect` | `IntegrationOauthConnectInput` | `Promise<IntegrationOauthConnectOutput>` |
| `integration.oauth.status` | `IntegrationOauthStatusInput` | `Promise<IntegrationOauthStatusOutput>` |
| `integration.oauth.complete` | `IntegrationOauthCompleteInput` | `Promise<void>` |
| `integration.oauth.cancel` | `IntegrationOauthCancelInput` | `Promise<void>` |
| `integration.command.connect` | `IntegrationCommandConnectInput` | `Promise<IntegrationCommandConnectOutput>` |
| `integration.command.status` | `IntegrationCommandStatusInput` | `Promise<IntegrationCommandStatusOutput>` |
| `integration.command.cancel` | `IntegrationCommandCancelInput` | `Promise<void>` |
| `integration.wellknown.add` | `ExperimentalIntegrationWellknownAddInput` | `Promise<void>` |

### `mcp`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `mcp.list` | `McpListInput` | `Promise<McpListOutput>` |
| `mcp.resource.catalog` | `McpResourceCatalogInput` | `Promise<McpResourceCatalogOutput>` |
| `mcp.add` | `ExperimentalMcpAddInput` | `Promise<void>` |
| `mcp.remove` | `ExperimentalMcpRemoveInput` | `Promise<void>` |
| `mcp.connect` | `ExperimentalMcpConnectInput` | `Promise<void>` |
| `mcp.disconnect` | `ExperimentalMcpDisconnectInput` | `Promise<void>` |
| `mcp.client.token` | `ExperimentalMcpClientTokenInput` | `Promise<ExperimentalMcpClientTokenOutput>` |

### `file`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `file.read` | `FileReadInput` | `Promise<FileReadOutput>` |
| `file.list` | `FileListInput` | `Promise<FileListOutput>` |
| `file.find` | `FileFindInput` | `Promise<FileFindOutput>` |
| `file.write` | `ExperimentalFileWriteInput` | `Promise<ExperimentalFileWriteOutput>` |
| `file.watch` | `ExperimentalFileWatchInput` | `Promise<void>` |
| `file.unwatch` | `ExperimentalFileUnwatchInput` | `Promise<void>` |

### `migration`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `migration.v1.status` | — | `Promise<ExperimentalMigrationV1StatusOutput>` |

### `usage`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `usage.limits` | `ExperimentalUsageLimitsInput` | `Promise<ExperimentalUsageLimitsOutput>` |

### `config`

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `config.get` | `ConfigGetInput` | `Promise<ConfigGetOutput>` |
| `config.shells` | — | `Promise<ConfigShellsOutput>` |
| `config.update` | `ExperimentalConfigUpdateInput` | `Promise<void>` |


---

## 别名与位置对照（2.7.0）

| 旧 / 顶层别名（已弃用） | 新位置 |
| --- | --- |
| `session.stats` / `import` / `export` / `skill` / `wait` / `instructions.entry.*` / `log` | `experimental.session.*` |
| `generate.text` / `image` / `decisions` | `experimental.generate.*`（`video` 仅在 experimental） |
| `voice.models` / `session` | `experimental.voice.*` |
| `integration.wellknown.add` | `experimental.integration.wellknown.add` |
| `mcp.add` / `remove` / `connect` / `disconnect` / `client.token` | `experimental.mcp.*` |
| `file.write` / `watch` / `unwatch` | `experimental.file.*` |
| `usage.limits` | `experimental.usage.limits` |
| `config.update` | `experimental.config.update` |

其它入口：`client.rpc(definition)` 与 `client.rpc.call(...)`（第 15 章）、`client.event.subscribe(options)`（第 7 章）、`ClientError` 与 `isXxxError` 守卫（第 3 章）。
