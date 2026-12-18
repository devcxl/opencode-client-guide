// Solid 入口：createClientConnection 管事件连接，createData 维护响应式本地 store。
import { createRoot } from "solid-js"
import { OpenCode } from "@opencode/client"
import { createClientConnection, createData } from "@opencode/client/solid"
import { Service } from "@opencode/client/service"

const directory = process.env.OPENCODE_DIRECTORY ?? process.cwd()
const endpoint = process.env.OPENCODE_URL
  ? {
      url: process.env.OPENCODE_URL,
      auth: process.env.OPENCODE_PASSWORD
        ? { type: "basic", username: "opencode", password: process.env.OPENCODE_PASSWORD }
        : undefined,
    }
  : await Service.ensure()

const api = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

let dispose
let resolveDone, rejectDone
const done = new Promise((resolve, reject) => {
  resolveDone = resolve
  rejectDone = reject
})

createRoot((cleanup) => {
  dispose = cleanup

  // 一个极简事件总线：createClientConnection 收事件 → 分发给 createData
  const byType = new Map()
  const listeners = new Set()
  const bus = {
    on(type, handler) {
      if (!byType.has(type)) byType.set(type, new Set())
      byType.get(type).add(handler)
      return () => byType.get(type)?.delete(handler)
    },
    listen(handler) {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
  }
  const publish = (event) => {
    for (const handler of byType.get(event.type) ?? []) handler(event)
    for (const listener of listeners) listener({ name: event.type, details: event })
  }

  const connection = createClientConnection(api, { onEvent: publish })
  const data = createData({
    api: () => api,
    directory,
    event: bus,
    connection,
    onError: (error) => console.error("store refresh failed:", error),
  })

  void (async () => {
    // 1) 等连接就绪（有超时）
    while (connection.status() !== "connected") await sleep(50)
    console.log("connection:", connection.status())

    // 2) 乐观创建：立刻拿到本地 id，request 才是真正的 HTTP 创建
    const { id, request } = data.session.create({ title: "guide solid" })
    console.log("session:", id)
    await withTimeout(request, 10_000, "创建会话")
    data.session.setStatus(id, "running")

    // prompt 会先乐观写进 store（pending + user 消息），再发请求
    await withTimeout(
      data.session.prompt({ sessionID: id, text: "Reply with exactly: solid works" }),
      10_000,
      "投递 prompt",
    )

    // 3) 事件驱动 store 追加 assistant / idle 消息；轮询等 idle 出现（最多 30 秒）
    let idle
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      idle = data.session.message.list(id).find((message) => message.type === "idle")
      if (idle) break
      await sleep(100)
    }
    if (!idle) {
      // 超时不删会话：它可能仍在服务器上运行，需要用户检查/中断
      throw new Error(`等待 idle 超时；会话 ${id} 可能仍在运行，未自动删除`)
    }
    console.log("idle message outcome:", idle.outcome)
    if (idle.outcome !== "succeeded") {
      throw new Error(`执行未成功：${idle.outcome} ${JSON.stringify(idle.error ?? null)}（会话 ${id} 保留）`)
    }

    const messages = data.session.message.list(id)
    console.log("message types:", messages.map((message) => message.type))
    const text = messages
      .filter((message) => message.type === "assistant")
      .flatMap((message) => message.content)
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("")
    console.log("answer:", text)

    // 4) 只在确认执行结束后才删除会话
    await api.session.remove({ sessionID: id })
  })().then(resolveDone, rejectDone)
})

try {
  await withTimeout(done, 60_000, "示例总流程")
} finally {
  dispose()
  console.log("disposed")
}
