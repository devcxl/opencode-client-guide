# 可运行示例（`@opencode/client@2.6.6`）

这些示例位于仓库的 `examples/` 目录，与指南正文一一对应，并在隔离的 `opencode v2.6.4` 服务器上实测通过（2.6.6 客户端复测；完整历史记录见验证记录）（见[验证记录](/reference/verification)）。

## 安装与运行

```bash
cd examples
npm install        # 或 bun install
npm run quickstart
npm run one-shot -- "Reply with exactly: one-shot works"
npm run stream-chat -- "解释这个仓库"
npm run effect
npm run solid
npm run typecheck  # 只做类型检查（typecheck.ts 不会被运行）
```

### 连接方式

- 默认（不设 `OPENCODE_URL`）：用 `Service.ensure()` 连接本机后台服务（没有会启动 `opencode serve --service`），在**当前目录**（或 `OPENCODE_DIRECTORY`）创建会话。
- 显式服务器：

  ```bash
  export OPENCODE_URL=http://127.0.0.1:47821
  export OPENCODE_PASSWORD=...            # 可选，Basic Auth（用户名固定 opencode）
  export OPENCODE_DIRECTORY=/path/to/project
  npm run quickstart
  ```

> ⚠️ 示例会创建真实会话：`one-shot`、`effect-client`、`solid-store` 在成功结束后会删除自己创建的会话；`quickstart`、`stream-chat` 会保留（方便你去查转录）。`solid-store` 若等待 `idle` 超时或执行未成功，会**保留**会话并报错（它可能仍在服务器上运行）。不要在生产服务器上随意运行；不要提交密码到仓库。

`stream-chat` 默认在终端询问权限；非交互环境默认拒绝，只有显式设置 `OPENCODE_AUTO_APPROVE=1` 才对该会话的权限自动回复 `once`。`OPENCODE_TIMEOUT_MS` 可调整等待执行的超时（默认 120000ms）。

## 文件说明

| 文件 | 对应章节 | 演示内容 |
| --- | --- | --- |
| `lib.mjs` | [02 快速上手](/guide/02-quickstart) / [03 客户端与请求](/guide/03-client-and-requests) | 连接封装（Service.ensure 或 `OPENCODE_URL`）、提取 assistant 文本 |
| `quickstart.mjs` | [02 快速上手](/guide/02-quickstart) | 建会话 → prompt → `experimental.session.wait` → `message.list` 读回复 |
| `one-shot.mjs` | [06 发送消息与执行](/guide/06-prompt-and-execution) / [17 常见任务配方](/guide/17-recipes) | 一次性任务，检查 `idle.outcome`，`finally` 删除会话 |
| `stream-chat.mjs` | [06 发送消息与执行](/guide/06-prompt-and-execution) / [07 事件流](/guide/07-events) / [09 权限与表单](/guide/09-human-in-the-loop) | 先订阅 SSE（等 `server.connected`）→ prompt → 流式文本 → 权限交互（默认询问/非交互拒绝，`OPENCODE_AUTO_APPROVE=1` 才自动 `once`）→ 超时/失败处理 → `execution.*` 收尾；`OPENCODE_TIMEOUT_MS` 可调执行超时（默认 120000） |
| `effect-client.mjs` | [13 Effect 客户端](/guide/13-effect-client) | Effect 入口 + `FetchHttpClient` + 认证 `HttpClient` + `AbsolutePath`/`Location.Ref` |
| `solid-store.mjs` | [14 Solid 客户端](/guide/14-solid-client) | `createClientConnection` + 事件总线 + `createData` 的响应式 store |
| `typecheck.ts` | 全文类型用法 | 只做编译检查：Promise 客户端、事件收窄、错误守卫、RPC、MCP、Effect、Solid |
| `package.json` | — | 依赖：`@opencode/client@2.6.6`、`effect@4.1.0`、`@effect/platform-node@4.1.0`、`solid-js@^1.9.12` |

## 实测输出（隔离服务器，节选）

```text
=== quickstart
已入队：msg_...（delivery=steer）
回复：我是 OpenCode 提供的 Big Pickle（big-pickle）AI 编程助手模型。
=== stream-chat
会话：ses_...
Got it — the stream is working. What would you like to do next?
[session.execution.succeeded]
[transcript] Got it — the stream is working. What would you like to do next?
=== effect
server 2.6.4
answer: effect works
=== solid
session: ses_...
idle message outcome: succeeded
message types: [ 'user', 'assistant', 'idle' ]
answer: solid works
disposed
```

更完整的输出（包括权限交互、类型检查、RPC、MCP 等）见[验证记录](/reference/verification)。
