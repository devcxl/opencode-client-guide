# 12 本机服务生命周期：`@opencode/client/service`

## 本章你会学会

- 本机 OpenCode 后台服务是怎么被"发现"的：注册文件、端点、Basic Auth
- `Service.discover / ensure / stop / headers` 各自做什么、什么时候用
- `ensure` 在服务缺失、版本不匹配、不兼容、启动中、卡死时分别怎么处理
- 用自定义注册文件、命令、版本条件做隔离测试
- Effect 版的 `@opencode/client/effect/service` 怎么用
- 最重要的安全提醒：别把用户正在用的服务随手 stop 掉

---

## 1. 为什么需要这一层

`@opencode/client` 主入口是**纯 HTTP 客户端**，不启动进程、不读本机文件，所以它能在浏览器里运行。但 Node 应用（CLI、编辑器插件、自动化脚本、桌面后端）通常想要：

1. 自动找到本机已经在跑的 OpenCode 后台服务；
2. 没跑就帮忙启动一个；
3. 处理端口/密码认证；
4. 版本不匹配时换到合适版本；
5. 退出时按需停掉服务。

这些都在 `@opencode/client/service`（Promise）和 `@opencode/client/effect/service`（Effect）里，**只能在 Node 环境使用**。

```mermaid
flowchart TD
    A["你的 Node 程序"] --> B["Service.ensure(options)"]
    B --> C{"读注册文件<br/>service.json"}
    C -->|不存在| S["spawn: opencode serve --service"]
    C -->|存在| P["探测 GET /api/info<br/>(带 Basic Auth)"]
    P -->|无响应/超时| T["连续超时 3 次：清理 + 终止旧进程 + 重启"]
    P -->|有响应且健康| V{"版本匹配?<br/>(options.version)"}
    P -->|启动中/waiting| W["继续轮询等待"]
    P -->|failed| F["报错：Background service failed to start"]
    P -->|协议不兼容| I["报错：incompatible health protocol"]
    V -->|是| R["复用 → 返回 Endpoint"]
    V -->|否| H["停旧服务（尽量 pty handoff）→ 启动新服务"]
    S --> W
    H --> W
    W -->|ready| R
```

---

## 2. 注册文件与端点

### 2.1 注册文件位置

默认路径（📦 `service-probe.ts` 的 `fallback()`）：

```
$XDG_STATE_HOME/opencode/service.json
未设置 XDG_STATE_HOME 时：~/.local/state/opencode/service.json
```

空字符串的 `XDG_STATE_HOME` 按"未设置"处理（与 XDG 规范一致）。

文件内容（`Info`）：

```json
{
  "id": "22c9af1f-1c3d-409c-b269-f2f295685735",
  "version": "2.5.1",
  "url": "http://0.0.0.0:49374",
  "pid": 800211,
  "password": "<secret>"
}
```

- `id`、`version`、`password` 可选；`pid` 是进程号。
- **`password` 是敏感信息**：不要打印、不要提交、不要把整个文件内容贴进 issue。只把它交给 `Service.headers(endpoint)`。
- `url` 可能是 `http://0.0.0.0:PORT`（实测本机服务注册信息就是这样）。在 Node 本机通常可直接访问；跨机器/容器时 `0.0.0.0` 不是可路由地址，需要自行替换为可达主机名。

### 2.2 端点 `Endpoint` 与认证头

```ts
type Endpoint = {
  url: string
  auth?: { type: "basic"; username: string; password: string }
}
```

```ts
// ensure 一定返回 Endpoint（找不到会启动，失败会抛错）
const endpoint = await Service.ensure()
const headers = Service.headers(endpoint)
// 有 auth 时：{ authorization: "Basic " + base64("opencode:" + password) }
// 无 auth 时：undefined
const client = OpenCode.make({ baseUrl: endpoint.url, headers })

// discover 找不到时返回 undefined，必须先判空，不能直接当 ensure 的等价替换：
const found = await Service.discover()
if (found) {
  const discoveredClient = OpenCode.make({ baseUrl: found.url, headers: Service.headers(found) })
}
```

- `Service.headers` 是同步函数，参数必须是 Endpoint（不能是 `undefined`）；`OpenCode.make({ headers: undefined })` 没问题。
- 实测（本机存在健康默认服务时）：`const found = await Service.discover(); Service.headers(found!)` 返回 `{ authorization: ... }`（只有一个 key）。不要自己解析注册文件拼密码，以免格式/用户名变动时出错。

---

## 3. Promise API 详解

```ts
import { Service, discover, ensure, stop, headers } from "@opencode/client/service"
// Service = { discover, ensure, stop, headers }；也可以单独具名导入
```

### 3.1 `discover(options?)`：只发现，不启动

```ts
const endpoint = await Service.discover()
// 找到健康且兼容、版本满足要求的服务 → Endpoint
// 否则 → undefined（不抛错、不启动）
```

选项 `DiscoverOptions`：

```ts
{
  file?: string                                   // 自定义注册文件（绝对路径）
  version?: string | ((version: string) => boolean) // 精确版本或兼容性谓词；不传则不限制版本
}
```

判定条件（📦）：注册文件可读且能解析 → 探测 `/api/info` 得到 `ready` → `compatible === true`（健康协议兼容）→ 版本满足 `version`。只要有一项不满足就返回 `undefined`。

✅ 实测：

- 默认路径下有活服务时，`Service.discover()` 返回 `{ url, auth }`；
- `Service.discover({ version: "0.0.0" })` 返回 `undefined`（版本不匹配）；
- 隔离目录里没有注册文件时返回 `undefined`。

### 3.2 `ensure(options?)`：确保有可用的服务

```ts
const endpoint = await Service.ensure({
  file: undefined,                       // 自定义注册文件
  version: (v) => v.startsWith("2."),    // 兼容条件：这里接受任意 2.x
  command: ["opencode", "serve", "--service"], // 自定义启动命令（默认就是它）
  env: { MY_FLAG: "1" },                 // 额外环境变量（不是替换）
  onStart(reason, previousVersion) {      // 只在需要启动新进程时调用一次
    // reason: "missing" | "version-mismatch"
    // 实测：首次启动 reason="missing", previousVersion=undefined
    console.log("starting service because", reason, previousVersion)
  },
})
```

行为（📦 `promise/service.js` + `service-probe.js` + ✅ 实测）：

| 情况 | 行为 |
| --- | --- |
| 没有注册文件 / 进程探测不到 | 启动一个 contender（`opencode serve --service`，或 `options.command`）；`onStart("missing")` 调用一次 |
| 服务在启动中（`waiting`） | 继续轮询等待 |
| 服务 `ready` 且 `compatible` 且版本匹配 | 直接复用返回 endpoint，不调用 `onStart`（✅ 实测第二次 ensure 返回同一 URL 且 `started` 计数仍为 1） |
| 服务 `ready` 但版本不匹配 | `onStart("version-mismatch", 旧版本)`；调用 `stop({ file, pty: "handoff" })` 尝试交接持久终端并停旧服务，然后启动新服务（版本条件不满足也视为 replace） |
| 服务的版本不匹配且未 ready | 停旧服务时用 `pty: "clear"`（无法保留终端）；会打印 warning 丢失持久终端的警告 |
| 健康协议不兼容（老服务没有 `/api/info` 或返回 404） | 抛错："Background service uses an incompatible health protocol..." |
| 服务状态 `failed`（探测返回 500） | 抛错："Background service failed to start" |
| 注册的进程无响应且连续 3 次探测超时 | 打印 warning，清 handoff，终止旧进程（SIGTERM→SIGKILL），启动新进程 |
| 子进程启动失败/非零退出 | 把 stderr 尾部附加到错误里抛出，例如端口被占用 |

其他细节：

- 默认超时/重试参数（📦 `service-timing.ts`）：`promiseTimeout: 120000`（整个 ensure 最多等 120 秒）、`requestTimeout: 2000`、`pollInterval: 25ms`、`spawnDelay: 5000`、`maxSpawnDelay: 30000`、`stopPollInterval: 50ms`、`stopPollAttempts: 100`。它们**没有**通过公开 options 暴露（内部 `withEnsureTiming`），不要依赖修改。
- 允许最多 2 个启动竞争者，并带退避；成功收到服务响应后重置退避。
- `env` 会与当前 `process.env` 合并（并处理 AppImage 相关变量），不是覆盖整个环境。
- 找不到 `command` 或 spawn 抛错时抛 `Error("Failed to start server", { cause })`。

✅ 实测记录（隔离环境，自定义 `--port 47822`）：

```
ON_START missing undefined
ENSURED { url: 'http://127.0.0.1:47822', hasAuth: true, started: 1 }
SERVER_INFO 2.5.1 1255196
REUSE_SAME true 1
DISCOVER_AFTER_STOP undefined
```

> 为什么我们测试时传了 `--port 47822`？因为这台机器上用户已经有一个 OpenCode 后台服务占用了默认的 49374 端口；`opencode serve --service` 默认使用配置的端口，被占用时启动失败并在 stderr 报 "Managed service port 49374 ... already in use"。真实应用直接用默认命令时，如果已有健康服务会被复用；没有服务且端口空闲则正常启动。**隔离测试**时给 `ensure` 传自定义 `file`、`env`（独立 XDG 目录）和 `command`（带端口）最安全。

### 3.3 `stop(options?)`：停止注册的那个服务实例

```ts
await Service.stop({
  file: undefined,        // 自定义注册文件
  pty: "handoff",         // 可选："handoff" 先尝试交接持久终端；不传或 "clear" 则直接清理
})
```

- 读取注册文件；若 `pty === "handoff"` 会先尝试 `prepare`（调用旧服务的 `experimental.persistentPty.handoff`，把交接信息写到 `<file>.pty-handoff`），否则清理 handoff 文件。
- 向注册的 `pid` 发 `SIGTERM`，按 `stopPollInterval × stopPollAttempts`（50ms × 100 ≈ 5s）轮询；没退出则 `SIGKILL`；仍没停掉则抛错 `Server process <pid> is still running`。
- 进程退出后，只有注册文件内容仍然指向同一个实例才删除它（`rm service.json`）；避免误删新实例的文件。
- 实测：`Service.stop({ file })` 后 `Service.discover({ file })` 返回 `undefined`，且没有残留子进程。
- ⚠️ **危险操作**：如果文件指向的是用户正在使用的 OpenCode 服务，调用 `stop` 会把它关掉（所有 TUI/桌面会话受影响）。只在"这个服务是你自己启动的/明确要重启"时调用。
- `StopOptions.pty` 不传时：源码里只有 `options.pty === "handoff"` 才走 prepare，否则走 clear；因此想保留持久终端必须显式传 `"handoff"`。

### 3.4 推荐用法

```ts
import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"

// 应用启动时 ensure 一次，之后复用同一个 client/endpoint
const endpoint = await Service.ensure({ version: (v) => v.startsWith("2.") })
const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
```

- **不要在每次请求前都 ensure**：ensure 会探测/可能启动进程，开销大且可能在版本变化时替换服务。启动时解析一次，保存 endpoint 即可（需要热切换时再重新 ensure）。
- 需要"自动重启失联服务"时，在连接失败（`ClientError("Transport")`）后重新 `ensure` + 重建 client，而不是循环调用。
- 若你的应用自己有服务地址（远端/容器/K8s Service），直接用 `OpenCode.make`，不要用 `Service.ensure`。

---

## 4. Effect 版：`@opencode/client/effect/service`

```ts
import { Effect } from "effect"
import { OpenCode } from "@opencode/client/effect"
import { Service } from "@opencode/client/effect/service"
import { NodeFileSystem } from "@effect/platform-node"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"

const program = Effect.gen(function* () {
  const endpoint = yield* Service.ensure() // ensure 保证返回 Endpoint；discover 可能返回 undefined，需自己判空
  const httpClient = yield* HttpClient.HttpClient
  const client = yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.mapRequest(httpClient, (request) =>
        HttpClientRequest.setHeaders(request, Service.headers(endpoint) ?? {}),
      ),
    ),
  )
  return yield* client.server.info()
})

const info = await Effect.runPromise(
  program.pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provide(NodeFileSystem.layer), // Service 需要 FileSystem
  ),
)
```

Effect 版导出：`discover`、`incumbent`（识别绑定到指定 URL 的已认证兼容服务，含 starting/failed 状态）、`ensure`、`stop`、`headers`、`Info`（Schema）、`Service` 对象。错误是 `Error`，依赖 `FileSystem`。

✅ 实测（`Service.discover()` + `OpenCode.make` + 认证映射）：

```
discovered http://0.0.0.0:49374
health 2.5.1 800211
```

⚠️ 别忘了 `NodeFileSystem.layer`，否则在类型/运行时缺少 `FileSystem` 服务；`ensure/stop` 在 Effect 里同样是 Node 专属操作。

---

## 5. 常见问题与排查

| 现象 | 原因与处理 |
| --- | --- |
| `Service.ensure` 报 `Managed service port 49374 ... already in use` | 已有非注册/别的实例占用配置端口；复用已有服务，或给测试传自定义 command + file + 独立 XDG 环境 |
| `ensure` 报 "Background service failed to start" | 注册服务的 `/api/info` 返回 500；看服务日志（`~/.local/share/opencode/log/opencode.log`） |
| `ensure` 报 "incompatible health protocol" | 旧服务不支持 `/api/info`（协议不兼容），更新客户端/服务或手动重启服务 |
| `ensure` 一直等到 120s 超时 | 启动命令挂住/环境有问题；检查自定义 `command`、opencode 是否在 PATH、端口/权限/数据目录 |
| `discover` 返回 `undefined` 但服务明明活着 | 版本不匹配、不是 ready、注册文件路径不一致（自定义 `file` 或 XDG 环境不同）、协议不兼容（404） |
| `stop` 抛 "Server process ... is still running" | 进程不响应 SIGTERM 且 SIGKILL 后 5 秒仍在（极少见，可能 D 状态/权限问题），手动检查 pid |
| 浏览器打包报错找不到 `node:fs` / `node:child_process` | 不要在浏览器代码里导入 `@opencode/client/service`；主入口和 `/effect` 才是浏览器安全的（`/effect/service` 也需要 FileSystem） |

---

## 6. 练习

1. 用自定义 `file` + 独立 `XDG_STATE_HOME` + `command: ["opencode","serve","--service","--port","47822"]` 走一遍 `discover → ensure → make client → server.info → ensure 复用 → stop → discover`，打印 `onStart` 调用次数。
2. 解释：为什么 `discover({ version: "0.0.0" })` 返回 `undefined`，而 `ensure({ version: "0.0.0" })` 会尝试替换现有服务？这样做有什么风险？
3. 如果你自己启动了一个临时服务，如何保证 `Service.stop` 只停它、不影响用户的主服务？（提示：自定义注册文件 + 独立环境 + 明确 pid）
4. 在 Effect 程序里运行官方 `Service.discover + headers + server.info`，故意去掉 `NodeFileSystem.layer` 看报错。

下一章：[13 Effect 客户端](13-effect-client.md) —— 给 Effect 用户的完整入口说明。
