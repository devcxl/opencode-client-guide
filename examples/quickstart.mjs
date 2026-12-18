// 最短的完整流程：建会话 → 发消息 → 等执行结束 → 读回复
import { connect, textOf } from "./lib.mjs"

const { client, directory } = await connect()

const session = await client.session.create({
  location: { directory },
  title: "guide quickstart",
})

const inbox = await client.session.prompt({
  sessionID: session.id,
  text: "用一句话说明你是什么模型。",
})
console.log(`已入队：${inbox.id}（delivery=${inbox.delivery}）`)

// 等这次执行跑完（如果任务需要权限审批，这里会一直等；审批场景见 stream-chat.mjs）
await client.experimental.session.wait({ sessionID: session.id })

// 默认倒序返回，最新消息在前；order: "asc" 方便从头读
const page = await client.message.list({ sessionID: session.id, order: "asc", limit: 20 })
const last = page.data.findLast((message) => message.type === "assistant")
console.log(`回复：${textOf(last)}`)
console.log(`会话 ID：${session.id}`)
