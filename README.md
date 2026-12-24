# OpenCode v2 Client SDK 指南

> 在线文档（GitHub Pages）：<https://devcxl.github.io/opencode-client-guide/>

基于 `@opencode/client@2.6.7` 的中文指南，由浅入深讲解 OpenCode v2 客户端开发：概念、调用方式、事件流、权限与表单、Effect / Solid / RPC / MCP、实战配方与排障。文档站使用 **VitePress** 构建，支持本地搜索、侧边栏学习路径、Mermaid 图表与响应式布局，并通过 GitHub Actions 自动部署到 GitHub Pages。

## 本地运行文档站

```bash
npm install
npm run docs:dev        # 启动开发服务器（默认 http://localhost:5173）
npm run docs:build      # 构建静态站点到 docs/.vitepress/dist
npm run docs:preview    # 预览构建结果
```

Node 版本建议 ≥ 20（本仓库在 Node 24 下验证）。

## 站点内容结构

```text
docs/
├── index.md                       # 首页（Hero + 30 秒速览 + 学习路径 + 版本基线）
├── examples.md                    # 可运行示例说明
├── .vitepress/
│   ├── config.ts                  # 导航、侧边栏、本地搜索、Mermaid 插件
│   └── theme/                     # 自定义主题样式
├── public/                        # logo / favicon
├── guide/                         # 正文 19 章（按学习阶段组织）
│   ├── 01-mental-model.md         # 心智模型
│   ├── 02-quickstart.md           # 快速上手
│   ├── ...
│   └── 19-cheatsheet.md           # 速查表
└── reference/                     # 参考资料
    ├── api-map.md                 # Promise 客户端 API 地图
    ├── events.md                  # 事件清单
    └── verification.md            # 验证记录
examples/                          # 可运行示例（与正文对应）
```

## 学习路径

| 阶段 | 章节 |
| --- | --- |
| ① 建立心智模型 | [01 心智模型](docs/guide/01-mental-model.md) · [02 快速上手](docs/guide/02-quickstart.md) · [03 客户端与请求](docs/guide/03-client-and-requests.md) · [04 Location 与作用域](docs/guide/04-locations.md) |
| ② 核心：会话与执行 | [05 会话](docs/guide/05-sessions.md) · [06 发送消息与执行](docs/guide/06-prompt-and-execution.md) · [07 事件流](docs/guide/07-events.md) · [08 消息与转录](docs/guide/08-messages.md) · [09 权限与表单](docs/guide/09-human-in-the-loop.md) |
| ③ 周边能力 | [10 目录数据](docs/guide/10-catalog-models-agents-commands.md) · [11 文件/VCS/Shell/PTY](docs/guide/11-files-vcs-shell-pty.md) · [12 本机服务](docs/guide/12-local-service.md) |
| ④ 进阶入口 | [13 Effect 客户端](docs/guide/13-effect-client.md) · [14 Solid 客户端](docs/guide/14-solid-client.md) · [15 RPC 与客户端 MCP](docs/guide/15-rpc-and-mcp.md) · [16 实验性与长尾 API](docs/guide/16-experimental-and-longtail.md) |
| ⑤ 实战与查阅 | [17 实战配方](docs/guide/17-recipes.md) · [18 踩坑与排障](docs/guide/18-pitfalls.md) · [19 速查表](docs/guide/19-cheatsheet.md) · [API 地图](docs/reference/api-map.md) · [事件清单](docs/reference/events.md) · [验证记录](docs/reference/verification.md) |

## 版本与验证

- 客户端：`@opencode/client@2.6.7`；服务端实测：`opencode v2.6.4`（示例复测；核心行为首测于 2.4.5 + 2.5.1）；运行时：Node 24.22.3。
- 核心结论在隔离服务器上实测，完整记录见 [docs/reference/verification.md](docs/reference/verification.md)；未端到端验证的项目会明确列出。
- `examples/` 中是可运行示例，`examples/typecheck.ts` 通过 `npm run typecheck` 做类型检查。

## 部署说明

站点已配置为 GitHub Pages 项目站点：

- `docs/.vitepress/config.ts` 中 `base: '/opencode-client-guide/'`；`head` 里的 favicon 也带上了 base 前缀。
- `.github/workflows/deploy.yml` 在推送到 `main`（`docs/**`、`package.json`、`package-lock.json` 或 workflow 变化时）自动执行 `npm ci` + `npm run docs:build`，并通过 GitHub Pages 的官方 Actions 部署 `docs/.vitepress/dist`。
- 线上地址：<https://devcxl.github.io/opencode-client-guide/>。部署后站点由 GitHub Pages 提供，无需额外服务器。

如果以后修改仓库名、改用自定义域名或部署到用户主页（`devcxl.github.io`），需要同步修改 `docs/.vitepress/config.ts` 里的 `base` 与 favicon `href`，重新构建验证后再推送。
