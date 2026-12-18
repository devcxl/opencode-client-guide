// 事件驱动的对话：流式打印文本，交互式处理权限申请，执行终态后退出。
// 非交互环境（无 TTY）默认拒绝权限申请；只有显式设置 OPENCODE_AUTO_APPROVE=1 才会自动同意一次。
import { createInterface } from "node:readline/promises"
import { connect, textOf } from "./lib.mjs"

const { client, directory } = await connect()
const prompt = process.argv.slice(2).join(" ") || "Reply with exactly: stream works"
const autoApprove = process.env.OPENCODE_AUTO_APPROVE === "1"
const CONNECT_TIMEOUT_MS = 10_000
const EXECUTION_TIMEOUT_MS = Number(process.env.OPENCODE_TIMEOUT_MS ?? 120_000)

const abort = new AbortController()
let markConnected, failConnected, markFinished, failFinished
const connected = new Promise((resolve, reject) => {
  markConnected = resolve
  failConnected = reject
})
const finished = new Promise((resolve, reject) => {
  markFinished = resolve
  failFinished = reject
})
let sessionID
let stopped = false

async function decidePermission(request) {
  console.log(`\n[permission] ${request.action} ${request.resources.join(", ")}（会话 ${request.sessionID}）`)
  if (autoApprove) {
    console.log("[permission] OPENCODE_AUTO_APPROVE=1 → once")
    return "once"
  }
  if (!process.stdin.isTTY) {
    console.log("[permission] 非交互环境默认拒绝；确实需要自动同意时请设置 OPENCODE_AUTO_APPROVE=1")
    return "reject"
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question("允许吗？[o]nce / [a]lways / [r]eject（默认 reject）: ")).trim().toLowerCase()
    if (answer === "o" || answer === "once") return "once"
    if (answer === "a" || answer === "always") return "always"
    return "reject"
  } finally {
    rl.close()
  }
}

async function readEvents() {
  try {
    for await (const event of client.event.subscribe({ signal: abort.signal })) {
      if (event.type === "server.connected") {
        markConnected()
        continue
      }
      // form.created 的会话 ID 在 data.form.sessionID，其它多数事件在 data.sessionID
      const eventSessionID = event.type === "form.created" ? event.data.form.sessionID : event.data?.sessionID
      if (event.type === "permission.asked") {
        if (eventSessionID !== sessionID) continue
        const decision = await decidePermission(event.data)
        await client.permission.reply({ sessionID: eventSessionID, requestID: event.data.id, decision })
        continue
      }
      if (event.type === "form.created" && eventSessionID === sessionID) {
        // 这个极简示例不渲染表单；真实产品应展示它并调用 session.form.reply / cancel
        console.log(`\n[form] 收到表单 ${event.data.form.id}（${event.data.form.title}），本示例不处理`)
        continue
      }
      if (eventSessionID !== sessionID) continue

      if (event.type === "session.text.delta") {
        process.stdout.write(event.data.delta)
        continue
      }
      if (event.type.startsWith("session.tool.")) {
        console.log(`\n[tool] ${event.type}`)
        continue
      }
      if (
        event.type === "session.execution.succeeded" ||
        event.type === "session.execution.failed" ||
        event.type === "session.execution.interrupted"
      ) {
        stopped = true
        markFinished(event)
        return
      }
    }
    if (!abort.signal.aborted && !stopped) throw new Error("事件流在收到执行终态前结束")
  } catch (error) {
    if (abort.signal.aborted) return
    failConnected(error)
    failFinished(error)
  }
}

function withTimeout(promise, ms, label) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

const reading = readEvents()

try {
  await withTimeout(connected, CONNECT_TIMEOUT_MS, "连接事件流") // 先连上，再触发，避免漏事件
  const session = await client.session.create({ location: { directory }, title: "guide stream-chat" })
  sessionID = session.id
  console.log(`会话：${sessionID}`)

  await client.session.prompt({ sessionID, text: prompt })
  const end = await withTimeout(finished, EXECUTION_TIMEOUT_MS, "等待执行结束")
  console.log(`\n[${end.type}]`)
  if (end.type !== "session.execution.succeeded") {
    process.exitCode = 1 // 失败/被中断不是成功退出
  }
  if (end.type === "session.execution.failed") {
    console.error(JSON.stringify(end.data.error, null, 2))
  }

  // 事件流只给增量；落库后的完整内容从 message.list 读
  const page = await client.message.list({ sessionID, order: "desc", limit: 20 })
  const last = page.data.find((message) => message.type === "assistant")
  console.log(`[transcript] ${textOf(last)}`)
} finally {
  abort.abort()
  await reading
}
