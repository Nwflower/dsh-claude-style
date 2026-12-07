/**
 * Static file and manifest-cached asset serving (packages/engine/node/static-files.ts):
 * watch-invalidated manifest reloads, raw/decompressed cache invalidation on rebuild,
 * brotli and plain GET/HEAD responses, missing/corrupt manifest degradation (D12),
 * and live-edited direct sendFile reads (D75).
 */
import fs from 'node:fs'
import path from 'node:path'
import { brotliCompressSync } from 'node:zlib'
import esbuild from 'esbuild'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { ROOT, check } from './shared.mjs'

async function loadStaticFiles() {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'packages', 'engine', 'node', 'static-files.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
}

function captureResponse() {
  return {
    status: 0,
    headers: {},
    raw: null,
    writeHead(status, headers = {}) {
      this.status = status
      this.headers = headers
    },
    end(chunk) {
      this.raw = chunk === undefined ? null : chunk
    },
  }
}

export async function hostStaticFiles() {
  console.log('\nhost half — static files & manifest cache')
  const { createStaticFiles } = await loadStaticFiles()
  const root = runsPath(ROOT, 'smoke', 'static-files')
  const assetsDir = path.join(root, 'assets')
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(assetsDir, { recursive: true })

  const warnings = []
  const ctx = {
    get: () => undefined,
    logger: { warn: (message) => warnings.push(message) },
  }
  const { sendFile, sendAsset, dispose } = createStaticFiles(ctx, 'dsh-claude-style', assetsDir)
  const manifestPath = path.join(assetsDir, 'manifest.json')
  // In-process synchronous writes precede the libuv fs.watch callback; yield once so the OS notification lands.
  const waitForWatch = () => new Promise((resolve) => setTimeout(resolve, 50))

  const ask = (name, { method = 'GET', headers = {} } = {}) => {
    const res = captureResponse()
    const handled = sendAsset({ method, headers }, res, name)
    return { handled, ...res }
  }

  const missingManifest = ask('plain-v1.png')
  check('a missing manifest answers unhandled with no warning',
    missingManifest.handled === false && warnings.length === 0,
    JSON.stringify({ handled: missingManifest.handled, warnings }))

  fs.writeFileSync(manifestPath, '{broken')
  await waitForWatch()
  const brokenManifest = ask('plain-v1.png')
  check('an unreadable manifest degrades to unhandled and warns once without throwing',
    brokenManifest.handled === false && warnings.length === 1,
    JSON.stringify({ handled: brokenManifest.handled, warnings }))

  const plainV1 = Buffer.from('png-bytes-v1')
  const svgV1 = Buffer.from('<svg>v1-payload</svg>')
  const svgV1Br = brotliCompressSync(svgV1)
  const sharedV1 = Buffer.from('<svg>shared-v1</svg>')
  const sharedV1Br = brotliCompressSync(sharedV1)
  fs.writeFileSync(path.join(assetsDir, 'plain-v1.png'), plainV1)
  fs.writeFileSync(path.join(assetsDir, 'vec-v1.svg.br'), svgV1Br)
  fs.writeFileSync(path.join(assetsDir, 'shared.svg.br'), sharedV1Br)
  const writeManifest = async (assets, mtimeSec) => {
    fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, assets }, null, 2))
    if (mtimeSec !== undefined) fs.utimesSync(manifestPath, mtimeSec, mtimeSec)
    await waitForWatch()
  }
  await writeManifest({
    'plain-v1.png': { type: 'image/png', encoding: null, bytes: plainV1.byteLength },
    'vec-v1.svg': { type: 'image/svg+xml', encoding: 'br', bytes: svgV1.byteLength },
    'shared.svg': { type: 'image/svg+xml', encoding: 'br', bytes: sharedV1.byteLength },
    'dangling.png': { type: 'image/png', encoding: null, bytes: 10 },
    'dangling.svg': { type: 'image/svg+xml', encoding: 'br', bytes: 10 },
  }, 1700000001)

  const plain1 = ask('plain-v1.png')
  const plain2 = ask('plain-v1.png')
  check('plain assets serve immutable bytes on cold and repeated requests',
    plain1.handled && plain1.status === 200 && plain1.headers['content-type'] === 'image/png'
      && /immutable/.test(plain1.headers['cache-control']) && plain1.headers['content-encoding'] === undefined
      && plain1.headers['content-length'] === String(plainV1.byteLength)
      && Buffer.compare(plain1.raw, plainV1) === 0 && Buffer.compare(plain2.raw, plainV1) === 0,
    JSON.stringify({ status: plain1.status, headers: plain1.headers }))

  const plainHead = ask('plain-v1.png', { method: 'HEAD' })
  check('HEAD on a plain asset sends content-length without a body',
    plainHead.handled && plainHead.status === 200 && plainHead.headers['content-length'] === String(plainV1.byteLength)
      && plainHead.raw === null,
    JSON.stringify({ status: plainHead.status, headers: plainHead.headers, hasBody: plainHead.raw !== null }))

  const brGet = ask('vec-v1.svg', { headers: { 'accept-encoding': 'gzip, br' } })
  const brHead = ask('vec-v1.svg', { method: 'HEAD', headers: { 'accept-encoding': 'gzip, br' } })
  check('brotli assets serve compressed bytes on GET and headers only on HEAD when br is accepted',
    brGet.handled && brGet.status === 200 && brGet.headers['content-encoding'] === 'br'
      && brGet.headers['content-length'] === String(svgV1Br.byteLength) && Buffer.compare(brGet.raw, svgV1Br) === 0
      && brHead.handled && brHead.status === 200 && brHead.headers['content-encoding'] === 'br'
      && brHead.headers['content-length'] === String(svgV1Br.byteLength) && brHead.raw === null,
    JSON.stringify({ get: brGet.headers, head: brHead.headers }))

  const unpressedGet = ask('vec-v1.svg')
  const unpressedHead = ask('vec-v1.svg', { method: 'HEAD' })
  check('brotli assets decompress for non-br clients on GET and HEAD',
    unpressedGet.handled && unpressedGet.status === 200 && unpressedGet.headers['content-encoding'] === undefined
      && unpressedGet.headers['content-length'] === String(svgV1.byteLength) && Buffer.compare(unpressedGet.raw, svgV1) === 0
      && unpressedHead.handled && unpressedHead.status === 200 && unpressedHead.headers['content-encoding'] === undefined
      && unpressedHead.headers['content-length'] === String(svgV1.byteLength) && unpressedHead.raw === null,
    JSON.stringify({ get: unpressedGet.headers, head: unpressedHead.headers }))

  const danglingPlain = ask('dangling.png')
  const danglingBr = ask('dangling.svg', { headers: { 'accept-encoding': 'br' } })
  const danglingUnpressed = ask('dangling.svg')
  check('manifest entries missing from disk answer 404 across plain, br, and decompressed paths',
    danglingPlain.handled && danglingPlain.status === 404
      && danglingBr.handled && danglingBr.status === 404
      && danglingUnpressed.handled && danglingUnpressed.status === 404,
    JSON.stringify([danglingPlain.status, danglingBr.status, danglingUnpressed.status]))

  check('unknown names and Object.prototype keys return unhandled',
    ask('absent.svg').handled === false && ask('toString').handled === false)

  const sharedBeforeBr = ask('shared.svg', { headers: { 'accept-encoding': 'br' } })
  const sharedBeforePlain = ask('shared.svg')
  check('shared asset warms compressed and decompressed caches before rebuild',
    Buffer.compare(sharedBeforeBr.raw, sharedV1Br) === 0 && Buffer.compare(sharedBeforePlain.raw, sharedV1) === 0)

  const plainV2 = Buffer.from('png-bytes-v2-rebuilt')
  const sharedV2 = Buffer.from('<svg>shared-v2-rebuilt</svg>')
  const sharedV2Br = brotliCompressSync(sharedV2)
  fs.rmSync(path.join(assetsDir, 'plain-v1.png'))
  fs.writeFileSync(path.join(assetsDir, 'plain-v2.png'), plainV2)
  fs.writeFileSync(path.join(assetsDir, 'shared.svg.br'), sharedV2Br)
  await writeManifest({
    'plain-v2.png': { type: 'image/png', encoding: null, bytes: plainV2.byteLength },
    'shared.svg': { type: 'image/svg+xml', encoding: 'br', bytes: sharedV2.byteLength },
  }, 1700000010)

  const retired = ask('plain-v1.png')
  const rebuiltPlain = ask('plain-v2.png')
  const rebuiltBr = ask('shared.svg', { headers: { 'accept-encoding': 'br' } })
  const rebuiltUnpressed = ask('shared.svg')
  check('a manifest rebuild retires old names, serves new ones, and evicts raw and decompressed caches without restart',
    retired.handled === false
      && rebuiltPlain.handled && rebuiltPlain.status === 200 && Buffer.compare(rebuiltPlain.raw, plainV2) === 0
      && rebuiltBr.handled && rebuiltBr.status === 200 && Buffer.compare(rebuiltBr.raw, sharedV2Br) === 0
      && rebuiltUnpressed.handled && rebuiltUnpressed.status === 200 && Buffer.compare(rebuiltUnpressed.raw, sharedV2) === 0,
    JSON.stringify({ retired: retired.handled, plain: rebuiltPlain.status, br: rebuiltBr.status, unpressed: rebuiltUnpressed.status }))

  const warningsBeforeRemove = warnings.length
  fs.rmSync(manifestPath)
  await waitForWatch()
  const afterRemove = ask('plain-v2.png')
  check('removing manifest.json clears cached state silently on ENOENT',
    afterRemove.handled === false && warnings.length === warningsBeforeRemove,
    JSON.stringify({ handled: afterRemove.handled, addedWarnings: warnings.length - warningsBeforeRemove }))

  await writeManifest({ 'plain-v2.png': { type: 'image/png', encoding: null, bytes: plainV2.byteLength } }, 1700000020)
  const restored = ask('plain-v2.png')
  const warningsBeforeCorrupt = warnings.length
  fs.writeFileSync(manifestPath, '{truncated')
  fs.utimesSync(manifestPath, 1700000030, 1700000030)
  await waitForWatch()
  const corrupted = ask('plain-v2.png')
  await writeManifest({ 'plain-v2.png': { type: 'image/png', encoding: null, bytes: plainV2.byteLength } }, 1700000040)
  const recovered = ask('plain-v2.png')
  check('corrupting a cached manifest warns and invalidates it, then recovers on a valid write',
    restored.handled && restored.status === 200
      && corrupted.handled === false && warnings.length === warningsBeforeCorrupt + 1
      && recovered.handled && recovered.status === 200 && Buffer.compare(recovered.raw, plainV2) === 0,
    JSON.stringify({ restored: restored.status, corrupted: corrupted.handled, recovered: recovered.status }))

  const plainV3 = Buffer.from('png-bytes-v3-inplace')
  const sharedV3 = Buffer.from('<svg>shared-v3-inplace</svg>')
  const sharedV3Br = brotliCompressSync(sharedV3)
  const plainV4 = Buffer.from('png-bytes-v4-recreated')
  await writeManifest({
    'plain-v2.png': { type: 'image/png', encoding: null, bytes: plainV2.byteLength },
    'shared.svg': { type: 'image/svg+xml', encoding: 'br', bytes: sharedV2.byteLength },
  }, 1700000050)
  ask('plain-v2.png')
  ask('shared.svg', { headers: { 'accept-encoding': 'br' } })
  ask('shared.svg')
  fs.writeFileSync(path.join(assetsDir, 'plain-v2.png'), plainV3)
  fs.writeFileSync(path.join(assetsDir, 'shared.svg.br'), sharedV3Br)
  await waitForWatch()
  const editedPlain = ask('plain-v2.png')
  const editedBr = ask('shared.svg', { headers: { 'accept-encoding': 'br' } })
  const editedUnpressed = ask('shared.svg')
  fs.rmSync(path.join(assetsDir, 'plain-v2.png'))
  await waitForWatch()
  const deletedPlain = ask('plain-v2.png')
  fs.writeFileSync(path.join(assetsDir, 'plain-v2.png'), plainV4)
  await waitForWatch()
  const recreatedPlain = ask('plain-v2.png')
  check('in-place edit, delete, and recreate of plain and brotli assets invalidate caches without touching manifest.json',
    editedPlain.handled && editedPlain.status === 200 && Buffer.compare(editedPlain.raw, plainV3) === 0
      && editedBr.handled && editedBr.status === 200 && Buffer.compare(editedBr.raw, sharedV3Br) === 0
      && editedUnpressed.handled && editedUnpressed.status === 200 && Buffer.compare(editedUnpressed.raw, sharedV3) === 0
      && deletedPlain.handled && deletedPlain.status === 404
      && recreatedPlain.handled && recreatedPlain.status === 200 && Buffer.compare(recreatedPlain.raw, plainV4) === 0,
    JSON.stringify({ edited: editedPlain.status, br: editedBr.status, unpressed: editedUnpressed.status, deleted: deletedPlain.status, recreated: recreatedPlain.status }))

  const swappedV1 = Buffer.from('png-swapped-v1')
  const swappedV2 = Buffer.from('png-swapped-v2')
  const oldAssetsDir = path.join(root, 'assets-old')
  fs.renameSync(assetsDir, oldAssetsDir)
  fs.mkdirSync(assetsDir, { recursive: true })
  fs.writeFileSync(path.join(assetsDir, 'swapped.png'), swappedV1)
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: 1,
    assets: { 'swapped.png': { type: 'image/png', encoding: null, bytes: swappedV1.byteLength } },
  }, null, 2))
  await new Promise((resolve) => setTimeout(resolve, 120))
  const staleAfterSwap = ask('plain-v2.png')
  const freshAfterSwap = ask('swapped.png')
  fs.writeFileSync(path.join(assetsDir, 'swapped.png'), swappedV2)
  await waitForWatch()
  const liveAfterSwap = ask('swapped.png')
  check('atomic assets directory rename and recreate serves new manifest and re-attaches live watching',
    staleAfterSwap.handled === false
      && freshAfterSwap.handled && freshAfterSwap.status === 200 && Buffer.compare(freshAfterSwap.raw, swappedV1) === 0
      && liveAfterSwap.handled && liveAfterSwap.status === 200 && Buffer.compare(liveAfterSwap.raw, swappedV2) === 0,
    JSON.stringify({ stale: staleAfterSwap.handled, fresh: freshAfterSwap.status, live: liveAfterSwap.status }))

  let sameTickStale = 0
  for (let round = 0; round < 15; round++) {
    const tagA = `tick-a-${String(round).padStart(2, '0')}.png`
    const tagB = `tick-b-${String(round).padStart(2, '0')}.png`
    const bytesA = Buffer.from(`bytes-${tagA}`)
    const bytesB = Buffer.from(`bytes-${tagB}`)
    fs.writeFileSync(path.join(assetsDir, tagA), bytesA)
    fs.writeFileSync(path.join(assetsDir, tagB), bytesB)
    const tickDir = createStaticFiles(ctx, 'dsh-claude-style', assetsDir)
    const askTick = (name) => {
      const res = captureResponse()
      const handled = tickDir.sendAsset({ method: 'GET', headers: {} }, res, name)
      return { handled, ...res }
    }
    fs.writeFileSync(manifestPath, JSON.stringify({
      version: 1,
      assets: { [tagA]: { type: 'image/png', encoding: null, bytes: bytesA.byteLength } },
    }))
    askTick(tagA)
    fs.writeFileSync(manifestPath, JSON.stringify({
      version: 1,
      assets: { [tagB]: { type: 'image/png', encoding: null, bytes: bytesB.byteLength } },
    }))
    await waitForWatch()
    const staleA = askTick(tagA)
    const freshB = askTick(tagB)
    tickDir.dispose()
    if (staleA.handled !== false || !freshB.handled || freshB.status !== 200 || Buffer.compare(freshB.raw, bytesB) !== 0) {
      sameTickStale += 1
    }
  }
  check('back-to-back equal-size manifest overwrites within one clock tick never serve stale manifests',
    sameTickStale === 0,
    JSON.stringify({ sameTickStale }))

  const rebornV1 = Buffer.from('png-reborn-v1')
  const rebornV2 = Buffer.from('png-reborn-v2')
  const warningsBeforeDirDelete = warnings.length
  fs.rmSync(assetsDir, { recursive: true, force: true })
  await new Promise((resolve) => setTimeout(resolve, 100))
  const whileDeleted = ask('swapped.png')
  fs.mkdirSync(assetsDir, { recursive: true })
  fs.writeFileSync(path.join(assetsDir, 'reborn.png'), rebornV1)
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: 1,
    assets: { 'reborn.png': { type: 'image/png', encoding: null, bytes: rebornV1.byteLength } },
  }, null, 2))
  await new Promise((resolve) => setTimeout(resolve, 120))
  const rebornFirst = ask('reborn.png')
  fs.writeFileSync(path.join(assetsDir, 'reborn.png'), rebornV2)
  await waitForWatch()
  const rebornLive = ask('reborn.png')
  check('deleting and recreating the assets directory degrades silently and re-attaches live watching',
    whileDeleted.handled === false && warnings.length === warningsBeforeDirDelete
      && rebornFirst.handled && rebornFirst.status === 200 && Buffer.compare(rebornFirst.raw, rebornV1) === 0
      && rebornLive.handled && rebornLive.status === 200 && Buffer.compare(rebornLive.raw, rebornV2) === 0,
    JSON.stringify({ deleted: whileDeleted.handled, warningsAdded: warnings.length - warningsBeforeDirDelete, first: rebornFirst.status, live: rebornLive.status }))

  const validSvg = Buffer.from('<svg>recovered</svg>')
  const validSvgBr = brotliCompressSync(validSvg)
  fs.writeFileSync(path.join(assetsDir, 'corrupt.svg.br'), Buffer.from('not-brotli'))
  await writeManifest({
    'corrupt.svg': { type: 'image/svg+xml', encoding: 'br', bytes: validSvg.byteLength },
  })
  const warningsBeforeCorruptBr = warnings.length
  const corruptUnpressed = ask('corrupt.svg')
  fs.writeFileSync(path.join(assetsDir, 'corrupt.svg.br'), validSvgBr)
  await waitForWatch()
  const recoveredUnpressed = ask('corrupt.svg')
  check('a corrupt brotli asset warns and answers 404 without throwing, then recovers after rewrite',
    corruptUnpressed.handled && corruptUnpressed.status === 404 && warnings.length === warningsBeforeCorruptBr + 1
      && recoveredUnpressed.handled && recoveredUnpressed.status === 200 && Buffer.compare(recoveredUnpressed.raw, validSvg) === 0,
    JSON.stringify({ corrupt: corruptUnpressed.status, warningsAdded: warnings.length - warningsBeforeCorruptBr, recovered: recoveredUnpressed.status }))

  const livePath = path.join(root, 'live-font.ttf')
  const readDirect = (method = 'GET') => {
    const res = captureResponse()
    sendFile(res, method, livePath, { 'content-type': 'font/ttf', 'cache-control': 'no-cache' })
    return res
  }
  const liveMissing = readDirect()
  fs.writeFileSync(livePath, 'font-v1')
  const liveV1 = readDirect()
  const liveHead = readDirect('HEAD')
  fs.writeFileSync(livePath, 'font-v2-edited')
  const liveV2 = readDirect()
  fs.rmSync(livePath)
  const liveDeleted = readDirect()
  check('direct sendFile reads stay live across create, in-place edit, HEAD, and delete',
    liveMissing.status === 404
      && liveV1.status === 200 && liveV1.raw.toString('utf8') === 'font-v1'
      && liveHead.status === 200 && liveHead.headers['content-length'] === '7' && liveHead.raw === null
      && liveV2.status === 200 && liveV2.raw.toString('utf8') === 'font-v2-edited'
      && liveDeleted.status === 404,
    JSON.stringify([liveMissing.status, liveV1.status, liveHead.status, liveV2.status, liveDeleted.status]))

  dispose()
  dispose()
  const afterDispose = ask('corrupt.svg')
  check('sendAsset after idempotent dispose returns unhandled without repopulating caches',
    afterDispose.handled === false && afterDispose.status === 0,
    JSON.stringify({ handled: afterDispose.handled, status: afterDispose.status }))
  fs.rmSync(root, { recursive: true, force: true })
}
