/**
 * The request handling every private route shares: the fence in front of the
 * user's own data, the method check, the bounded body read and the JSON answer.
 */
import type { DshContext, DshPeerScope, DshRequest, DshResponse } from './dsh'

/**
 * Current hosts fence and authenticate routes inside `webServer` before calling the
 * handler with an authenticated `peer` (requiring `owner` and non-aborted signal on
 * private routes). Earlier hosts fall back to `connection.requestRejection`, then a
 * loopback peer and Host/Origin check.
 */
export function refusalOf(ctx: DshContext, req: DshRequest, peer?: DshPeerScope) {
  if (peer !== undefined) {
    if (peer === null || typeof peer !== 'object' || peer.signal?.aborted === true) return 403
    return peer.principal?.kind === 'owner' ? undefined : 403
  }
  const connection = ctx.get('connection')
  if (typeof connection?.requestRejection === 'function') return connection.requestRejection(req)
  if (!isLoopbackPeer(req.socket.remoteAddress)) return 403
  const host = req.headers.host
  if (host === undefined || host === '' || /[@/?#\\\s]/.test(host) || !URL.canParse(`http://${host}`)) return 403
  const parsedHost = new URL(`http://${host}`)
  if (parsedHost.username !== '' || parsedHost.password !== '' || parsedHost.pathname !== '/') return 403
  const name = parsedHost.hostname
  if (name !== 'localhost' && name !== '[::1]' && !/^127\.\d+\.\d+\.\d+$/.test(name)) return 403
  const site = req.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 403
  const origin = req.headers.origin
  if (origin === undefined) return undefined
  if (!URL.canParse(origin)) return 403
  return new URL(origin).host === parsedHost.host ? undefined : 403
}

/** Accept IPv4 `127/8`, IPv6 `::1` and Node's IPv4-mapped dual-stack spelling. */
function isLoopbackPeer(address: string | undefined) {
  if (address === undefined) return false
  const plain = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address
  return plain === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(plain)
}

/** Send one JSON response; `method === 'HEAD'` writes headers with no body. */
export function sendJson(res: DshResponse, status: number, payload: unknown, method?: string) {
  const body = Buffer.from(JSON.stringify(payload))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(body.byteLength),
    'cache-control': 'no-store',
  })
  res.end(method === 'HEAD' ? undefined : body)
}

/** Answer a route failure without writing past already-sent response headers (D12). */
export function routeFailure(res: DshResponse, error: unknown) {
  if (res.headersSent) res.destroy()
  else sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
}

/** Send 405 with `Allow` for unsupported methods and report whether the request was refused. */
export function methodRefused(req: DshRequest, res: DshResponse, methods: string[]) {
  if (req.method !== undefined && methods.includes(req.method)) return false
  res.writeHead(405, { allow: methods.join(', ') })
  res.end()
  return true
}

/** Apply `refusalOf` before private-data routes and send its 401/403 JSON response. */
export function fenceRefused(ctx: DshContext, req: DshRequest, res: DshResponse, peer?: DshPeerScope) {
  const refused = refusalOf(ctx, req, peer)
  if (refused === undefined) return false
  sendJson(res, refused, { ok: false, error: refused === 401 ? 'unauthorized' : 'forbidden' })
  return true
}

type BodyEnd = 'end' | 'overflow' | 'error'

/**
 * Hand a body to `consume` chunk by chunk, up to `limit` bytes, while distinguishing
 * byte overflow from a failed transport. A throw from `consume` stops the handing
 * over; the rest of the body is still received and dropped, so the client that is
 * sending it can read the answer, and the promise then rejects with that throw.
 */
function pumpBody(req: DshRequest, limit: number, consume: (bytes: Buffer) => void): Promise<BodyEnd> {
  return new Promise<BodyEnd>((settle, reject) => {
    let size = 0
    let done = false
    let failure: { error: unknown } | null = null
    const finish = (end: BodyEnd) => {
      if (done) return
      done = true
      if (failure !== null && end === 'end') reject(failure.error)
      else settle(end)
    }
    req.on('data', (chunk: Buffer | string) => {
      if (done) return
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
      size += bytes.byteLength
      if (size > limit) {
        finish('overflow')
        return
      }
      if (failure !== null) return
      try {
        consume(bytes)
      } catch (error) {
        failure = { error }
      }
    })
    req.on('end', () => finish('end'))
    req.on('error', () => finish('error'))
    // A socket destroyed without an error ends the body with `close` alone.
    req.on('close', () => finish('error'))
  })
}

/**
 * Stream a bounded body into `consume` without collecting it. A body that declares
 * more than `limit` is refused before its first byte is handed over.
 */
export function streamRequestBody(req: DshRequest, limit: number, consume: (bytes: Buffer) => void): Promise<BodyEnd> {
  if (Number(req.headers['content-length']) > limit) {
    req.resume()
    return Promise.resolve('overflow')
  }
  return pumpBody(req, limit, consume)
}

type BodyRead = { ok: true, body: Buffer } | { ok: false, reason: 'overflow' | 'error' }

/** Read a bounded body whole. */
async function readBoundedBody(req: DshRequest, limit: number): Promise<BodyRead> {
  const chunks: Buffer[] = []
  const end = await pumpBody(req, limit, bytes => { chunks.push(bytes) })
  return end === 'end' ? { ok: true, body: Buffer.concat(chunks) } : { ok: false, reason: end }
}

/**
 * Answer 413 to an oversized body. Its remainder stays unread, so the socket ends
 * once the response has finished flushing, never before it.
 */
export function refuseOversized(req: DshRequest, res: DshResponse, error: string) {
  res.once('finish', () => req.destroy())
  sendJson(res, 413, { ok: false, error })
}

/**
 * Return null for oversized/unreadable bodies. Drain oversized input without cutting
 * the socket so the caller can send 400/413 before ending it.
 */
export async function readRequestBody(req: DshRequest, limit: number): Promise<Buffer | null> {
  const read = await readBoundedBody(req, limit)
  return read.ok ? read.body : null
}

/** Read and parse a bounded JSON request body, answering 413 or 400 on refusal. */
export async function readJsonBody(
  req: DshRequest,
  res: DshResponse,
  limit: number,
): Promise<{ ok: true, value: unknown } | { ok: false }> {
  const read = await readBoundedBody(req, limit)
  if (!read.ok) {
    if (read.reason === 'overflow') {
      refuseOversized(req, res, 'request body too large')
    } else if (!res.headersSent) {
      sendJson(res, 400, { ok: false, error: 'request body unreadable' })
    }
    return { ok: false }
  }
  try {
    return { ok: true, value: JSON.parse(read.body.toString('utf8')) }
  } catch {
    sendJson(res, 400, { ok: false, error: 'request body is not JSON' })
    return { ok: false }
  }
}
