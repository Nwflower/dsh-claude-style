/**
 * The stand-in host's own server: the built bundle, the routed assets under the
 * build's manifest, the custom-brand fixtures, and one HTML page per name. The
 * smoke and the behaviour layer (D92) load their pages from it, so both read
 * the same stand-in and the same build output.
 */
import fs from 'fs'
import http from 'http'
import path from 'path'
import { ROOT, CLIENT, PNG_1PX } from './shared.mjs'

/**
 * The build's asset manifest: which names the page may ask for, their type and
 * their storage. The page's own server answers from it exactly as the host
 * half does.
 */
function readAssets() {
  const manifest = path.join(ROOT, 'lib', 'assets', 'manifest.json')
  if (!fs.existsSync(manifest)) throw new Error('smoke: lib/assets/manifest.json is missing; run npm run build')
  return JSON.parse(fs.readFileSync(manifest, 'utf8')).assets
}

/**
 * Serve the stand-in pages on a free local port.
 * @param html - the page for a name and its `probe` query (the behaviour lane
 *     asks for `prelude`), or undefined where there is none.
 * @returns the base URL and how to close the server.
 */
async function serveStandIn(html) {
  const assets = readAssets()
  const fontRoot = path.join(ROOT, 'lib', 'fonts')
  const fonts = new Set(fs.readdirSync(fontRoot).filter(name => name.endsWith('.woff2')))
  // One stand-in run reads an immutable build output, so cache served files in memory.
  const fileCache = new Map()
  const readCached = (filePath) => {
    const cached = fileCache.get(filePath)
    if (cached !== undefined) return cached
    if (!fs.existsSync(filePath)) {
      fileCache.set(filePath, null)
      return null
    }
    const bytes = fs.readFileSync(filePath)
    fileCache.set(filePath, bytes)
    return bytes
  }
  const brandMarkBytes = Buffer.from(PNG_1PX, 'base64')
  const brandWordmarkBody = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100"/></svg>'
  /** The page whose HTML was served last; pages run at once, so a request is answered for the page named in its referer. */
  let current = null
  /**
   * Which page a request belongs to. Every request a page makes — the bundle,
   * the routed assets, the custom-brand fixtures — carries that page's own URL as
   * its referer, which is what keeps the pages apart while several of them are
   * being driven. A request with none is answered for the last page served.
   */
  const fromPage = (req) => {
    const referer = req.headers.referer
    if (referer === undefined) return current
    try {
      return new URL(referer).pathname.slice(1)
    } catch {
      return current
    }
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const name = url.pathname.slice(1)
    if (name === 'client.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      res.end(readCached(CLIENT))
    } else if (/^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(name)) {
      // A deferred feature's chunk, beside client.js where the host serves it (D76).
      // The chunk-fault case is answered none of them, the way a host answers a
      // chunk asked for at a revision it no longer serves.
      const bytes = fromPage(req) === 'chunk-fault' ? null : readCached(path.join(ROOT, 'lib', name))
      if (bytes === null) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      res.end(bytes)
    } else if (name === 'dsh-claude-style/model-descriptions.json' && fromPage(req) === 'effort') {
      // The effort page reads the real built copy and brand rules: its rows
      // draw the vendor lockups those rules name.
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(readCached(path.join(ROOT, 'lib', 'model-descriptions.json')))
    } else if (name === 'dsh-claude-style/brand/mark' || name === 'dsh-claude-style/brand/wordmark') {
      // The custom-brand case's images, loaded outside `fetch`: a one-pixel
      // mark, and a wordmark whose only size is a 4:1 viewBox, so the measured
      // proportions are observable.
      if (fromPage(req) !== 'custom-brand') {
        res.writeHead(404, { 'cache-control': 'no-store' })
        res.end()
        return
      }
      if (name.endsWith('/mark')) {
        res.writeHead(200, { 'content-type': 'image/png' })
        res.end(brandMarkBytes)
        return
      }
      res.writeHead(200, { 'content-type': 'image/svg+xml' })
      res.end(brandWordmarkBody)
    } else if (name.startsWith('dsh-claude-style/fonts/')) {
      // Font loads bypass window.fetch, so serve the real bundled bytes here.
      // The built directory is the whitelist; absent optional faces stay 404.
      const file = name.slice('dsh-claude-style/fonts/'.length)
      if (!fonts.has(file)) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'font/woff2' })
      res.end(readCached(path.join(fontRoot, file)))
    } else if (name.startsWith('dsh-claude-style/assets/')) {
      // The routed assets, from the build output the host half serves them
      // from. The manifest is the same gate here: a name the build did not
      // produce answers 404.
      const file = name.slice('dsh-claude-style/assets/'.length)
      const asset = assets[file]
      if (asset === undefined) {
        res.writeHead(404)
        res.end()
        return
      }
      const stored = path.join(ROOT, 'lib', 'assets', asset.encoding === 'br' ? `${file}.br` : file)
      const bytes = readCached(stored)
      if (bytes === null) {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': asset.type,
        'cache-control': 'public, max-age=31536000, immutable',
        // The page is a browser: it takes the stored payload as it lies.
        ...(asset.encoding === 'br' ? { 'content-encoding': 'br' } : {}),
      })
      res.end(bytes)
    } else {
      // A behaviour spec drives the same page name with the prelude alone, which
      // the page request names so one server can answer both halves of a run.
      const body = html(name, url.searchParams.get('probe'))
      if (body === undefined) {
        res.writeHead(404)
        res.end()
        return
      }
      current = name
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(body)
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

export { serveStandIn }
