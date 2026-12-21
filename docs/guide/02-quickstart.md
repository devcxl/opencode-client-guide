# 02 快速上手：跑通第一个 OpenCode v2 客户端

## 本章你会学会

- 装什么包、需要什么前置条件
- 两种连接方式：自动使用本机后台服务 vs 手动指定服务器地址
- 写出并跑通"建会话 → 发消息 → 等结束 → 读回复"
- 理解每一步为什么这么写，以及最早会遇到的 401 / 连不上怎么查

---

## 1. 前置条件

1. **一个 OpenCode v2 服务端**。三种常见来源：
   - 你本机已经在用 OpenCode（TUI / Desktop 会挂一个后台服务，注册信息通常在 `~/.local/state/opencode/service.json`）；
   - 自己启动一个独立服务：`opencode serve --hostname 127.0.0.1 --port 47821`（启动日志会打印 URL 和密码，实测需要 Basic Auth）；
   - 远端服务器 / 反向代理暴露的 OpenCode v2 API（用 Bearer token 或你自己的鉴权方式）。
2. **Node.js ≥ 24**（示例环境 24.22.3）或 Bun。`@opencode/client` 主入口本身零额外运行时依赖，浏览器也能用。
3. 至少一个可用的模型 Provider（本机配置或登录过）。没有模型时创建会话可以成功，但真正执行 `prompt` 时会失败或触发配置提示。

> 📦 包信息：`@opencode/client@2.6.6` 的 `dependencies` 只有 `@opencode/schema`、`@opencode/protocol`；`effect` 和 `solid-js` 是**可选 peerDependencies**。只装主入口不需要装 Effect / Solid。

---

## 2. 安装

```bash
npm install @opencode/client@2.6.6
# 或
bun add @opencode/client@2.6.6
```

升级时把版本写死或锁定到经过测试的版本；v2 的实验性接口更新很快。

---

## 3. 两种连接方式

### 方式 A：连接本机后台服务（推荐给本机工具、CLI、自动化）

Node 环境使用 `@opencode/client/service`：

```ts
import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"

const endpoint = await Service.ensure() // 发现健康服务；没有就启动 `opencode serve --service`
const client = OpenCode.make({
  baseUrl: endpoint.url,
  headers: Service.headers(endpoint), // endpoint.auth 存在时生成 { authorization: "Basic ..." }
})
```

- `Service.ensure()` 返回 `{ url, auth? }`，`auth` 是 `{ type: "basic", username: "opencode", password }`，不要自己拼密码，交给 `Service.headers(endpoint)`。
- 它会读取本机注册文件（默认 `$XDG_STATE_HOME/opencode/service.json`，未设置时为 `~/.local/state/opencode/service.json`），确认进程还活着、版本兼容后复用，否则启动一个。细节见[第 12 章](12-local-service.md)。
- ⚠️ `Service` 只能在 Node 里用，不要打进浏览器包。浏览器 / 边缘函数请用方式 B。

### 方式 B：直连已知服务器

```ts
import { OpenCode } from "@opencode/client"

const client = OpenCode.make({
  baseUrl: "http://127.0.0.1:47821",
  headers: {
    // 这是本机 standalone 服务实测需要的 Basic Auth 形式：
    authorization: "Basic " + Buffer.from("opencode:" + password).toString("base64"),
    // 远端如果是 Bearer：authorization: `Bearer ${token}`，按实际部署为准
  },
})
```

> ⚠️ 安全提醒：密码 / token 只放在环境变量或密钥管理里，**不要**写进代码、日志或提交到仓库。浏览器直连时注意 CORS 与凭据暴露风险（第 3 章）。

---

## 4. 第一个完整程序

在目标项目目录下新建 `quickstart.mjs`（示例仓库的 `examples/quickstart.mjs` 就是这段逻辑）：

```js
import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"

const endpoint = await Service.ensure()
const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })

// 1) 在指定目录创建会话。不传 model 时使用服务器默认模型（可能来自配置）。
const session = await client.session.create({
  location: { directory: process.cwd() },
  title: "guide quickstart",
})

// 2) 投递输入。注意：返回的是入队条目，不是 AI 回答！
const inbox = await client.session.prompt({
  sessionID: session.id,
  text: "用一句话说明你是什么模型。",
})
console.log(`已入队：${inbox.id}（delivery=${inbox.delivery}）`)

// 3) 等本次执行结束。任务若需要权限审批，这里会一直等（审批场景见 stream-chat）。
await client.experimental.session.wait({ sessionID: session.id })

// 4) 读落库后的消息。默认倒序，order: "asc" 从头读。
const page = await client.message.list({ sessionID: session.id, order: "asc", limit: 20 })
const last = page.data.findLast((message) => message.type === "assistant")
if (!last || last.type !== "assistant") throw new Error("没有找到 assistant 回复（检查 idle.outcome 或执行错误）")
const text = last.content.filter((part) => part.type === "text").map((part) => part.text).join("")
console.log(`回复：${text}`)
console.log(`会话 ID：${session.id}`)
```

实测输出（隔离服务器，`deepseek-v4.1-flash-free` 免费模型，2026-12-18）：

```
已入队：msg_2867fb78b001vWlj5Gyw977en8（delivery=steer）
回复：我是 DeepSeek V4.1 Flash 1214 Free，通过 OpenCode 运行，可以帮你写代码、调试和完成项目任务。
会话 ID：ses_d79804881ffeX6Rxwl24TV8GYV
```

### 逐行拆解

| 步骤 | 你做了什么 | 背后发生了什么 |
| --- | --- | --- |
| `Service.ensure()` | 找到/启动服务 | 读注册文件 → 探测 `/api/info` → 版本匹配则复用，否则启动 `opencode serve --service` |
| `session.create` | 创建会话容器 | 服务器解析 Location（目录 → Project），落库一条会话记录，并发 `session.created` 事件 |
| `session.prompt` | 投递一条用户输入 | 服务器把它放进会话收件箱（未投递时 `inbox.list` 能看到）；如果会话空闲，执行引擎马上开始执行 |
| `session.wait` | 等服务端返回 | 服务器等该会话执行结束（空闲）才响应；期间模型输出已经通过事件流广播、并写进消息表 |
| `message.list` | 拉取转录 | 返回 `{ data, cursor }`；你的输入是 `user` 消息，模型回复是 `assistant` 消息，末尾还有一条 `idle` 记录 |

> ⚠️ `experimental.session.wait` 在实验命名空间下，虽然好用但属于可能变动的接口；生产里如果要做超时、取消、并发、流式 UI，推荐用事件（第 6、7 章）。另外 root 下的 `session.wait` 在 2.6.6 仍标记 `@deprecated`，指向 `experimental.session.wait`，新代码别用旧的。

---

## 5. 我到底该等多久？先认清三个"不是"

1. **`await session.prompt(...)` 完成 ≠ AI 回答完了**。它只代表服务器收下了输入（HTTP 200）。
2. **`await message.list(...)` 立刻调用通常看不到回答**。第一次调用可能只有 `user` 消息加待处理的输入；需要等执行结束再查，或边看事件边查。
3. **`experimental.session.wait` 返回 ≠ 一定成功**。要看最终消息里的 `idle.outcome`（`succeeded` / `failed` / `interrupted`）或 `session.get().outcome`。`wait` 只表示"不忙了"。

一个健壮的结果判断：

```ts
await client.experimental.session.wait({ sessionID: session.id })
const page = await client.message.list({ sessionID: session.id, order: "desc", limit: 20 })
const idle = page.data.find((m) => m.type === "idle")
if (idle && idle.outcome !== "succeeded") {
  throw new Error(`执行未成功: ${idle.outcome} ${JSON.stringify(idle.error ?? null)}`)
}
const answer = page.data.find((m) => m.type === "assistant") // 倒序里的最新 assistant
```

---

## 6. 流式版预告

真实产品几乎都需要边生成边显示。下面这段是**简化骨架**（省略了连接失败/超时、权限、表单和 `failed/interrupted` 细节——这些不能省，完整版见 `examples/stream-chat.mjs` 与第 6 章）：

```js
const abort = new AbortController()
let markConnected
const connected = new Promise((resolve) => (markConnected = resolve))
let sessionID
let markFinished
const finished = new Promise((resolve) => (markFinished = resolve))

// 事件消费者必须和 prompt 并发跑，不能挡在 prompt 前面
async function consume() {
  for await (const event of client.event.subscribe({ signal: abort.signal })) {
    if (event.type === "server.connected") {
      markConnected()
      continue
    }
    // 注意：form.created 的会话 ID 在 event.data.form.sessionID，不在 event.data.sessionID
    const eventSessionID = event.type === "form.created" ? event.data.form.sessionID : event.data?.sessionID
    if (eventSessionID !== sessionID) continue
    if (event.type === "session.text.delta") process.stdout.write(event.data.delta)
    if (
      event.type === "session.execution.succeeded" ||
      event.type === "session.execution.failed" ||
      event.type === "session.execution.interrupted"
    ) {
      markFinished(event)
      return
    }
  }
}

const consuming = consume()
await connected // 等事件流真正连上，避免漏事件

const session = await client.session.create({ location: { directory }, title: "stream demo" })
sessionID = session.id
await client.session.prompt({ sessionID, text: "你好" })
const end = await finished // 简化版没有超时；真实代码要加 withTimeout / AbortSignal.timeout
console.log(`\n[${end.type}]`)
await consuming
abort.abort()
```

注意顺序：**先开始消费事件并等 `server.connected`，再 `prompt`**。事件不重放，晚订阅就错过开头。第 6 章会给出带连接失败、超时、权限交互和清理的完整版本（`examples/stream-chat.mjs`）。

---

## 7. 第一次报错怎么查

| 现象 | 最可能原因 | 排查 |
| --- | --- | --- |
| `UnauthorizedError: Authentication required`（`_tag: "UnauthorizedError"`） | 没带认证头，或密码/token 错 | 本机服务用 `Service.ensure()` + `Service.headers(endpoint)`；手动连接确认密码来自当前服务（重启服务密码会变） |
| `ClientError: Transport: fetch failed` | 地址不通、服务没起、端口错、网络/代理 | `curl -i <baseUrl>/api/info`；确认服务监听地址（`0.0.0.0` 在容器/远程场景要换可达地址） |
| 浏览器里 `TypeError: Failed to fetch` / CORS 报错 | 服务器未允许你的 Origin，或跨域自定义头触发预检 | 配置服务端 CORS；不要在前端硬编码服务密码（用后端代理或短时 ticket 场景） |
| `LocationNotFoundError: Location not found: /path` | 目录不存在或服务器无权访问 | 目录必须在服务器所在机器上真实存在；远程服务器传的是**服务器上的路径**，不是本机路径 |
| `ModelNotFoundError` / `ProviderNotFoundError` / 模型无权限 | 会话指定模型不可用或没配置 Provider | 先 `model.list({ location })` / `model.default({ location })` 看可用模型；创建会话时可省略 `model` 用默认值 |
| `prompt` 很快返回，但读不到回答 | 这是正常异步行为；执行还没结束 | 用 `experimental.session.wait` 或订阅 `session.execution.succeeded` 后再读消息 |
| `wait` 一直不返回 | 执行卡在权限申请 / 表单，或模型很慢 | 订阅 `permission.asked` / `form.created` 事件并回复；或给 wait 传 `AbortSignal`（见第 6 章） |

---

## 8. 练习

1. 把示例里的 `directory` 改成另一个真实存在的目录，观察 `session.get` 返回的 `projectID` 和 `location` 是否变化。
2. 不传 `title` 创建会话，跑完一轮后调用 `session.get`，看看服务端是否自动生成了标题。
3. 把 `prompt` 文本换成一个需要读文件的任务（例如"读 README.md 并用一句话总结"），观察 `message.list` 里是否出现了 `type: "tool"` 的内容块。
4. 故意把 `baseUrl` 改成不存在的端口，打印捕获到的错误对象：`name`、`reason`、`cause` 分别是什么？（答案在第 3 章）

下一章：[03 客户端与请求](03-client-and-requests.md) —— 把 `OpenCode.make`、请求选项、响应形态和错误体系讲透。
