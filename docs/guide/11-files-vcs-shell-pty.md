# 11 在工作区动手：文件、VCS、Worktree、Shell 与 PTY

## 本章你会学会

- 通过客户端读文件、列目录、搜索、写文件（实验性）以及监听文件变化
- 查看 VCS 状态、diff、分支、base，初始化仓库
- 工作树（worktree）的列出、创建、删除、刷新
- 两种 Shell：非交互 `shell.*` 与 会话内 `session.shell`，各自的事件、输出与用途
- 交互式终端 PTY：创建、拿一次性 ticket、通过 WebSocket 收发数据（含实测帧格式）
- 什么时候用普通命令、会话 Shell、还是 PTY

> 本章所有操作都作用在某个 **Location** 上（`location: { directory }`），目录指向服务器机器上的真实路径。

---

## 1. 文件 API（`file.*`）

| 方法 | 作用域 | 说明 |
| --- | --- | --- |
| `file.list(input?)` | `location` + `path?`（相对路径，默认根） | 列出目录的直接子项，返回 `{ location, data: [{ path, type: "file" \| "directory" }] }` |
| `file.find(input)` | `location` + `query`、`type?`、`limit?` | 按名字搜索，返回同样的 `FileSystemEntry[]` |
| `file.read(input)` | `location` + `path` | 读取文件，返回 **`Uint8Array`** |
| `experimental.file.write(input)` | `location` + `path` + `payload: Uint8Array \| Blob` | 写文件（会创建父目录），返回 `{ location, data: { path: 绝对路径 } }` |
| `experimental.file.watch/unwatch` | `location` + `path` | 开始/停止监视，变化通过 `filesystem.changed` 事件广播 |

> 顶层 `file.write / file.watch / file.unwatch` 是旧别名，指向 `experimental.file.*`（第 3 章别名表）。`file.read` 目前只在 Promise 入口有，Effect 入口 2.6.6 的 `file` 组没有 read/write（见第 13 章差异表）。

### 实测示例

```ts
const loc = { location: { directory: "/repo" } }

const listing = await client.file.list(loc)
// ✅ { location: {...}, data: [ { path: ".git/", type: "directory" }, { path: "README.md", type: "file" }, ... ] }

const found = await client.file.find({ ...loc, query: "README" })
// ✅ { location: {...}, data: [{ path: "README.md", type: "file" }] }

const bytes = await client.file.read({ ...loc, path: "README.md" })
const text = new TextDecoder().decode(bytes) // ✅ "# Demo\n"

const written = await client.file.write({
  ...loc,
  path: "notes/hello.txt",
  payload: new TextEncoder().encode("hello from client\n"),
})
// ✅ { location: {...}, data: { path: "/repo/notes/hello.txt" } }
```

注意事项：

- `file.read` 返回二进制字节，不是字符串；文本请自行 `TextDecoder`。
- `payload` 只接受 `Uint8Array` 或 `Blob`；字符串需要编码。写入是实验性接口、直接改动工作区文件，生产使用要有权限控制/审计。
- 文件 API 的错误：`FileNotFoundError`、`LocationNotFoundError` 等（声明错误）。
- 监视文件变化：`experimental.file.watch({ location, path })` 后，收到 `filesystem.changed { file, event: "add"|"change"|"unlink" }`。⚠️ 本指南未实测 watch 的路径格式与事件过滤细节。

---

## 2. VCS（版本控制，目前主要是 Git）

```ts
const status = await client.vcs.status({ location: { directory } })
// ✅ { location, data: [{ file: ".env", additions: 1, deletions: 0, status: "added" }, ...] }

const diff = await client.vcs.diff({
  location: { directory },
  mode: "working",          // "working" | "branch" | "committed"
  base: undefined,         // 可选：比较基准（分支/提交，按 mode 语义）
  context: 3,              // 可选：补丁上下文行数
  untracked: "files",      // 可选："files" | "folders"
})
// ✅ { location, data: [{ file, patch, additions, deletions, status }] }

const base = await client.vcs.base({ location: { directory } })       // 当前 VCS base（可能为 null）
const branches = await client.vcs.branch.list({ location: { directory } }) // { location, data: string[] }
const info = await client.vcs.get({ location: { directory } })         // VCS 信息（是否 git、根目录等）
await client.vcs.init({ location: { directory } })                     // 初始化（可选 provider）
```

- `vcs.diff` vs `session.diff`：前者是工作区/VCS 视角的改动，后者是会话快照（snapshot）视角的改动；UI 上"本轮改了什么"用 `session.diff`，"当前仓库脏了哪些文件"用 `vcs.status/diff`。
- 分支变化会广播 `vcs.branch.updated` 事件（`{ branch? }`）。
- `vcs.init` 在非空目录/已初始化/不支持环境可能失败（`VcsInitNotSupportedError` 等）。
- ✅ 实测隔离的空白 Git 仓库（无提交）里 `vcs.status` 把全部未跟踪文件列为 `added`；`vcs.diff({ mode: "working" })` 给出 `patch` 与增删行数。

---

## 3. Worktree（工作树）

Worktree 是项目级的额外工作目录（类似 `git worktree` 的可视化操作）。API 输入都用 **`projectID`**（不是 location）：

```ts
const { project } = await client.location.get({ location: { directory } })

const trees = await client.worktree.list({ projectID: project.id })
// ✅ 实测：无额外工作树时返回 [{ directory: "/repo" }]
// 📦 类型：WorktreeList = Array<{ directory: string; strategy?: string }>

const created = await client.worktree.create({
  projectID: project.id,
  from: undefined,        // 可选：从哪个分支/提交创建
  branch: "feature/demo", // 可选：新分支名
  directory: undefined,   // 可选：自定义目录
  name: "demo",           // 可选：名字
})
// → WorktreeInfo（📦 { directory: string }；完整输入见 WorktreeCreateInput）

await client.worktree.refresh({ projectID: project.id })
await client.worktree.remove({ projectID: project.id, directory: created.directory, force: false })
```

- 事件：`worktree.updated { projectID }`、`worktree.resolved { projectID, directory, previous, adopted? }`。
- 创建 worktree 后，可以在新目录上建 Location 并创建会话（`location: { directory: worktree.directory }`），实现"同一项目多分支并行"。
- ⚠️ 本指南对 `create/remove` 只做了类型核对与 `list` 实测；具体分支参数行为、未提交改动的保护、`force` 语义请按服务端版本验证。

---

## 4. 两种 Shell：`shell.*` 与 `session.shell`

### 4.1 非交互 Shell（`shell.*`）—— 服务器上的后台命令任务

```ts
const location = { location: { directory } } // 例如 directory = "/repo"

const created = await client.shell.create({
  ...location,
  command: "npm run build",
  cwd: undefined,      // 相对/绝对，可选
  timeout: 60_000,     // 毫秒，可选
  metadata: { source: "my-app" },
})
// ✅ 实测返回 { location, data: ShellInfo }
// ShellInfo: { id, status: "running"|"exited"|"timeout"|"killed", command, cwd, shell, file, pid?, exit?, signal?, metadata, time: { started, completed? } }

const info = await client.shell.get({ ...location, id: created.data.id })
const out = await client.shell.output({ ...location, id: created.data.id, cursor: 0, limit: 8192 })
// ✅ { location, data: { output: "shell-ok\n", cursor: 9, size: 9, truncated: false } }

const all = await client.shell.list(location)
await client.shell.remove({ ...location, id: created.data.id })
```

- **输出在文件里**：`ShellInfo.file` 是服务端输出文件路径；`shell.output` 通过 `cursor`（字节偏移）增量读取，返回新的 `cursor` 和总 `size`。轮询时把上次 `cursor` 传回去，直到 `status !== "running"` 且 `cursor >= size`。
- 事件（顶层）：`shell.created { info }`、`shell.exited { id, exit?, status }`、`shell.deleted { id }`（✅ 实测 created/exited）。
- 适合：构建、测试、脚本、后台命令——不需要交互输入（stdin）的任务。

### 4.2 会话内 Shell：`session.shell`

```ts
await client.session.shell({ sessionID, command: "echo hi-from-session-shell" })
// ✅ 实测立即返回 undefined（不等命令结束），命令在后台执行
```

✅ 实测随后发生：

- 事件：`shell.created` → `session.shell.started { sessionID, shell }` → `shell.exited` → `session.shell.ended { sessionID, shell, output }`。
- 转录里出现一条 `type: "shell"` 消息（`metadata.background: true`）：

  ```jsonc
  {
    "type": "shell",
    "shellID": "sh_...",
    "command": "echo hi-from-session-shell",
    "status": "exited",
    "exit": 0,
    "output": { "output": "hi-from-session-shell\n", "cursor": 22, "size": 22, "truncated": false },
    "metadata": { "background": true },
    "time": { "created": ..., "completed": ... }
  }
  ```

- 适合：想把一次命令的结果放进会话上下文、让模型在后续 step 看到（Agent 的 shell 工具也会产生同类消息）。
- 想马上拿输出：结合 `shell.output({ id: message.shellID, location })` 或监听 `session.shell.ended` 的 `data.output`。

### 4.3 选哪个？

| 需求 | 用 |
| --- | --- |
| 跑一个后台命令，自己轮询输出/状态 | `shell.create` + `shell.get/output` |
| 让命令成为会话记录的一部分（模型可见） | `session.shell` 或让 Agent 用 shell 工具 |
| 交互式终端（输入密码、vim、REPL、持续进程） | PTY（下一节） |
| 一次性同步拿输出（不想轮询） | 等 `shell.exited` / `session.shell.ended` 事件，或 `shell.output` 轮询到结束 |

---

## 5. PTY：可交互终端

PTY 是 HTTP 管理 + WebSocket 数据面的组合：

- HTTP：`pty.list`、`pty.create`、`pty.get`、`pty.update`（title/尺寸）、`pty.remove`、`pty.connect.token`
- WebSocket：`/api/pty/{ptyID}/connect?ticket=...&location[directory]=...&cursor=...`（连上后双向收发）

### 5.1 创建与列表

```ts
const pty = await client.pty.create({
  location: { directory },
  command: "bash",
  args: ["-lc", "echo pty-ready; sleep 2"],
  cwd: undefined,
  title: "guide pty",
  env: { FOO: "bar" },
})
// ✅ 实测：{ location, data: { id: "pty_...", title, command: "bash", args: [...], cwd, status: "running", pid } }
```

### 5.2 拿 ticket（注意特殊请求头）

```ts
const token = await client.pty.connect.token({
  location: { directory },
  ptyID: pty.data.id,
  "x-opencode-ticket": "1",   // ⚠️ 必须为字符串 "1"；这个端点的输入里带这个 header 字段
})
// ✅ 实测：{ location, data: { ticket: "uuid...", expires_in: 60 } }
```

- 不传 `"x-opencode-ticket": "1"` 会被拒绝：`ForbiddenError: Invalid PTY connect token request`（✅ 实测）。
- ticket 短时有效（实测 `expires_in: 60` 秒）且一次性；浏览器无法在 WebSocket 握手里自定义 Header，所以用 URL query `ticket=`；Node 环境理论上也可直接用认证头连 WS，但用 ticket 是最通用方式。
- 不要打印/记录 `ticket` 到公共日志。

### 5.3 连接 WebSocket（实测帧格式）

```ts
const wsUrl = new URL(`/api/pty/${pty.data.id}/connect`, "ws://127.0.0.1:47821")
wsUrl.searchParams.set("ticket", token.data.ticket)
wsUrl.searchParams.set("location[directory]", directory)
wsUrl.searchParams.set("cursor", "0") // 0 = 从保留的输出开头回放；-1 = 只看最新；省略 = 回放全部保留输出

const ws = new WebSocket(wsUrl)
ws.binaryType = "arraybuffer"

ws.addEventListener("message", (event) => {
  if (typeof event.data === "string") {
    process.stdout.write(event.data)   // ✅ 实测：文本帧是 PTY 输出（可含 ANSI 控制序列）
  } else {
    // ✅ 实测连接后第一帧是二进制控制帧：字节 0x00 后跟 JSON，例如 \0{"cursor":0}
    console.log("binary frame:", new TextDecoder().decode(event.data))
  }
})

ws.addEventListener("open", () => {
  ws.send("ping\n") // ✅ 实测：发送字符串就是向 PTY 标准输入写入
})
```

✅ 实测交互：在 `bash -lc "echo pty-hello; read -t 3 line; echo got:$line; sleep 1"` 上，收到二进制帧 `\0{"cursor":0}`，随后收到文本帧 `pty-hello\r\n`，发送 `ping\n` 后收到 `ping\r\ngot:ping\r\n`。

- 二进制控制帧（cursor/resize 等）格式不是普通 JSON，第一个字节是 0x00，后面才是 JSON；做完整终端客户端时按该协议解析（当前 2.6.6 客户端没有导出普通 PTY 的 WebSocket 封装，需要自己实现或用 Solid 的持久 PTY 客户端）。
- `pty.update` 改标题/视口尺寸；`pty.connect.token` 用于建立连接；`pty.list/get/remove` 管理生命周期。
- 事件：`pty.created/updated/exited/deleted`。

### 5.4 持久 PTY（Persistent PTY，实验性）

服务重启/版本升级时可以"交接"的终端（`experimental.persistentPty.*`）：

- `list/create/get/update/remove/snapshot/read/connectToken/shutdown/handoff`
- 📦 Solid 入口提供 `createPersistentPtyClient(api, { url, openSocket? })`、`decodePersistentPtyMessage(text)`、`persistentPtyFrame({ cols, rows }, data?)` 等封装。
- `Service.stop({ pty: "handoff" })` 与 `Service.ensure` 会自动走 handoff 流程（第 12 章）。
- ⚠️ 实验性接口，本指南只做了类型/源码核对，未端到端实测；需要长生命周期终端（TUI/Desktop 内置终端场景）时再深入。

---

## 6. 练习

1. 用 `file.list` + `file.read` 在某个目录读出 `README.md` 并统计行数；再用 `file.write` 写入 `notes/out.md`，用 `vcs.status` 确认它出现在变更里。
2. 用 `shell.create` 跑 `for i in 1 2 3; do echo $i; sleep 0.3; done`，用 `shell.output` 的 cursor 循环轮询直到结束，把所有输出拼起来。
3. 用 `session.shell` 在会话里执行 `echo hi`，消费事件直到 `session.shell.ended`，并把转录里 `type: "shell"` 消息的 `output` 打印出来。
4. 用 `pty.create` 起一个 shell，拿 ticket（记得带 `"x-opencode-ticket": "1"`），连接 WebSocket，打印你收到的第一帧二进制内容，再发送 `echo hi\n` 看输出。
5. 解释 `shell.*`、`session.shell`、PTY 三者的适用场景，并判断"让模型看到某条命令的结果"应该用哪个。

参考：5. 后台任务用 `shell.*`；会话记录/模型可见用 `session.shell`；需要交互输入/终端模拟用 PTY。

下一章：[12 本机服务生命周期](12-local-service.md) —— `Service.discover / ensure / stop` 到底干了什么。
