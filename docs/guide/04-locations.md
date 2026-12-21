# 04 Location 与作用域：共享服务器里怎么锁定"哪个项目"

## 本章你会学会

- Location、Project、directory、workspaceID、subpath 分别是什么
- 为什么绝大多数调用都要带 `location`，省略时会发生什么
- 输入参数里 **多种不同的作用域写法**（以及"请求 location 参数"与"事件里的 LocationRef"的区别，这是新手最高频的踩坑点）
- 目录解析规则、`LocationNotFoundError` 的排查、多项目并发时的正确姿势

---

## 1. 为什么需要 Location：服务器是共享的

回忆第 1 章：一个 OpenCode 服务器同时服务多个客户端、多个项目。服务器启动时自己的"当前目录"只有一个，但你的请求可能来自不同项目。因此 OpenCode v2 把"在哪个目录 / 哪个工作区里操作"显式建模为 **Location**：

这里先分清三个长得很像的东西（📦 来自 `types.d.ts`；混淆它们是很多类型报错的根源）：

```ts
// 1) 规范 Location 引用（LocationRef）：出现在事件/session.location/Schema 里，也是 Effect 的 Location.Ref 的形状
type LocationRef = {
  directory: string    // 绝对路径
  workspaceID?: string // 可选；同一个目录下不同 workspace 时使用（普通场景没有）
}

// 2) Promise 公开请求的 location 参数：绝大多数只声明 directory（可选），并不声明 workspaceID
type RequestLocation = { location?: { directory?: string } }

// 3) 部分 API 的顶层 directory 字段（见第 2 节表格）
```

也就是说：**请求里一般只传 `{ location: { directory } }`**；事件或 `SessionInfo.location` 里可能多出 `workspaceID`。不要给公开请求硬塞 `workspaceID`（以具体 Input 类型为准）。少数顶层筛选接口（如 `session.list`）用 `directory` 字段而不是 `location`。

服务器收到请求后把目录解析成 **Location**，并关联到规范化的 **Project**：

```jsonc
// ✅ 实测：client.location.get({ location: { directory } }) 的返回
{
  "directory": "/tmp/opencode/guide-lab/project",
  "project": {
    "id": "d8f712dfdd6fa7ef374a69821985c73851ea5b1d",
    "directory": "/tmp/opencode/guide-lab/project",
    "canonical": "/tmp/opencode/guide-lab/project"
  }
}
```

- **directory**：你传进去的目录（通常就是项目根目录）。
- **project.id**：稳定 ID。工作树（`worktree.list/create`）要求必传 `projectID`；已保存权限（`permission.saved.list`）接受可选的 `projectID`（传了就只看该项目）。会话里也自带 `projectID`。
- **project.canonical**：规范化后的目录（例如解析符号链接、Git 根目录等之后的结果）。在 2.4.5 + 2.5.1 实测中，普通目录的 directory 与 canonical 相同。

### 省略 location 会怎样？

📄 官方文档与协议注释：省略 location 时，服务器回退到它自己的默认 location（通常是服务进程启动时的工作目录）。**不要依赖这个默认值**：

- 对远端服务器，它的工作目录大概率不是你的项目；
- 对本机后台服务，默认目录可能是你的 home 或启动位置，而不是当前脚本所在目录；
- 以后换部署方式（容器、daemon、systemd）默认值可能变。

**最佳实践：总是显式传 `location: { directory }`（或对应 API 的 `directory` 字段）。**

---

## 2. 作用域写法总表（重点！）

v2 契约里不同 API 的作用域参数长得不一样。写错字段名未必报类型错（很多字段可选），所以务必记住这张表（📦 全部来自 2.6.6 `types.d.ts`，逐个方法以 Input 类型为准）：

| 写法 | 形态 | 代表 API | 说明 |
| --- | --- | --- | --- |
| ① 包裹式 `location` | `{ location?: { directory?: string } }` | `agent.list/get`、`model.list/default`、`provider.list/get`、`file.list/read/find`、`vcs.*`、`pty.*`、`shell.*`、`permission.request.list`、`form.list`、`config.get`、`plugin.list`、`mcp.list`、`websearch.*`、`location.get`、`integration.list/get`、`experimental.session.stats/flag/usage...` | 最常见。`location` 与 `directory` 往往都是可选的（省略回退服务器默认 location）；公开请求的 location 只声明 `directory`，没有 `workspaceID` |
| ② 建会话特例 | `{ location?: { directory: string } \| null }` | `session.create` | 包在 `location` 里，但传入 location 时 **directory 是必填** |
| ③ 顶层 `directory` / 筛选字段 | `{ directory?, project?, subpath?, parentID?, archived?, search?, limit?, order?, cursor? }` | `session.list` | 不是 `location`，是顶层筛选字段 |
| ③' 顶层 `directory` | `{ sessionID, directory, delivery? }` | `session.move` | 把会话移动到另一个目录 |
| ④ 只按 `sessionID` | `{ sessionID, ... }` | `session.get/remove/fork/update/prompt/...`、`message.list`、`permission.list/get/reply`、`session.form.*`、`session.shell`、`session.compact`、`session.diff/context/interrupt` 等 | 会话 ID 在服务端已经绑定了 Location，不需要也不接受再传目录 |
| ⑤ 按 `projectID`（部分可选） | `{ projectID, ... }` / `{ projectID?, ... }` | `worktree.list/create/remove/refresh`（`projectID` 必填）；`permission.saved.list`（`projectID` 可选） | 工作树和持久权限是项目级资源；注意 `permission.saved.list` 的 `projectID` 不是必填 |
| ⑥ 无作用域 | 无 location | `server.info`、`project.list/update`、`credential.*`、`config.shells`、`debug.*` | 服务器级或全局资源。`integration.list/get` 有 location（见 ①）；`integration` 的连接方法、`plugin.*` 等按各自 Input 类型传字段 |

### 一个容易犯的错误

```ts
// ❌ agent.list 不接受 directory 顶层字段；它只读 location.directory
// 服务器会认为你没传 location → 回退到服务器默认 location
await client.agent.list({ directory: "/my/project" } as any)

// ✅
await client.agent.list({ location: { directory: "/my/project" } })
```

⚠️ 由于很多字段在 TypeScript 里是可选的，**类型检查不一定能拦住这种错**；`as any` 更会掩盖问题。写完新调用后，问问自己："这个方法的输入类型里，作用域字段到底叫 `location.directory`、`directory` 还是 `sessionID`？"

### 什么时候拿 `projectID`

```ts
const { project } = await client.location.get({ location: { directory } })
const worktrees = await client.worktree.list({ projectID: project.id })
const saved = await client.permission.saved.list({ projectID: project.id })
// 会话里也自带 projectID：session.projectID
```

---

## 3. 目录解析与位置生命周期

1. **目录必须在服务器机器上存在**，而且服务器进程有权访问。否则报 `LocationNotFoundError`（✅ 实测：`name: "LocationNotFoundError"`, `_tag` 同名字段，额外 `location` 字段）。

   ```ts
   try {
     await client.location.get({ location: { directory: "/no/such/dir" } })
   } catch (error) {
     if (isLocationNotFoundError(error)) console.error(error.location)
   }
   ```

2. **远端客户端传服务器路径**：浏览器 / 远程后端调用时，`/home/me/project` 指的是服务器上的 `/home/me/project`，不是浏览器用户电脑的路径。
3. **Location 有缓存**：服务器会缓存解析过的 Location（配置、Agent、模型目录等），配置文件变化或插件变更后可能需要刷新：
   ```ts
   await client.location.reload() // 重新加载默认 location（无输入）
   ```
   ⚠️ 实测中没在修改配置后自动化验证它的完整效果；它是无输入且**不带 location 参数**的方法，会作用于服务器默认 location。若你在改动项目配置后立刻调用 `agent.list` / `model.list` 发现是旧值，先试 `location.reload()`，再重新 `location.get` / `agent.list`。
4. **多个目录同时操作**：同一个 client 可以服务多个目录，每次调用显式带不同 directory 即可；不要试图通过改全局变量切换目录。

```ts
// 同一个 client，两个项目并行
const [a, b] = await Promise.all([
  client.session.create({ location: { directory: "/work/project-a" } }),
  client.session.create({ location: { directory: "/work/project-b" } }),
])
```

### 目录、subpath 与 workspace

- `session.list` 的 `subpath` 可以筛选会话所在子路径（在 2.6.6 类型中存在，`RelativePath`）。大多数 mono-repo 单根场景用不到。
- `LocationRef.workspaceID` 是可选工作区 ID；普通使用不传。`messages` 里的 `location-switched` 消息、会话事件里的 `location` 可能带 `workspaceID`。
- `session.move` 可以把会话移到新目录（并可指定迁移输入的 `delivery`），成功后会出现 `session.moved` 事件与 `location-switched` 消息类型。

---

## 4. 会话与位置的关系

| 场景 | 行为 |
| --- | --- |
| `session.create({ location: { directory } })` | 会话绑定到该目录对应的 Location；返回的 `SessionInfo.location` 是 `{ directory }`（可能带 workspaceID） |
| `session.get/remove/fork/update/...` | 只需 sessionID；服务端知道它在哪里 |
| `session.prompt` | 同样只需 sessionID；执行发生在会话所属 Location |
| `session.list({ directory })` | 只列该目录（对应 Location）的会话；不传则范围更宽（由服务端决定） |
| `session.list({ project })` | 按项目筛选（projectID 或路径，以服务端解析为准） |
| `session.move({ sessionID, directory })` | 迁移会话位置；后续文件、Shell、VCS 等操作在新的 Location 进行 |

> ✅ 实测：`session.list({ directory })` 返回该目录创建的会话；`session.list({ search: "demo" })` 可按标题模糊搜索；翻页用响应里的 `cursor.next`（不透明字符串）。

---

## 5. 多项目 / 多租户场景清单

- [ ] 把 `directory` 作为显式参数传进业务函数，不要从进程 `cwd` 隐式取（除非你确定是本地 CLI 且只服务当前目录）。
- [ ] 每次请求都验证目录真实存在（至少创建会话前做一次 `location.get`，顺便拿 projectID）。
- [ ] 不同项目的数据（会话、权限保存规则）用 `projectID` 分隔，不要把 A 项目的 `sessionID` / `projectID` 混进 B 项目。
- [ ] 事件流按 `event.location?.directory` 和会话 ID 双重过滤，避免多个项目的事件串台；会话 ID 用统一的 `sessionIdOf(event)` 提取（`form.created` 在 `data.form.sessionID`，见第 7 章）。
- [ ] 远程部署时，目录参数来自**服务器端视角**；如果给浏览器用户用，请让后端解析/校验允许的目录白名单，别让用户随意传服务器任意路径。
- [ ] 修改配置后刷新 Location（`location.reload` / 重新 `get`）。

---

## 6. 练习

1. 用同一个 client 在 `/tmp/a` 和 `/tmp/b` 各创建一个会话，打印它们的 `projectID` 和 `location`；确认 `session.list({ directory: "/tmp/a" })` 只返回 A 的会话。
2. 故意调用 `agent.list({ location: { directory: "/does/not/exist" } })`，捕获 `LocationNotFoundError` 并打印 `location` 字段。
3. 找出以下调用分别属于哪一种作用域写法：`model.list`、`session.prompt`、`session.list`、`permission.saved.list`、`worktree.list`、`server.info`、`form.list`。
4. 用 `session.update` 修改一个会话的 `metadata`，再读 `session.get`，确认 `metadata` 被保留（默认会合并还是覆盖？自己测一下）。

第 3 题答案：① / ④ / ③ / ⑤ / ⑤ / ⑥ / ①；第 4 题提示：实测传入 `{ guide: true }` 后返回 `metadata: { guide: true }`，覆盖语义请以你的服务端版本为准。

下一章：[05 会话](05-sessions.md) —— 会话的完整生命周期。
