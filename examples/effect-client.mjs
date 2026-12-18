// Effect 入口：用 Effect 生成器写业务流程，用 Schema 值构造 location。
import { Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { AbsolutePath, Location, OpenCode } from "@opencode/client/effect"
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

const program = Effect.gen(function* () {
  // 给底层 HttpClient 统一加上认证头
  const baseHttp = yield* HttpClient.HttpClient
  const httpClient = HttpClient.mapRequest(baseHttp, (request) =>
    HttpClientRequest.setHeaders(request, Service.headers(endpoint) ?? {}),
  )

  const client = yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  )

  const info = yield* client.server.info()
  yield* Effect.log(`server ${info.version}`)

  const location = Location.Ref.make({ directory: AbsolutePath.make(directory) })
  const session = yield* client.session.create({ location, title: "guide effect" })

  yield* client.session.prompt({
    sessionID: session.id,
    text: "Reply with exactly: effect works",
  })
  yield* client.experimental.session.wait({ sessionID: session.id })

  const page = yield* client.message.list({ sessionID: session.id, order: "desc", limit: 10 })
  const answer = page.data.find((message) => message.type === "assistant")
  const text = answer && answer.type === "assistant"
    ? answer.content.filter((part) => part.type === "text").map((part) => part.text).join("")
    : ""
  yield* Effect.log(`answer: ${text}`)
  yield* client.session.remove({ sessionID: session.id })
})

await Effect.runPromise(program.pipe(Effect.provide(FetchHttpClient.layer)))
