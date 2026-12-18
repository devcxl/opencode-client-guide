// 一次性任务：执行完拿到文本，顺手删掉会话。
// 适合后台任务、定时任务；如果任务会触发权限审批，请改用事件模式（见 stream-chat.mjs）。
import { connect, textOf } from "./lib.mjs"

const prompt = process.argv.slice(2).join(" ") || "Reply with exactly: one-shot works"
const { client, directory } = await connect()

const session = await client.session.create({
  location: { directory },
  title: "guide one-shot",
})

try {
  await client.session.prompt({ sessionID: session.id, text: prompt })
  await client.experimental.session.wait({ sessionID: session.id })

  const page = await client.message.list({ sessionID: session.id, order: "desc", limit: 20 })
  const idle = page.data.find((message) => message.type === "idle")
  if (idle && idle.outcome !== "succeeded") {
    throw new Error(`执行未成功：${idle.outcome} ${JSON.stringify(idle.error ?? null)}`)
  }
  const answer = page.data.find((message) => message.type === "assistant")
  console.log(textOf(answer))
} finally {
  await client.session.remove({ sessionID: session.id })
}
