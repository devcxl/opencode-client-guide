# 18 踩坑与排障手册

> 按"症状 → 可能原因 → 怎么确认 → 怎么修"组织。遇到问题时先在这里搜关键词。

## 1. 快速决策图

```mermaid
flowchart TD
    A["调用出问题了"] --> B{"有抛出异常吗?"}
    B -->|没有, 但结果不对/卡住| C{"是 prompt 之后读不到回答?"}
    C -->|是| C1["prompt 是入队返回; 等 execution.* 或 wait 后再读"]
    C -->|不是| C2["核对参数: location/字段名/默认 delivery"]
    B -->|有| D{"error instanceof ClientError?"}
    D -->|是| E{"reason?"}
    E -->|Transport| E1["网络/服务没起/被 abort; 查 cause.name"]
    E -->|UnexpectedStatus| E2["代理/路由/服务端 5xx; 看 cause.status"]
    E -->|UnsupportedContentType/MalformedResponse| E3["baseUrl 指错/被登录页或网关改写"]
    E -->|SseEventTooLarge| E4["事件过大, 查服务端"]
    D -->|否| F{"error._tag 是什么?"}
    F -->|UnauthorizedError| F1["认证头缺失/错误; Service.headers"]
    F -->|LocationNotFoundError| F2["目录不存在/不是服务器路径"]
    F -->|SessionNotFoundError| F3["sessionID 错/已删/连错服务器"]
    F -->|InvalidRequestError| F4["输入字段/格式/状态不允许; 看 message/kind"]
    F -->|其他 _tag| F5["查第 3 章错误表 + 对应章节"]
```

---

## 2. 连接与认证

| 症状 | 原因 | 确认 / 修复 |
| --- | --- | --- |
| `UnauthorizedError: Authentication required` | 没带认证头、密码/token 错、服务重启后密码变了 | 本机用 `Service.ensure()` + `Service.headers(endpoint)`；手动连接重新从服务启动日志/注册文件获取当前密码（不要把密码打进日志） |
| `ClientError: Transport: fetch failed` | 服务未启动、端口错、地址不可达、代理/证书问题 | `curl -i <baseUrl>/api/info`；检查 baseUrl 是否带了 `/api`（不需要）或路径前缀；容器/远端注意 `0.0.0.0` 需替换为可达主机 |
| 浏览器 `Failed to fetch` / CORS | 服务器未允许 Origin，或自定义头触发预检 | 服务端配置 CORS；前端不要直连带密码的本机服务（用后端代理或 ticket 机制） |
| 浏览器打包报 `node:fs`/`child_process` 找不到 | 在浏览器代码里导入了 `@opencode/client/service` | 主入口 `/effect` 是浏览器安全；`/service` 只在 Node 使用 |
| `Service.ensure` 报端口被占用 | 已有别的服务占用配置端口 | 复用现有服务；隔离测试用自定义 `file` + `command`（带 `--port`）+ 独立 XDG 环境（第 12 章） |
| `Service.ensure` 等很久后超时 | 启动命令挂住/路径不对/环境问题 | 检查 `command`、opencode 是否在 PATH、权限与数据目录、服务日志 |
| `discover()` 返回 `undefined` 但服务在跑 | 版本不匹配 / 未 ready / 注册文件路径不同 / 协议不兼容 | 检查 `version` 条件、XDG 路径、`/api/info` 是否 404；用 `ensure` 或显式 baseUrl |

---

## 3. 作用域与参数

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| `LocationNotFoundError` | 目录在服务器上不存在/不可访问；或把本机路径传给了远端服务器 | 用服务器视角的绝对路径；创建会话前先 `location.get` 校验 |
| 请求落到了"错误项目"（没报错但数据不对） | 作用域字段名写错，被当作省略 location，回退到服务器默认目录 | 对照第 4 章"作用域写法总表"：`location.directory` vs 顶层 `directory` vs `sessionID` vs `projectID`；不要用 `as any` 掩盖 |
| `InvalidRequestError: Expected Form.Field` | 表单字段用了不存在的 `type`（如 `"select"`） | 下拉用 `type: "string"` + `options`（第 9 章） |
| `InvalidRequestError: Expected a string starting with "ses"` | 传给 `sessionID` 的不是合法会话 ID（例如 `undefined`） | 检查异步返回值是否为空；使用 `Session.ID.make`（Effect）或服务端返回的 ID |
| 表单/权限位置参数对不上 | `form.list` 是全局（带 `location`），`session.form.list` 按会话（只带 sessionID） | 见第 9 章；`permission.list` 按会话，`permission.request.list` 按 location |

---

## 4. 对话、执行与等待

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| `prompt` 返回了但没回答 | 正常：prompt 只是入队（返回 `SessionInboxUser`） | 等 `execution.succeeded/failed/interrupted`，或 `experimental.session.wait`，或消费事件 |
| `prompt` 完立刻读 `message.list` 只有 user | 执行还没结束 | 同上；`message.list` 默认 `desc`，找 `idle`/最新 assistant 时注意顺序 |
| 等 `session.idle` 永远等不到 | ⚠️ 实测 2.4.5 + 2.5.1 普通执行不发 `session.idle`/`session.status` | 改等 `session.execution.*` 或 `experimental.session.wait` |
| `wait` 永远不返回 | 卡在权限/表单，或模型很慢 | 事件循环处理 `permission.asked` / `form.created`；给 wait 传 `AbortSignal.timeout`；用 `session.active()` / `permission.list` 诊断 |
| 默认顺序与预期不同 | `session.prompt` 默认 `delivery: "steer"`，会插队/合并处理 | 顺序批处理请显式 `delivery: "queue"`；需要调整已入队条目用 `inbox.update/cancel`（第 6 章） |
| 一次 `prompt` 对应多个 assistant 消息 | 工具调用会拆成多个 step，同一 execution 内多条 assistant | 正常；以 `idle` 消息或 execution 事件为结束信号，最终回答取最后一条 assistant 的 text |
| 多条 `prompt` 只触发一次 `execution.succeeded` | 执行循环一次消费了多条排队输入 | 正常（第 6 章实测）；不要把 execution 和 prompt 一一对应 |
| `session.generate` 后 `message.list` 为空 | 实测：本次 `generate` 调用没有写入会话转录 | 要记录/审计请用 `prompt`；或自行持久化 generate 的结果 |
| `interrupt` 返回 `{ interrupted: false }` | 调用时会话已经空闲/没有执行可中断 | 先 `session.active()` 或看状态；中断后检查 `inbox.list` 是否还有未投递输入 |
| 执行失败但 UI 没显示 | 只监听了文本事件没处理 `execution.failed` / `idle.outcome` | 监听三种终态事件，读取 `data.error` 或 `idle.error`（`SessionStructuredError`） |

---

## 5. 事件流

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| 订阅不到早期事件（如 `session.inbox.enqueued`、文本开头） | 事件不重放；先 prompt 后订阅 | **先开始消费事件并等 `server.connected`，再触发操作**；重连后拉快照 |
| 断线后事件没了 / 程序挂了 | Promise 入口不自动重连、不重放 | 自己实现重连循环（第 7 章）；Solid 用 `createClientConnection` |
| `session.text.delta` 收不到，业务事件正常 | `types` 过滤写错或类型不匹配 | 对照事件名表；先不传 `types` 调试；注意 `server.connected` 总会来 |
| 消费者报 "Event subscriber exceeded its 4096-event capacity" | 在 `for await` 里做慢操作，缓冲积压到 4096 | 事件循环里只做快速入队/分发；慢任务异步处理（第 7 章） |
| 事件越来越多、内存上涨 | 每个订阅者各自排队；不消费的订阅者/不取消的 signal | 页面离开时 abort/return 迭代器；最后一个订阅者离开会关闭共享连接 |
| 事件 `session.tool.called` 里没有工具名 | 实测该事件 data 没有 `name` | 用 `session.tool.input.started` 的 `id→name`，或结束后查 assistant 的 tool 块 |
| 事件里的 `data` 形状和文档/另一个版本不一样 | 服务端/客户端版本漂移，或事件是实验性 | 打印 `event.type` + `Object.keys(event.data)`；锁版本；以落库消息校准（`message.list`） |
| `event.subscribe({ headers })` 不生效/类型报错 | 事件订阅不接受 headers，只用 make 时的默认头 | 认证放 `OpenCode.make({ headers })`（第 3 章） |

---

## 6. 消息与转录

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| 消息顺序是反的 | 默认 `order: "desc"`（最新在前） | 传 `order: "asc"` |
| 翻页重复/漏 | cursor 来自不同筛选条件或与新的 limit/order 混用 | 保持相同的查询条件，cursor 原样传回；响应字段是 `cursor.previous` / `cursor.next`，分别对应两个方向 |
| 把思考过程当回答展示 | `content` 里同时有 `reasoning` 和 `text` | 回答只取 `type === "text"`；`reasoning` 单独渲染 |
| 工具调用展示为空/参数是字符串 | `state.status === "streaming"` 时 `input` 还是字符串 | 按状态渲染；完成后 `input` 才是对象，结果在 `state.content` |
| `message.list` 响应很大/浏览器卡顿 | 工具结果内联了文件 base64（图片等） | 限制 `limit`；分页；Solid store 用 `omitToolFileData`；启用 `withMediaRefs` + `experimental.media.get`（第 8 章） |
| 附件传了但模型没看到 | 格式不对（`uri` 不是合法 data URI/引用）、模型不支持该输入类型、或大小超出服务端/模型限制 | 检查模型 `capabilities.input`；先用小文本附件验证格式；查看入队/落库的 `files` 是否被正规化为 `{ data, mime, source }`；大文件改用媒体/blob 能力（第 8、16 章） |
| 在 `message.list` 找不到 `generate` 的内容 | 实测中 `session.generate` 没有写入会话转录 | 改用 `prompt` 或自己保存结果 |

---

## 7. 权限、表单与人工交互

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| 执行一直卡住 | 有未回复的 `permission.asked` 或未处理的表单/工具在等表单 | 查 `permission.list({sessionID})`、`session.form.list({sessionID})`、`form.list({location})`；让 UI 能处理待办 |
| 用户点了"总是允许"后权限范围过大 | `always` 保存的是请求里的 `save` 模式（实测 `save: ["*"]` 保存成 `read:*`） | 回复前展示 `save`；保存后用 `permission.saved.list/update/remove` 管理 |
| 权限请求重复/找不到 | 多个窗口同时回复；请求已处理 | 捕获 `PermissionNotFoundError`、`FormAlreadySettledError`、`FormNotFoundError` 并刷新列表 |
| 手动 `permission.create` 后 `always` 没保存规则 | 请求没有 `save` 字段 | 创建时传 `save: [...]`（第 9 章） |
| 表单回复报 `FormInvalidAnswerError` | 必填字段缺失、类型不对、值不在 options 里 | 用 `session.form.get` 拿字段定义校验；注意 `string` + `options`、`multiselect` 值是数组 |
| 自动同意权限导致安全事故，或批准了别的会话的请求 | 无条件 `once`；没有按 `sessionID` 过滤 | 默认人工确认；先判断 `event.data.sessionID === targetSessionID`；按 `action/resources/save/source` 做严格白名单策略，敏感操作必须人工确认（第 9、17 章） |

---

## 8. 文件、Shell、PTY、VCS

| 症状 | 原因 | 修复 |
| --- | --- | --- |
| `file.read` 结果不是字符串 | 返回 `Uint8Array` | `new TextDecoder().decode(bytes)` |
| `file.write` 报 payload 类型错 | 只接受 `Uint8Array`/`Blob` | 字符串用 `TextEncoder().encode` |
| `pty.connect.token` 返回 `ForbiddenError: Invalid PTY connect token request` | 没传 `"x-opencode-ticket": "1"`（实测必须） | 在输入里加该字段；WebSocket URL 带 `ticket`、`location[directory]`、`cursor` |
| PTY WebSocket 收到的第一帧二进制看不懂 | 是控制帧：`0x00` + JSON（实测 `\0{"cursor":0}`） | 文本帧才是终端输出；按帧类型分别处理 |
| `shell.output` 每次拿到的都是同一段 | 没用上次返回的 `cursor` 增量读取 | 保存并传入 `cursor`；结合 `status` 判断结束 |
| 把 `session.shell` 当同步命令用 | 它立即返回，结果异步进事件/消息 | 等 `session.shell.ended` 或轮询 `shell.output`（第 11 章） |
| `worktree.*` 报 `ProjectNotFoundError` | 传的是 sessionID/目录而不是 projectID | 从 `location.get` 或 `session.projectID` 取 `projectID` |
| 修改配置后 `agent.list`/`model.list` 还是旧值 | Location 缓存 | `location.reload()` 后重试；确认项目配置文件已保存 |

---

## 9. Effect / Solid / RPC / MCP 专属

| 场景 | 症状 | 修复 |
| --- | --- | --- |
| Effect | 运行时报缺少 `HttpClient` 服务 | `Effect.provide(FetchHttpClient.layer)` 并用 `Effect.provideService` 注入带认证的 `HttpClient` |
| Effect | 类型报 `string` 不能赋给 `AbsolutePath`/`Location.Ref` | 用 `.make(...)` 构造 Schema 值（`AbsolutePath.make`、`Location.Ref.make`、`Session.ID.make`） |
| Effect | 照搬 Promise 的 `file.read` 发现没有 | Effect 入口 2.7.0 缺部分方法；查 `dist/effect/client.d.ts`，或改用 Promise 入口 |
| Effect | Stream 漏事件 / 失败时永久等待 | Stream 是惰性的，`run*` 才连接；`forkChild` 后要用 `Deferred` 等 `server.connected` 再 prompt，并订阅 `succeeded/failed/interrupted` 三种终态，外层加 `Effect.timeout`（第 13 章） |
| Solid | `createData`/`createClientConnection` 报错或无法清理 | 必须在 Solid 响应式根（`createRoot`/组件）内调用，内部依赖 `onCleanup` |
| Solid | store 一直为空/不更新 | 没有主动 `sync`；或者事件总线没实现 `listen`/`on` 之一；或 `connection` 尚未 `connected` 时刷新被跳过 |
| RPC | 调用返回 `rpc.unavailable` / `rpc.method_not_found` | 服务端没加载实现该 RPC 的插件或方法名错；客户端 import 契约不会注册 |
| RPC | handler 里 `ctx.error is not a function` → `rpc.internal` | 用 handler 第二个参数 `context.error(...)`，不是插件 `ctx`（实测踩坑） |
| RPC | 声明错误 catch 不到 `Error` 字段 | Promise 客户端抛的是普通对象 `{ type, message, data? }`（实测），不是 `Error` 实例 |
| MCP | 连接 401/404、路径重复 | `connectClientMcp` 的 `url` 传服务器基地址（可带 `?ticket=`），不要传 `/api/experimental/client-mcp` 完整路径 |
| MCP | 浏览器连不上 | 浏览器不能带握手 headers，先 `experimental.mcp.client.token({ name, location, "x-opencode-ticket": "1" })` 拿 ticket 放 URL query |
| MCP | 模型调不到客户端工具 | 确认 socket 保持连接、name 与工具名合法、工具已通过 `tools/list`；查服务端日志 "mcp client attached" |

---

## 10. 版本漂移：本指南实测到的真实差异

| 现象 | 说明 |
| --- | --- |
| 客户端 2.4.5 连服务端 2.5.1 | 核心链路（会话、prompt、事件、权限、表单、文件、shell、PTY、RPC、MCP、Effect、Solid）实测可用（2026-12-18 完整验证） |
| 客户端 2.7.0 连服务端 2.7.0 | 可运行示例（quickstart / one-shot / stream-chat / Effect / Solid）复测通过；2.6.x 完整行为未逐项复测 |
| `plugin.gui` 返回值 | 2.6.x 破坏性变更：`PluginGuiBundle` 去掉 `code`，改为 `directory` + `manifest` + `files?`；读取 GUI 插件包的代码需同步调整 |
| `experimental.session.asset` | 需服务端开关 `session_asset`：未开启返回 `ServiceUnavailableError` |
| `experimental.secret.*` / `env_secret.updated` | 2.6.7 已从客户端移除（含 `experimental.env_secrets` 配置项）；旧代码需改用 `credential.*` 或服务端环境变量 |
| `experimental.location.scratch` | 2.7.0 已从客户端移除（2.6.6/2.6.7 曾短暂提供） |
| `experimental.automation.create` | `prompt` 动作必须绑定会话（创建时传 `sessionID`，或在 `action.to` 指定 `{ session }` / `{ subagent }`）；`timeout` 只允许用于 `code` / `shell` 动作 |
| `experimental.session.side.create` 报 `Cannot fork empty session` | 父会话没有任何消息历史 | 先让主会话至少完成一次 prompt/message，再创建 side thread |
| `session.idle` / `session.status` | 类型存在，但本次普通执行实测未观察到；改用 `session.execution.*` / `wait` / `idle` 消息 |
| `session.generate` | 返回结果但本次实测**未写入会话转录**（2.5.1 下 transcript 为空） |
| 归档列表 | `archived: true` 才只返回归档；不传时归档会话仍在列表中（2.5.1 实测） |
| 官方文档 vs 包 | 文档里 Effect 示例装 `effect@4.0.1`，但包 peer 要求 `4.1.0`；个别文档示例比包新/旧（如 RPC 文档描述与 2.4.5 插件包细节差异） |
| 别名 | 很多 `session.*`/`file.*`/`mcp.*` 顶层方法是实验方法的 `@deprecated` 别名，下一个小版本可能移除 |
| 官方文档生成 | 以 `node_modules/@opencode/client/dist/**/*.d.ts` 为准；升级时重新跑集成测试 |

**应对**：锁定 `@opencode/client` 与服务端版本；在 CI 里保留一条"关键路径冒烟"（建会话 → prompt → 事件收尾 → 读消息）；实验/别名接口包一层适配器。

---

## 11. 安全清单

- [ ] 服务密码 / token 只在环境变量或密钥管理里，不写进代码、不打印、不提交。
- [ ] 自定义 `fetch` / 日志只记录方法、路径、状态、耗时；不要打印完整 headers/body（可能含 prompt、附件、密码）。
- [ ] 浏览器不直接持有本机后台服务密码；通过后端代理或 ticket。
- [ ] 多租户/多用户后端对 `directory`、`sessionID`、`projectID` 做授权校验，防止越权访问服务器任意目录/会话。
- [ ] 权限默认人工确认；自动同意只用于经过验证的精确白名单（不要用"路径不含 .."这类判断），并注意 `always` 会保存 `save` 里的模式。
- [ ] `Service.stop` / `session.remove` / `revert.commit` / `file.write` / `automation.*` 等破坏性操作要有明确确认与审计。
- [ ] 不要把 `provider.list` / `config.get` 原始数据透传到前端（可能含 apiKey/baseURL/headers）。
- [ ] 事件流/日志脱敏：工具输入输出可能包含用户文件内容与密钥。

---

## 12. 练习

1. 故意触发 5 种不同的错误（Unauthorized、LocationNotFound、SessionNotFound、ClientError Transport/abort、InvalidRequestError），用第 3 章的 `describeError` 打印人类可读信息。
2. 复现"晚订阅漏事件"：先 prompt 等 200ms 再订阅，观察缺少哪些事件；再改成先订阅等 `server.connected` 后触发，对比结果。
3. 复现"慢消费者 4096 容量"（可用较小测试或模拟大量事件，谨慎操作），记录报错信息，并写出把处理移出事件循环的修复方案。
4. 对照第 10 节版本漂移表，检查你正在使用的客户端/服务端版本，列出需要复核的行为清单。

下一章：[19 速查表](19-cheatsheet.md) —— 考前小抄。
