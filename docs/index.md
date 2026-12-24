---
layout: home

hero:
  name: OpenCode v2 Client SDK
  text: 从快速上手到学透
  tagline: 基于 @opencode/client 2.6.7 的中文指南 —— 概念、调用方式、事件流、权限表单、Effect / Solid / RPC / MCP，全部围绕真实可运行的代码展开。
  image:
    src: /logo.svg
    alt: OpenCode Client Guide
  actions:
    - theme: brand
      text: 从零开始
      link: /guide/01-mental-model
    - theme: alt
      text: 5 分钟快速上手
      link: /guide/02-quickstart
    - theme: alt
      text: API 地图
      link: /reference/api-map

features:
  - icon: 🧭
    title: 由浅入深
    details: 五个学习阶段：心智模型 → 跑通第一个程序 → 吃透 Prompt / Inbox / Execution / Step → 扩展周边能力与进阶入口 → 实战配方与速查。
  - icon: ✅
    title: 实测驱动
    details: 核心结论都在隔离的 OpenCode 服务器上跑通验证，并附验证记录；示例已用客户端 2.6.7 + 服务端 2.6.4 复测，未端到端验证的项目会明确列出，不把猜测写成结论。
  - icon: 🧠
    title: 不只讲 API
    details: 讲清"为什么"和"适用场景"：steer vs queue、wait vs 事件、权限 vs 表单、Shell vs PTY、Promise vs Effect、RPC vs 客户端 MCP。
---

## 30 秒版本

```ts
import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"

// 1. 找到（或启动）本机 OpenCode 后台服务
const endpoint = await Service.ensure()
const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })

// 2. 在某个目录下创建会话
const session = await client.session.create({
  location: { directory: "/path/to/project" },
})

// 3. 发消息：它只是"入队"，不会同步返回 AI 回答
await client.session.prompt({ sessionID: session.id, text: "解释一下这个项目" })

// 4. 等执行结束，再读落库的消息（实时流式输出请读第 6、7 章）
await client.experimental.session.wait({ sessionID: session.id })
const page = await client.message.list({ sessionID: session.id, order: "asc" })
console.log(page.data.findLast((m) => m.type === "assistant"))
```

记住这句话，后面会反复用到：**OpenCode v2 客户端不是在本地调用一个"问答函数"，而是在操作一个共享的、带状态的服务器。** `prompt` 是往会话收件箱投递输入，真正的回答由服务器上的执行循环产生，通过事件流和消息记录交给你。

## 版本基线

本指南对照真实安装的包逐项阅读类型与源码，并在隔离的 OpenCode 服务器上跑通后写成。

| 组件 | 版本 | 说明 |
| --- | --- | --- |
| `@opencode/client` | **2.6.7** | 本指南的主角，包含 Promise / Effect / Solid / Service / MCP 入口与内置的 RPC 子客户端能力 |
| `@opencode/schema`、`@opencode/protocol` | 2.6.7 | 客户端依赖，Effect 入口会重导出其中的 Schema |
| `opencode` 服务端 | **2.6.4** | 用来做端到端实测（客户端 2.6.7 连 2.6.4 可正常工作；核心行为首测记录基于 2.4.5 + 2.5.1） |
| Node.js | 24.22.3 | 示例运行环境 |
| `effect` | 4.1.0 | `@opencode/client/effect` 的 peer dependency |
| `solid-js` | peer `>=1.9.0`（实测 1.9.12） | `@opencode/client/solid` 的可选 peer |

> ⚠️ **版本漂移是 v2 的常态**。客户端与服务端版本号不完全同步、实验性接口随时可能改、官方文档偶尔落后于包。写代码前先看 `node_modules/@opencode/client/package.json` 和 `dist/**/*.d.ts`；升级时锁版本并跑集成测试。本指南中标注"实测"的行为以验证记录中注明的版本为准：完整验证首测于 2.4.5 + 2.5.1，2.6.7 更新后已用示例脚本复测核心链路。

## 推荐学习路径

按阶段来，不要一上来啃 API 列表：

| 阶段 | 章节 | 你会得到什么 |
| --- | --- | --- |
| ① 建立心智模型 | [01 心智模型](/guide/01-mental-model) · [02 快速上手](/guide/02-quickstart) · [03 客户端与请求](/guide/03-client-and-requests) · [04 Location 与作用域](/guide/04-locations) | 知道每个概念对应什么、请求怎么发、错误怎么看、为什么到处要传目录 |
| ② 核心：会话与执行 | [05 会话](/guide/05-sessions) · [06 发送消息与执行](/guide/06-prompt-and-execution) · [07 事件流](/guide/07-events) · [08 消息与转录](/guide/08-messages) · [09 权限与表单](/guide/09-human-in-the-loop) | 能写出完整的流式对话、等待结束、处理审批和表单、断线恢复 |
| ③ 周边能力 | [10 模型/Agent/命令等目录](/guide/10-catalog-models-agents-commands) · [11 文件/VCS/Shell/PTY](/guide/11-files-vcs-shell-pty) · [12 本机服务生命周期](/guide/12-local-service) | 会选模型/Agent、读写文件、跑命令、连终端、管理本机服务 |
| ④ 进阶入口 | [13 Effect 客户端](/guide/13-effect-client) · [14 Solid 客户端](/guide/14-solid-client) · [15 RPC 与客户端 MCP](/guide/15-rpc-and-mcp) · [16 实验性与长尾 API](/guide/16-experimental-and-longtail) | 知道什么时候该换入口，以及各入口的差异和坑 |
| ⑤ 实战与查阅 | [17 常见任务配方](/guide/17-recipes) · [18 踩坑与排障](/guide/18-pitfalls) · [19 速查表](/guide/19-cheatsheet) · [API 地图](/reference/api-map) · [事件清单](/reference/events) · [验证记录](/reference/verification) | 做真实项目时放在手边 |

每章开头有"本章你会学会"，结尾有"自测 / 练习"；核心章节带 Mermaid 图。代码块默认是 TypeScript，示例目录里是同款可运行的 `.mjs`。

## 配套可运行示例

```bash
cd examples
npm install          # 或 bun install
npm run quickstart   # 输出会话回答
npm run one-shot -- "Reply with exactly: one-shot works"
npm run stream-chat -- "解释这个仓库"   # 流式输出 + 权限交互（非交互默认拒绝；OPENCODE_AUTO_APPROVE=1 才自动同意一次）
npm run effect       # Effect 入口
npm run solid        # Solid 响应式 store
npm run typecheck    # 指南中的类型用法编译检查（tsc --noEmit）
```

默认通过 `Service.ensure()` 连接本机 OpenCode 后台服务，并在**当前目录**下创建会话。也可以显式指定服务器：

```bash
export OPENCODE_URL=http://127.0.0.1:47821
export OPENCODE_PASSWORD=...       # 可选，Basic Auth 密码
export OPENCODE_DIRECTORY=/path/to/project
npm run quickstart
```

示例代码全部在隔离服务器上实测跑通（见[验证记录](/reference/verification)）。**不要**把密码、token 写进代码或提交到仓库。

> 关于代码块：`examples/*.mjs` 是可直接运行的完整示例；文档中标注"示意 / 简化骨架 / 伪代码"的片段省略了错误处理、类型导入或上下文变量，复制时请补齐（`examples/typecheck.ts` 用 `npm run typecheck` 校验了指南里的代表性 TypeScript 用法）。核心流程请以 `examples/stream-chat.mjs`、`examples/one-shot.mjs` 这类完整实现为准。

## 事实标注约定

指南里混用四种信息，并明确区分：

- **✅ 实测**：在隔离服务器上实际运行并观察到的结果（版本见上表）。
- **📦 类型 / 源码**：直接读 `@opencode/client@2.6.7` 的 `.d.ts` 或编译产物得出。
- **📄 官方文档**：来自 opencode.ai v2 文档的说明。
- **⚠️ 版本或实验性提醒**：可能随版本变化，或只在特定配置下成立。

## 参考来源

- npm 包：`@opencode/client@2.6.7`、`@opencode/schema@2.6.7`、`@opencode/protocol@2.6.7`、`@opencode/plugin@2.6.7`
- 官方文档：<https://opencode.ai/v2/docs/build/client>、`/build/client/effect`、`/build/plugins/rpc`
- 本仓库的隔离验证脚本与[验证记录](/reference/verification)

---

准备好了？从 [01 心智模型](/guide/01-mental-model) 开始。
