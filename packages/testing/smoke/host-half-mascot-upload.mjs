/** Mascot uploads over a real socket: bytes reach the staging directory as they arrive, and refused or broken uploads leave none (D75). */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { check } from './shared.mjs'

const ROUTE = '/dsh-claude-style/mascot-packs'
const BOUNDARY = 'smokeUploadBoundary'
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
const LIMIT = 448 * 1024 * 1024

const part = (name, bytes) => Buffer.concat([
  Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="data"\r\nContent-Type: application/octet-stream\r\n\r\n`),
  Buffer.from(bytes), Buffer.from('\r\n'),
])
const CLOSING = Buffer.from(`--${BOUNDARY}--\r\n`)

/** Wait for an observable condition; false once five seconds pass without it. */
async function until(condition) {
  for (const end = Date.now() + 5000; Date.now() < end; await pause(10)) if (condition()) return true
  return false
}

export async function hostMascotUpload({ host, browser, home }) {
  const root = path.join(home, 'dsh-claude-style', 'mascots')
  const stages = () => fs.existsSync(root) ? fs.readdirSync(root).filter(name => name.startsWith('.incoming-')) : []
  const server = http.createServer((req, res) => { void host.routes[ROUTE].handler(req, res) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const open = (extra = {}) => {
    const req = http.request({
      port, host: '127.0.0.1', path: ROUTE, method: 'POST', agent: new http.Agent({ keepAlive: true }),
      headers: { ...browser, 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, ...extra },
    })
    const closed = new Promise(resolve => req.once('socket', socket => socket.once('close', () => resolve(true))))
    const answer = new Promise((resolve, reject) => {
      req.once('error', reject)
      req.once('response', res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.once('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
      })
    })
    return { req, answer, closed }
  }
  try {
    const streamed = open()
    // Two thirds of a sheet, so the entry is still open when its bytes are looked for.
    const sheet = Buffer.concat([WEBP, Buffer.alloc(3 * 1024 * 1024, 7)])
    const whole = part('spritesheet/rest.webp', sheet)
    streamed.req.write(whole.subarray(0, 2 * 1024 * 1024))
    const written = await until(() => stages().some(name => {
      const stat = fs.statSync(path.join(root, name, 'spritesheet', 'rest.webp'), { throwIfNoEntry: false })
      return stat !== undefined && stat.size > 1024 * 1024
    }))
    check('upload bytes reach the staging directory while the body is still arriving', written, stages().join(','))
    streamed.req.write(whole.subarray(2 * 1024 * 1024))
    const animation = { id: 'rest', name: 'Rest', mode: 'loop', sources: { webp: 'spritesheet/rest.webp' }, spritesheet: { frameWidth: 1, frameHeight: 1, columns: 2, frameCount: 2, fps: 12 } }
    for (const [name, bytes] of [
      ['manifest.json', JSON.stringify({ schemaVersion: 1, id: 'streamed-pack', name: 'Streamed', idleAnimationId: 'rest' })],
      ['actions.json', JSON.stringify({ schemaVersion: 1, animations: [animation] })],
      ['avatar.webp', WEBP],
    ]) streamed.req.write(part(name, bytes))
    streamed.req.end(CLOSING)
    const done = await streamed.answer
    const installed = path.join(root, 'streamed-pack')
    check('a streamed pack installs byte for byte',
      done.status === 200 && JSON.parse(done.body).added === 'streamed-pack'
        && fs.readFileSync(path.join(installed, 'spritesheet', 'rest.webp')).equals(sheet) && stages().length === 0, done.body.slice(0, 200))
    streamed.req.destroy()

    const late = open()
    late.req.write(part('run.js', 'throw new Error()'))
    late.req.write(part('spritesheet/rest.webp', sheet))
    late.req.end(CLOSING)
    const refused = await late.answer
    check('a refusal in the first entry is still answered after the whole body is sent',
      refused.status === 400 && JSON.parse(refused.body).error === 'Unexpected pack path' && stages().length === 0, refused.body)
    late.req.destroy()

    const oversized = open({ 'content-length': String(LIMIT + 2 * 1024 * 1024) })
    oversized.req.write(part('manifest.json', '{}'))
    const tooLarge = await oversized.answer
    const cut = await Promise.race([oversized.closed, pause(5000).then(() => false)])
    check('an upload past 448 MiB answers 413 and ends its connection',
      tooLarge.status === 413 && JSON.parse(tooLarge.body).error === 'Pack exceeds 448 MiB' && cut && stages().length === 0,
      JSON.stringify({ ...tooLarge, cut, stages: stages() }))

    const single = open()
    single.req.write(whole.subarray(0, 1024))
    const block = Buffer.alloc(1024 * 1024)
    for (let index = 0; index < 12; index++) single.req.write(block)
    const limited = await single.answer
    check('a chunked entry over 12 MiB is refused before the closing boundary',
      limited.status === 413 && stages().length === 0, limited.body)

    const broken = open()
    broken.answer.catch(() => {})
    broken.req.write(whole.subarray(0, 2 * 1024 * 1024))
    const began = await until(() => stages().length === 1)
    broken.req.destroy()
    const cleared = await until(() => stages().length === 0)
    check('an upload the client abandons leaves no staging directory', began && cleared, JSON.stringify({ began, cleared }))
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}
