import { randomUUID } from "node:crypto"
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http"
import { createServer as createSecureServer } from "node:https"
import type pg from "pg"
import { sessionResult } from "../src/domain/contracts.ts"
import { inTransaction } from "./db.ts"
import { conflict, HttpFailure, pgCode } from "./failure.ts"
import { looksLikeJwt, type VerifiedIdentity, type Verifier } from "./federation.ts"
import { schemaVersion } from "./migrate.ts"
import type { releaseHttpSettings } from "./release-config.ts"
import { authPaths, type IdentityMode, route } from "./routes.ts"

type ReleaseHttp = ReturnType<typeof releaseHttpSettings>

const maxBytes = 8192

async function readJson(request: IncomingMessage) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(request.headers["content-type"] ?? "")) {
    throw new HttpFailure(415, "UNSUPPORTED_TYPE", "Send JSON.")
  }
  if (Number(request.headers["content-length"]) > maxBytes) {
    throw new HttpFailure(413, "BODY_TOO_LARGE", "The request is too large.")
  }
  let bytes = 0
  const chunks: Buffer[] = []
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > maxBytes) throw new HttpFailure(413, "BODY_TOO_LARGE", "The request is too large.")
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"))
  } catch {
    throw new HttpFailure(400, "INVALID_JSON", "Send valid JSON.")
  }
}

function write(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...(status === 429 ? { "Retry-After": "60" } : {}),
    ...(status >= 400 ? { Connection: "close" } : {}),
  })
  response.end(JSON.stringify(data))
}

function requestFailure(error: unknown) {
  const code = pgCode(error)
  if (error instanceof HttpFailure) return error
  if (code === "23505") return conflict("ALREADY_EXISTS", "That value is already in use.")
  if (["40001", "40P01", "55P03", "57014", "25P03", "57P01"].includes(code)) {
    return new HttpFailure(503, "RETRY_LATER", "The service is busy. Retry the same action.")
  }
  return new HttpFailure(500, "SERVER_ERROR", "TeamFlow could not complete the request.")
}

function requestUrl(request: IncomingMessage, approved?: URL) {
  const target = request.url ?? ""
  const host = request.headers.host ?? ""
  if (
    (approved ? host !== approved.host : !/^127\.0\.0\.1:\d{1,5}$/.test(host)) ||
    request.headers.origin ||
    request.headers["sec-fetch-site"] ||
    !target.startsWith("/") ||
    target.startsWith("//") ||
    target.includes("\\") ||
    target.length > 900
  ) {
    if (approved) throw new HttpFailure(400, "INVALID_ORIGIN", "Connect directly to the approved TeamFlow API.")
    throw new HttpFailure(400, "LOCAL_ONLY", "Connect directly to the local TeamFlow API.")
  }
  return new URL(target, approved ?? "http://127.0.0.1")
}

export type ServerIdentity = { verifier?: Verifier; passwords: boolean }

export function teamflowServer(
  pool: pg.Pool,
  release?: ReleaseHttp,
  accepted: ServerIdentity = { passwords: true },
) {
  const mode: IdentityMode = { issuer: accepted.verifier?.settings.issuer, passwords: accepted.passwords }
  let windowStarted = 0
  let requests = 0
  let authRequests = 0
  let inFlight = 0
  let authInFlight = 0

  const options = {
    requestTimeout: 6000,
    headersTimeout: 4000,
    maxHeaderSize: 8192,
    connectionsCheckingInterval: 1000,
  }
  const handle: RequestListener = async (request, response) => {
    const correlationId = randomUUID()
    let admitted = false
    let authenticating = false
    try {
      if (release?.hsts) response.setHeader("Strict-Transport-Security", "max-age=31536000")
      const url = requestUrl(request, release?.origin)
      const now = Date.now()
      if (now - windowStarted >= 60000) {
        windowStarted = now
        requests = authRequests = 0
      }
      authenticating = authPaths.has(url.pathname)
      if (++requests > 240 || inFlight >= 12 || (authenticating && (++authRequests > 24 || authInFlight >= 2))) {
        throw new HttpFailure(429, "RATE_LIMIT", "Too many requests. Try again in a minute.")
      }
      admitted = true
      inFlight++
      if (authenticating) authInFlight++
      if (request.method === "GET" && url.pathname === "/healthz") {
        const version = await inTransaction(pool, (tx) =>
          tx.query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1"),
        )
        const ready = version.rows[0]?.version === schemaVersion
        return write(response, ready ? 200 : 503, { ready })
      }
      if (release && !release.allowBootstrap && url.pathname === "/v1/auth/bootstrap") {
        throw new HttpFailure(404, "NOT_FOUND", "This item is unavailable.")
      }
      const body = request.method === "POST" ? await readJson(request) : undefined
      const bearer = request.headers.authorization?.startsWith("Bearer ")
        ? request.headers.authorization.slice(7)
        : ""
      const presented = sessionResult.safeParse({ token: bearer })
      const token = accepted.passwords && presented.success ? presented.data.token : ""
      // The issuer key lookup may use the network, so a signed token is verified before a transaction opens.
      // A token that does not verify is treated as no credential, and the route then answers 401.
      let identity: VerifiedIdentity | undefined
      if (accepted.verifier && looksLikeJwt(bearer)) {
        identity = await accepted.verifier.verify(bearer).catch(() => undefined)
      }
      const operation = request.headers["idempotency-key"]
      const result = await inTransaction(pool, (tx) =>
        route(tx, {
          method: request.method ?? "",
          path: url.pathname,
          query: url.searchParams,
          token,
          identity,
          mode,
          operationId: typeof operation === "string" ? operation : undefined,
          correlationId,
          body,
        }),
      )
      write(response, 200, result)
    } catch (error) {
      const failure = requestFailure(error)
      if (failure.status === 500)
        console.error(JSON.stringify({ correlationId, code: pgCode(error), event: "request.failed" }))
      write(response, failure.status, {
        code: failure.code,
        message: failure.message,
        correlationId,
        fieldErrors: failure.fieldErrors,
      })
    } finally {
      if (admitted) {
        inFlight--
        if (authenticating) authInFlight--
      }
    }
  }
  const server = release
    ? createSecureServer({ ...options, ...release.tls }, handle)
    : createServer(options, handle)
  server.maxConnections = 32
  return server
}
