// 这些代码只用于 `npm run typecheck`（tsc --noEmit）检查指南里的类型用法，不会被执行。
// 运行示例请看 quickstart.mjs / one-shot.mjs / stream-chat.mjs / effect-client.mjs / solid-store.mjs。
import { OpenCode, ClientError, isSessionNotFoundError, isUnauthorizedError, isLocationNotFoundError, type OpenCodeClient, type SessionMessageInfo, type OpenCodeEvent } from "@opencode/client"
import { Service } from "@opencode/client/service"
import { connectClientMcp } from "@opencode/client/mcp"
import { withMediaRefs, mediaHashFromUri } from "@opencode/client"

async function quickstart(directory: string) {
  const endpoint = await Service.ensure({ version: (v) => v.startsWith("2.") })
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
  const session = await client.session.create({ location: { directory }, title: "demo" })
  const inbox = await client.session.prompt({ sessionID: session.id, text: "hi", delivery: "queue" })
  const delivery: "steer" | "queue" = inbox.delivery
  await client.session.inbox.update({ sessionID: session.id, inboxID: inbox.id, delivery: "steer" })
  await client.experimental.session.wait({ sessionID: session.id }, { signal: AbortSignal.timeout(1000) })

  const page = await client.message.list({ sessionID: session.id, order: "asc", limit: 20 })
  const last = page.data.findLast((m) => m.type === "assistant")
  if (last && last.type === "assistant") {
    const text = last.content.filter((p) => p.type === "text").map((p) => p.text).join("")
    const tool = last.content.find((p) => p.type === "tool")
    if (tool && tool.type === "tool" && tool.state.status === "completed") {
      console.log(tool.state.content[0])
    }
    console.log(text)
  }
  const cursor: string | null | undefined = page.cursor.next
  if (cursor) await client.message.list({ sessionID: session.id, order: "asc", limit: 20, cursor })

  const active = await client.session.active()
  console.log(active[session.id])

  // events
  const ac = new AbortController()
  for await (const event of client.event.subscribe({ types: ["session.text.delta", "session.execution.succeeded", "permission.asked"], signal: ac.signal })) {
    if (event.type === "session.text.delta") {
      const d: string = event.data.delta
      console.log(d)
    } else if (event.type === "session.execution.succeeded") {
      const sid: string = event.data.sessionID
      console.log(sid)
    } else if (event.type === "permission.asked") {
      // 共享事件流：只处理属于当前会话的请求
      if (event.data.sessionID === session.id) {
        await client.permission.reply({ sessionID: event.data.sessionID, requestID: event.data.id, decision: "once" })
      }
    }
  }

  // files / vcs / shell / pty
  const loc = { location: { directory } }
  const bytes: Uint8Array = await client.file.read({ ...loc, path: "README.md" })
  console.log(new TextDecoder().decode(bytes))
  await client.experimental.file.write({ ...loc, path: "a.txt", payload: new TextEncoder().encode("x") })
  const diff = await client.vcs.diff({ ...loc, mode: "working" })
  console.log(diff.data[0]?.patch)
  const sh = await client.shell.create({ ...loc, command: "echo hi" })
  const out = await client.shell.output({ ...loc, id: sh.data.id, cursor: 0 })
  console.log(out.data.output, out.data.cursor)
  const pty = await client.pty.create({ ...loc, command: "bash" })
  const token = await client.pty.connect.token({ ...loc, ptyID: pty.data.id, "x-opencode-ticket": "1" })
  console.log(token.data.ticket)

  // forms
  const form = await client.session.form.create({
    sessionID: session.id, title: "Deploy",
    fields: [
      { key: "env", type: "string", title: "Env", required: true, options: [{ value: "dev", label: "Dev" }] },
      { key: "confirm", type: "boolean", title: "Confirm" },
    ],
  })
  await client.session.form.reply({ sessionID: session.id, formID: form.id, answer: { env: "dev", confirm: true } })

  // media refs
  const mediaClient = withMediaRefs(client)
  const list = await mediaClient.message.list({ sessionID: session.id }, { mediaRefs: false })
  const hash = mediaHashFromUri("media:" + "a".repeat(64))
  if (hash) await client.experimental.media.get({ hash })
  console.log(list.data.length)

  // errors
  try {
    await client.session.get({ sessionID: "ses_missing" })
  } catch (error: unknown) {
    if (error instanceof ClientError) {
      const reason: string = error.reason
      console.log(reason, error.cause)
    } else if (isSessionNotFoundError(error)) {
      console.log(error.sessionID, error.message)
    } else if (isLocationNotFoundError(error)) {
      console.log(error.location)
    } else if (isUnauthorizedError(error)) {
      console.log(error.message)
    }
  }
}

async function rpcDemo(client: OpenCodeClient) {
  const Acme = {
    id: "acme",
    methods: {
      search: {
        input: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
        output: { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false },
        errors: { not_found: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false } },
      },
    },
    events: { updated: { schema: { type: "object", properties: { itemID: { type: "string" }, text: { type: "string" } }, required: ["itemID", "text"], additionalProperties: false } } },
  } as const satisfies import("@opencode/schema/rpc").Rpc.PortableDefinition

  const acme = client.rpc(Acme)
  const result = await acme.search({ query: "hello" }, { location: { directory: "/tmp" }, signal: AbortSignal.timeout(1000) })
  console.log(result)
  const unsub = acme.events.on("updated", (event) => {
    console.log(event.type, event.location.directory, event.data)
  })
  unsub()
  for await (const event of acme.events.subscribe("updated")) {
    console.log(event.data)
    break
  }
  await client.rpc.call({ rpcID: "acme", method: "search", input: { query: "x" }, location: { directory: "/tmp" } })
}

function mcpDemo() {
  const conn = connectClientMcp({
    url: "http://127.0.0.1:47821",
    name: "guidetools",
    directory: "/tmp",
    headers: { authorization: "Basic xxx" },
    tools: [{
      name: "sum",
      description: "Add two numbers",
      inputSchema: { properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
      handler: (args, ctx) => ({ content: [{ type: "text", text: `${args.a} ${ctx.sessionID ?? ""}` }] }),
    }],
  })
  void conn.close()
}

// Effect
import { Deferred, Effect, Fiber, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { AbsolutePath, Location, OpenCode as EffectOpenCode, Session } from "@opencode/client/effect"

const effectProgram = Effect.gen(function* () {
  const base = yield* HttpClient.HttpClient
  const httpClient = HttpClient.mapRequest(base, (r) => HttpClientRequest.setHeaders(r, { authorization: "Basic xxx" }))
  const client = yield* EffectOpenCode.make({ baseUrl: "http://127.0.0.1:47821" }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  )
  const session = yield* client.session.create({ location: Location.Ref.make({ directory: AbsolutePath.make("/tmp") }), title: "t" })
  const ready = yield* Deferred.make<void>()

  const fiber = yield* client.event
    .subscribe({
      types: ["session.text.delta", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"],
    })
    .pipe(
      Stream.tap((event) =>
        event.type === "server.connected" ? Deferred.succeed(ready, undefined).pipe(Effect.asVoid) : Effect.void,
      ),
      Stream.filter((event) => event.type !== "server.connected" && event.data.sessionID === session.id),
      Stream.takeUntil(
        (event) =>
          event.type === "session.execution.succeeded" ||
          event.type === "session.execution.failed" ||
          event.type === "session.execution.interrupted",
      ),
      Stream.tap((event) =>
        Effect.sync(() => {
          if (event.type === "session.text.delta") console.log(event.data.delta)
          else if (event.type !== "session.execution.succeeded") console.error(event.type, event.data)
        }),
      ),
      Stream.runDrain,
      Effect.forkChild,
    )

  yield* Deferred.await(ready)
  yield* client.session.prompt({ sessionID: session.id, text: "hi" })
  yield* Fiber.join(fiber)

  const handled = yield* client.session.get({ sessionID: Session.ID.make("ses_missing") }).pipe(
    Effect.catchTag("SessionNotFoundError", (e) => Effect.succeed({ tag: e._tag })),
  )
  console.log(handled)
})
void Effect.runPromise(effectProgram.pipe(Effect.timeout("30 seconds"), Effect.provide(FetchHttpClient.layer)))

// Solid
import { createRoot } from "solid-js"
import { createClientConnection, createData, lastAssistantWithUsage, createSessionRetention } from "@opencode/client/solid"

function solidDemo(client: OpenCodeClient, directory: string) {
  createRoot((dispose) => {
    const handlers = new Map<string, Set<(event: any) => void>>()
    const listeners = new Set<(payload: { name: string; details: OpenCodeEvent }) => void>()
    const bus = {
      on: (type: OpenCodeEvent["type"], handler: (event: any) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set())
        handlers.get(type)!.add(handler)
        return () => { handlers.get(type)!.delete(handler) }
      },
      listen: (handler: (event: { name: OpenCodeEvent["type"]; details: OpenCodeEvent }) => void) => {
        listeners.add(handler as any)
        return () => { listeners.delete(handler as any) }
      },
    }
    const connection = createClientConnection(client, {
      onEvent: (event) => { for (const h of handlers.get(event.type) ?? []) h(event) },
      reconnect: async () => client,
      pageLifecycle: true,
    })
    const data = createData({ api: () => client, directory, event: bus as any, connection, omitToolFileData: true })
    const created = data.session.create({ title: "solid", model: { providerID: "p", id: "m" } })
    void created.request.then((info) => {
      data.session.sync(info.id)
      data.session.message.sync(info.id)
    })
    void data.session.prompt({ sessionID: created.id, text: "hi", delivery: "steer" })
    const messages: SessionMessageInfo[] = data.session.message.list(created.id)
    console.log(lastAssistantWithUsage(messages))
    createSessionRetention({ session: data.session, current: () => created.id, keep: () => [], limit: 20 })
    data.location.model.sync({ directory })
    console.log(data.location.model.list({ directory })?.length)
    console.log(connection.status(), data.session.missing("x"))
    dispose()
  })
}

async function client266(client: OpenCodeClient, directory: string, sessionID: string) {
  const loc = { location: { directory } }
  const scratch = await client.experimental.location.scratch()
  console.log(scratch.directory)

  const usage = await client.experimental.session.contextUsage({ sessionID, topItems: 5, includeText: true })
  console.log(usage.window.measured, usage.window.limit, usage.cache.misses, usage.steps.length)
  const raw = await client.experimental.session.contextRaw({ sessionID, includePrompt: true })
  console.log(raw.measuredPrompt, raw.parts.length)
  const assets = await client.experimental.session.asset({ sessionID, type: ["image", "document"], limit: 10, counts: true })
  console.log(assets.data[0]?.mime, assets.counts?.image, assets.cursor.next)

  const speech: Uint8Array = await client.experimental.generate.speech({
    model: { providerID: "p", id: "m" },
    text: "hi",
    voice: "alloy",
    format: "mp3",
  })
  console.log(speech.byteLength)
  const transcription = await client.experimental.generate.transcription({
    model: { providerID: "p", id: "m" },
    audio: { data: "AAAA", mime: "audio/wav" },
    timestamps: "word",
  })
  console.log(transcription.text, transcription.words?.length)

  const resource = await client.experimental.mcp.app.resource({ server: "s", sessionID, uri: "ui://app" })
  console.log(resource.data.contents[0]?.uri)
  const appResult = await client.experimental.mcp.app.call({ server: "s", sessionID, name: "tool", arguments: { x: 1 } })
  console.log(appResult.data.isError, appResult.data.structuredContent)

  const automation = await client.experimental.automation.create({
    name: "demo",
    sessionID,
    trigger: { type: "every", every: "3 days" },
    action: { type: "shell", command: "echo hi" },
    timeout: "1 minute",
  })
  const updated = await client.experimental.automation.update({ automationID: automation.id, name: "demo2", timeout: "5 minutes" })
  console.log(updated.timeout, updated.running)
  await client.experimental.automation.delete({ automationID: automation.id })

  const secrets = await client.experimental.secret.list({ scope: "project" })
  console.log(secrets.length)
  const saved = await client.experimental.secret.set({ name: "API_KEY", value: "x", scope: "project" })
  console.log(saved.name, saved.scope)
  await client.experimental.secret.remove({ name: "API_KEY", scope: "project" })

  for await (const event of client.event.subscribe({ types: ["session.asset.added", "env_secret.updated"] })) {
    if (event.type === "session.asset.added") console.log(event.data.asset.id)
    else if ("name" in event.data) console.log(event.data.name, event.data.scope)
    break
  }
}

void quickstart
void rpcDemo
void mcpDemo
void solidDemo
void client266
