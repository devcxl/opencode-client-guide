# 01 心智模型：你在和什么样的系统打交道

## 本章你会学会

- OpenCode v2 里"服务器 / 客户端 / 会话 / 执行"各是什么角色
- 为什么 `@opencode/client` 和普通"调一次接口拿一个结果"的 SDK 不一样
- v1 的 `@opencode-ai/sdk` 与 v2 的 `@opencode/client` 有哪些本质差异
- 后面所有章节会反复出现的十几个名词
- `@opencode/client` 各个入口分别解决什么问题

---

## 1. 一句话结论

**OpenCode v2 是一个常驻服务器（server）+ 多种前端（TUI、Desktop、Web、插件、你写的程序）的架构。`@opencode/client` 是这些前端用来操作服务器的 HTTP / SSE / WebSocket 客户端库，它本身不运行模型、不管理会话状态。**

```mermaid
flowchart LR
    subgraph clients["客户端（可以有很多个，同时连同一个服务器）"]
        C1["你的 Node 脚本<br/>@opencode/client"]
        C2["官方 TUI / Desktop / Web"]
        C3["插件（进程内也能拿到 client）"]
    end

    subgraph server["OpenCode Server（共享、有状态、常驻）"]
        API["HTTP API<br/>/api/session /api/model ..."]
        EV["SSE 事件流<br/>/api/event"]
        WS["WebSocket<br/>PTY / 客户端 MCP"]
        LOC["Location 注册表<br/>目录 → Project / Workspace"]
        SES["Session 存储<br/>消息 / 收件箱 / 权限 / 表单"]
        RUN["执行引擎<br/>Agent + 工具 + 模型"]
    end

    subgraph ext["外部世界"]
        LLM["模型 Provider<br/>OpenAI / Anthropic / 本地 ..."]
        FS["文件系统 / Git / Shell / PTY"]
    end

    C1 --> API
    C2 --> API
    C3 --> API
    C1 -. 订阅事件 .-> EV
    C2 -. 订阅事件 .-> EV
    API --> LOC
    API --> SES
    API --> RUN
    RUN --> LLM
    RUN --> FS
    RUN -. 发布事件 .-> EV
    C1 -. 终端 / 自定义工具 .-> WS
```

要点：

1. **服务器是共享的**。同一个 OpenCode 后台服务可以同时被 TUI、桌面端、两个脚本、一个 Web 面板使用；按目录（Project）和会话（Session）隔离数据，而不是"一个连接一个 Agent"。
2. **大多数调用是同步的 CRUD，但"对话"是异步的**：
   - `session.create`、`message.list`、`model.list` 这类是普通请求 → 立即返回结果。
   - `session.prompt` 只是把输入放进会话的收件箱 → 立即返回"入队凭证"；AI 的回答由服务器的执行引擎异步产生，通过**事件流**实时通知，最后**落库**成消息。
3. **事件是"实时广播"，不是可靠消息队列**：只发一次、不重放、断线不自动重连（Promise 入口）；重连后要靠普通 API 重新对齐状态。

> 这三点想清楚了，后面 90% 的困惑会消失。比如"为什么 `prompt` 不返回回答？""为什么我断线重连后事件没了？""为什么改完配置要重新 `location.get`？"——都是这三个特性的直接结果。

---

## 2. 你在操作什么：三个层次

把 OpenCode v2 的东西分成三层，找 API 时就不会迷路：

| 层次 | 代表对象 | 典型 API | 类比 |
| --- | --- | --- | --- |
| 目录 / 工作区层 | Location、Project、Worktree、VCS、文件、PTY、Shell、配置、Agent/模型目录 | `location.get`、`file.*`、`vcs.*`、`agent.list`、`model.list`、`command.list` | 打开某个项目文件夹后的"环境" |
| 会话层 | Session、Inbox、Message、Permission、Form、Revert、Usage | `session.create`、`session.prompt`、`message.list`、`permission.reply`、`session.form.*` | 一次具体的对话 / 任务 |
| 执行与事件层 | Execution、Step、Event、RPC 事件、Tool 调用 | `event.subscribe`、`session.execution.*` 事件、`session.interrupt` | 对话进行时的"现场直播" |

大多数业务代码的骨架都是：

```
选一个 Location（目录）
  → 在目录里查模型 / Agent / 命令（可选）
  → 创建 Session
  → 订阅事件（或直接用 wait）
  → 往 Session 里 prompt（可能多次，steer / queue）
  → 处理权限 / 表单等人工交互
  → 收集流式增量 & 读取最终消息
  → 归档 / 删除 / 保留 Session
```

---

## 3. v1 → v2：不是升级包名，而是换了编程模型

很多人是从 v1 的 `@opencode-ai/sdk` 过来的，这里把关键差异列清楚：

| 维度 | v1（`@opencode-ai/sdk`） | v2（`@opencode/client`） |
| --- | --- | --- |
| 包名 | `@opencode-ai/sdk`、`@opencode-ai/plugin` | `@opencode/client`、`@opencode/plugin`、`@opencode/schema`、`@opencode/protocol` |
| 客户端创建 | `createOpencodeClient({ baseUrl })` | `OpenCode.make({ baseUrl, headers, fetch })` |
| 参数形态 | 嵌套路径 + body：`session.prompt({ path: { id }, body: { ... } })` | **扁平参数**：`session.prompt({ sessionID, text, ... })` |
| 生成来源 | 独立 SDK 定义 | 由服务器的 Effect `HttpApi` 契约生成；Promise 与 Effect 两个入口 |
| 作用域 | 一个客户端往往默认一个目录 | 服务器共享；**每次调用显式带 `location: { directory }`**（不同 API 字段名略有差异，见第 4 章） |
| 事件 | `event.subscribe()` 给旧式事件，payload 常用 `properties` | 事件类型约 100 个；payload 用 `data`；持久事件带 `durable` 元信息；客户端内共享一条 SSE 连接并支持类型过滤 |
| 对话输入 | 直接 `prompt` 发一次请求 | **收件箱模型**：`prompt` 入队，`delivery: "steer" \| "queue"` 控制何时投递；执行可能一次消费多条输入 |
| 错误 | 主要靠 HTTP 状态 / 错误对象 | 两类：传输/协议层 `ClientError`（有 `reason`）；业务层带 `_tag` 的声明错误（如 `SessionNotFoundError`），可用 `isXxxError` 守卫 |
| 额外入口 | 无 / 很薄 | `@opencode/client/effect`（Effect + Schema + Stream）、`/solid`（Solid 响应式 store）、`/service`（本机服务生命周期）、`/mcp`（客户端托管工具）、`/rpc`（插件 RPC 类型化子客户端） |
| 插件 SDK | `Plugin` 函数返回 hooks 对象 | `Plugin.define({ id, setup(ctx) })`，`ctx` 同时是客户端和插件扩展点（详见本仓库之外的相关指南） |

⚠️ **不要混着用**：v1 的 `{ path, body }` 写法在 `@opencode/client` 里完全无效；v2 的扁平参数也不适用于 v1 包。

---

## 4. 核心名词表（先混个脸熟）

| 名词 | 人话解释 | 关键 API / 事件 |
| --- | --- | --- |
| **Server（服务器）** | 常驻的 OpenCode 后端进程（`opencode serve` / 后台服务），持有数据库、会话、执行引擎和事件总线 | `server.info`、`Service.ensure` |
| **Endpoint（端点）** | 连接服务器需要的 `url` + 可选 Basic Auth 凭据 | `Service.discover` / `Service.ensure` 的返回值 |
| **Location（位置）** | 服务器上的一个工作目录上下文；通常一个项目目录就是一个 Location，可附带 `workspaceID` | 所有请求里的 `location: { directory }`、`location.get` |
| **Project（项目）** | Location 解析后对应的规范化项目（Git 仓库或目录），有稳定 `projectID` | `location.get` 返回的 `project`、`project.list` |
| **Session（会话）** | 一次持续对话 / 任务的容器：有标题、模型、Agent、项目、消息、收件箱、权限、花费、结果 | `session.*`、`session.created` 等事件 |
| **Inbox（收件箱）** | 会话里"已提交但尚未被处理器取走"的输入队列，条目类型有 user / synthetic / compaction / move | `session.prompt` 返回值、`session.inbox.*`、`session.inbox.*` 事件 |
| **Prompt（提示输入）** | 一条用户输入；可以带文本、附件（files）、agent / skill 提及、metadata、delivery 策略 | `session.prompt` |
| **Delivery（投递策略）** | `"steer"`：下一个 step 边界插队注入（默认）；`"queue"`：等 steer 全部处理完再投递 | `session.prompt({ delivery })`、`session.inbox.update` |
| **Execution（执行）** | 一次"把收件箱里的输入处理到空闲"的完整运行循环；可能包含多次模型调用（多个 step），也可能一次处理多条排队的输入 | `session.execution.started/succeeded/failed/interrupted`、`session.active()` |
| **Step（步骤）** | 执行里的一次模型调用（带一轮工具调用机会）；一个 assistant 消息对应一个 step | `session.step.started/first-token/streamed/ended/failed`、`session.step.*` |
| **Message（消息）** | 落库到会话转录里的记录：user / assistant / idle / shell / compaction / synthetic / system / skill / 切换记录等 | `message.list`、`session.message.get`、`session.context` |
| **Assistant 内容块** | assistant 消息的 `content` 数组：`text`、`reasoning`、`tool`（工具调用及状态） | 事件 `session.text.*`、`session.reasoning.*`、`session.tool.*` |
| **Event（事件）** | 服务器通过一条 SSE（Server-Sent Events，一种沿 HTTP 单向持续推送文本流的协议）连接推送的实时通知；分持久事件（带 `durable`）和临时增量（delta 等） | `client.event.subscribe` |
| **Permission（权限）** | Agent 调用工具前需要用户批准的请求；决策 `once` / `always` / `reject` | `permission.asked/replied`、`permission.*` |
| **Form（表单）** | 需要用户填写一组结构化字段的交互请求（不是简单的同意/拒绝） | `session.form.*`、`form.created/replied/cancelled` |
| **Tool（工具）** | Agent 可调用的能力（读文件、Shell、MCP 工具、插件工具等）；工具调用会产生 `tool` 内容块与 `session.tool.*` 事件 | `session.tool.*` 事件、`Tool` 类型 |
| **Shell（非交互命令）** | 服务器上的一次性后台命令任务：有 `shellID`、输出文件、状态 `running/exited/timeout/killed` | `shell.*`、`session.shell` |
| **PTY（伪终端）** | 可交互的终端会话，通过 WebSocket 双向收发；分普通 PTY 与 persistent PTY | `pty.*`、`pty.connect.token` + WebSocket |
| **RPC** | 插件在服务器上注册的自定义类型化方法/事件，客户端用 `client.rpc(definition)` 调用 | 第 15 章 |
| **Client MCP** | 反向 MCP：你的客户端通过 WebSocket 把自己的工具提供给服务器上的模型调用 | `@opencode/client/mcp`、第 15 章 |

---

## 5. 一次对话的完整旅程

下面这张时序图是**实测**一次普通对话的真实事件顺序（`deepseek-v4.1-flash-free`，无工具调用）：

```mermaid
sequenceDiagram
    autonumber
    participant App as 你的客户端
    participant API as HTTP API
    participant Bus as 事件流(SSE)
    participant Engine as 执行引擎

    App->>Bus: 1. event.subscribe()（异步迭代开始消费时真正连接）
    Bus-->>App: server.connected（连接就绪标记）
    App->>API: 2. session.create({ location: { directory } })
    API-->>App: SessionInfo（id、projectID、默认 model 等）
    Bus-->>App: session.created（data.sessionID）
    App->>API: 3. session.prompt({ sessionID, text, delivery? })
    API-->>App: SessionInboxUser（id、delivery，默认 steer）——注意不是回答
    Bus-->>App: session.inbox.enqueued
    Engine->>Engine: 4. 发现有输入且会话空闲 → 启动 execution
    Bus-->>App: session.execution.started
    Bus-->>App: session.inbox.delivered（输入从收件箱取走）
    Bus-->>App: session.step.started（assistantMessageID、agent、model）
    Bus-->>App: session.step.first-token
    Bus-->>App: session.text.started（ordinal=0）
    Bus-->>App: session.text.delta（delta 文本片段，可能多条）
    Bus-->>App: session.text.ended（完整 text）
    Bus-->>App: session.step.streamed
    Bus-->>App: session.step.ended（finish、tokens、cost）
    Bus-->>App: session.usage.updated（会话累计 tokens、cost）
    Bus-->>App: session.execution.succeeded
    App->>API: 5. message.list({ sessionID, order: "asc" })
    API-->>App: [user, assistant, idle]（idle 的 outcome = succeeded）
```

实测的 `message.list` 最终内容（`order: "asc"`）：

```jsonc
[
  { "type": "user", "text": "Say only: ok", ... },
  { "type": "assistant", "content": [{ "type": "text", "text": "ok" }], "finish": "stop", ... },
  { "type": "idle", "outcome": "succeeded", ... }
]
```

如果模型调用了工具，中间会穿插 `session.tool.input.started → input.delta → input.ended → tool.called → tool.success/failed`；如果工具需要审批，会先出现 `permission.asked`，你调用 `permission.reply` 后才继续。第 6、9 章会展开。

> ⚠️ **实测提醒**：客户端类型里定义了 `session.status` 和 `session.idle` 事件，但在"客户端 2.4.5 + 服务端 2.5.1"的普通执行中，我们**只观察到** `session.execution.*` 事件和持久化的 `idle` 消息，没有收到 `session.status` / `session.idle`。因此判断"是否跑完"请优先用 `session.execution.succeeded/failed/interrupted`（或 `experimental.session.wait`），不要只等 `session.idle`。

---

## 6. 入口地图：各管一摊

`@opencode/client@2.6.6` 的主要入口与能力：

| 导入路径 | 运行时 | 依赖 | 什么时候用 |
| --- | --- | --- | --- |
| `@opencode/client`（等价 `./promise`） | Promise + `fetch` + async iterable | 无 Effect / Solid 依赖，浏览器安全 | **默认首选**。绝大多数应用、脚本、Web 后端、浏览器前端 |
| `@opencode/client/service` | Promise（Node API） | Node 内置模块 | 需要自动发现 / 启动 / 停止本机后台服务（Node 环境） |
| `@opencode/client/effect` | Effect + Schema + Stream | `effect@4.1.0` + 环境提供的 `HttpClient` | 项目本来就用 Effect；需要类型化错误通道、Schema 解码、Stream、结构化取消 |
| `@opencode/client/effect/service` | Effect 版服务生命周期 | `effect` + `FileSystem` | Effect 项目里管理本机服务 |
| `@opencode/client/solid` | Solid 响应式 store | `solid-js >= 1.9` | 用 Solid 做客户端（类似官方 TUI/Desktop 的场景），需要现成的会话/消息/目录同步 store |
| `@opencode/client/mcp` | 独立小程序（约 2KB） | 浏览器/Node 自带 `WebSocket` | 想让服务器上的模型调用**你客户端里**的工具（实验性） |
| 插件 RPC 契约（`client.rpc(definition)`） | 内置在 Promise / Effect 客户端 | 无 | 调用服务器插件暴露的自定义类型化方法、订阅其事件 |

> 📦 `package.json` 实际导出的子路径：`.`（= `./promise`）、`./promise`、`./promise/api`、`./service`、`./solid`、`./effect`、`./effect/api`、`./effect/service`、`./mcp`。**没有** `./promise/client` 或 `./rpc` 这类子路径；RPC 是 `client.rpc(definition)` 内置在客户端里的方法（契约类型来自 `@opencode/schema/rpc`）。指南推荐用主入口 + `./service`；类型可从主入口 `import type { SessionApi } from "@opencode/client"` 拿（`./promise/api` 是等价来源）。

---

## 7. 用"角色"理解异步：三个"谁在动"

初学者最容易混淆"我调用了谁、谁在干活"。记住：

- **你在动**：创建会话、投递输入、回答权限、取消输入、中断执行、读消息、改标题/归档。
- **服务器执行引擎在动**：消费收件箱、调用模型、执行工具、产生流式增量、写消息、发事件；你只能通过事件观察它，通过 `interrupt` 等少数入口影响它。
- **模型在动**：严格来说模型只在"step 内"生成 token 和决定工具调用；它不能直接改数据库，一切都由服务器执行引擎代理。

所以客户端永远不要假设"我 `prompt` 完就轮到我了"。正确姿势是：

1. 先订阅事件（或准备好等待机制）；
2. 再触发（`prompt`）；
3. 对事件做增量渲染、对权限/表单做响应；
4. 以"持久事件 / 消息落库"为准做最终状态校准（事件可能漏，消息不会）。

---

## 自测：合上指南能不能答上来

1. 用一句话解释 `session.prompt()` 的返回值是什么，它**不是**什么。
2. 同一个 OpenCode 服务器同时给两个不同项目干活，客户端靠什么区分它们？至少说出两个字段。
3. 为什么说事件流"只适合做实时增量，不适合做唯一数据源"？断线重连后你应该做什么？
4. 一个 `execution` 里可能有几个 `step`？`idle` 消息和 `session.execution.succeeded` 是什么关系？
5. `@opencode/client/effect` 和 `@opencode/client` 是什么关系？什么时候值得换入口？

参考答案（先自己想）：

1. 返回 `SessionInboxUser`（入队凭证：id、sessionID、payload、delivery 等）；不是 assistant 回答，也不代表执行完成。
2. `location: { directory }` / `directory` 筛选 / `projectID` / `subpath`；会话信息里也有 `location`、`projectID`。
3. 因为事件不重放、Promise 入口不自动重连，断线期间的事件会永久丢失；重连后要重新 `message.list` / `session.get` / `inbox.list` 等对齐状态，再继续消费事件。
4. 一个 execution 可包含多个 step（每次模型调用一个 step，对应一个 assistant 消息），也可能一次消费多条排队输入；`idle` 消息是执行结束后持久化进转录的"空闲记录"，`outcome` 说明 succeeded/failed/interrupted。
5. 同一 HTTP 契约的两种表现层：Promise 更轻、零 Effect 依赖；Effect 返回带类型的 Effect/Stream、用 Schema 解码、错误进错误通道。项目是 Effect 栈或需要这些特性时再换。

下一章：[02 快速上手](02-quickstart.md) —— 真正把第一个程序跑起来。
