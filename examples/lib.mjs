import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"

/**
 * 连接 OpenCode v2 服务器。
 *
 * 1. 设置了 OPENCODE_URL：直连指定服务器（可选 OPENCODE_PASSWORD 走 Basic Auth）
 * 2. 未设置：使用本机后台服务（发现健康的服务，没有就启动一个）
 *
 * OPENCODE_DIRECTORY 用来指定工作目录，默认当前目录。
 */
export async function connect() {
  const directory = process.env.OPENCODE_DIRECTORY ?? process.cwd()
  if (process.env.OPENCODE_URL) {
    const auth = process.env.OPENCODE_PASSWORD
      ? { authorization: `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`).toString("base64")}` }
      : undefined
    return { client: OpenCode.make({ baseUrl: process.env.OPENCODE_URL, headers: auth }), directory }
  }
  const endpoint = await Service.ensure()
  return {
    client: OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) }),
    directory,
  }
}

/** 从一条 assistant 消息里提取所有 text 片段（忽略 reasoning / tool）。 */
export function textOf(message) {
  if (message?.type !== "assistant") return ""
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")
}
