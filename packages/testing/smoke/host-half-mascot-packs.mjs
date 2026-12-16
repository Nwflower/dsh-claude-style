/** Local mascot-pack import, persistence and media routes through the real built host half. */
import fs from 'node:fs'
import path from 'node:path'
import { check } from './shared.mjs'
import { request as drive } from './host-harness.mjs'
const ROUTE = '/dsh-claude-style/mascot-packs'
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
function document(value) { return JSON.stringify(value) }
function entries(id = 'smoke-pack') {
  return {
    'manifest.json': document({ schemaVersion: 1, id, name: 'Smoke Pack', models: ['smoke-model'], idleAnimationId: 'rest' }),
    'actions.json': document({ schemaVersion: 1, animations: [
      { id: 'rest', name: 'Rest', mode: 'loop', sources: { webp: 'spritesheet/rest.webp' }, spritesheet: { frameWidth: 1, frameHeight: 1, columns: 2, frameCount: 2, fps: 12 } },
      { id: 'think', name: '思考', mode: 'pingpong', sources: { webp: 'spritesheet/rest.webp' }, spritesheet: { frameWidth: 1, frameHeight: 1, columns: 2, frameCount: 2, fps: 12 } },
    ] }),
    'mappings.json': document({ idle: ['rest'], thinking: ['think'], error: [], clips: { think: [0, 2] } }),
    'avatar.webp': WEBP,
    'spritesheet/rest.webp': WEBP,
    'LICENSE': 'Smoke fixture license',
  }
}
async function upload(host, browser, values, suffix = '') {
  const form = new FormData()
  for (const [name, value] of Object.entries(values)) form.append(name, new Blob([value]), 'data')
  const response = new Response(form)
  const body = Buffer.from(await response.arrayBuffer())
  return drive(host, ROUTE + suffix, 'POST', body, { ...browser, 'content-type': response.headers.get('content-type') })
}
export async function hostMascotPacks({ host, request, browser, crossSite, home }) {
  const refused = await request(host, ROUTE, 'GET', '', crossSite)
  check('cross-site page: mascot catalogue refused', refused.status === 401 || refused.status === 403, `HTTP ${refused.status}`)
  const imported = await upload(host, browser, entries())
  const catalogue = JSON.parse(imported.body)
  check('a data-only pack imports and reports its revision', imported.status === 200 && catalogue.added === 'smoke-pack' && catalogue.packs.length === 1 && catalogue.packs[0].count === 2, imported.body)
  const summary = catalogue.packs[0]
  const url = `${ROUTE}?id=${summary.id}&rev=${summary.rev}`
  const detail = JSON.parse((await request(host, url, 'GET', '', browser)).body)
  check('the pack route returns scene defaults and clips without filesystem paths', detail.pack.defaults.thinking[0] === 'think' && detail.pack.defaultClips.think[1] === 2 && detail.pack.actions.every(action => action.sources === undefined), JSON.stringify(detail))
  const image = await request(host, url + '&file=0', 'GET', '', browser)
  check('an opaque media index serves the validated WebP bytes', image.status === 200 && image.raw?.equals(WEBP) === true, `HTTP ${image.status}`)
  const missingRevision = await request(host, ROUTE + '?id=smoke-pack&rev=old&file=0', 'GET', '', browser)
  check('stale media revisions answer 404', missingRevision.status === 404, `HTTP ${missingRevision.status}`)
  const duplicate = await upload(host, browser, entries())
  const afterDuplicate = JSON.parse((await request(host, ROUTE, 'GET', '', browser)).body)
  check('an existing id is never overwritten', duplicate.status === 400 && afterDuplicate.packs.length === 1 && afterDuplicate.packs[0].rev === summary.rev, duplicate.body)
  const saved = await request(host, ROUTE, 'PUT', JSON.stringify({ id: 'smoke-pack', size: 125, sound: true, routes: { smoke: 'smoke-pack' }, clips: { 'smoke-pack': { think: [0, 1] } } }), { ...browser, 'content-type': 'application/json' })
  const merged = await request(host, ROUTE, 'PUT', JSON.stringify({ id: 'smoke-pack' }), { ...browser, 'content-type': 'application/json' })
  const options = JSON.parse(merged.body).options
  check('selection writes persist and partial writes preserve scene data', saved.status === 200 && options.size === 125 && options.sound === true && options.routes.smoke === 'smoke-pack' && options.clips['smoke-pack'].think[1] === 1, merged.body)
  const edit = (change) => request(host, ROUTE, 'PATCH', JSON.stringify({
    id: summary.id, rev: summary.rev, state: 'thinking', ...change,
  }), { ...browser, 'content-type': 'application/json' })
  const off = await edit({ op: 'select', action: 'think', checked: false })
  check('clearing the last action stores an explicit empty selection',
    off.status === 200 && JSON.parse(off.body).options.pools[summary.id].thinking.actions.length === 0, off.body)
  const staleEdit = await edit({ op: 'reset', rev: 'outdated' })
  const invalidClip = await edit({ op: 'trim', action: 'think', clip: [1, 40] })
  const cut = await edit({ op: 'trim', action: 'think', clip: [1, 2], state: 'idle' })
  const changed = JSON.parse(cut.body).options
  check('invalid edits are rejected and a clip edit in another scene retains the selection',
    staleEdit.status === 400 && invalidClip.status === 400 && cut.status === 200 &&
    changed.pools[summary.id].thinking.actions.length === 0 && changed.clips[summary.id].think[0] === 1, cut.body)
  const reset = await edit({ op: 'reset' })
  const restored = JSON.parse(reset.body).options
  check('resetting a scene keeps the shared cut and unrelated settings',
    reset.status === 200 && !restored.pools[summary.id]?.thinking && restored.clips[summary.id].think[0] === 1 &&
    restored.size === 125 && restored.sound === true, reset.body)
  const traversal = await upload(host, browser, { ...entries(), '../escape': 'outside' })
  const executable = await upload(host, browser, { ...entries('other-pack'), 'run.js': 'throw new Error()' })
  const normalized = await upload(host, browser, { ...entries('other-pack'), 'spritesheet/IDLE.webp': WEBP, 'spritesheet/idle.webp': WEBP })
  check('path traversal, executable entries and normalized duplicates are refused', traversal.status === 400 && executable.status === 400 && normalized.status === 400, `${traversal.status}/${executable.status}/${normalized.status}`)
  const root = path.join(home, 'dsh-claude-style', 'mascots')
  check('failed imports leave no staging directory or outside file', fs.readdirSync(root).filter(name => name.startsWith('.incoming-')).length === 0 && !fs.existsSync(path.join(home, 'dsh-claude-style', 'escape')), fs.readdirSync(root).join(','))
  const damaged = entries('damaged-pack')
  damaged['manifest.json'] = document({ schemaVersion: 1, id: 'different-id', idleAnimationId: 'rest' })
  const mismatchRoot = path.join(root, 'damaged-pack')
  fs.mkdirSync(path.join(mismatchRoot, 'spritesheet'), { recursive: true })
  for (const [name, value] of Object.entries(damaged)) fs.writeFileSync(path.join(mismatchRoot, name), value)
  const rescanned = JSON.parse((await request(host, ROUTE + '?refresh=1', 'GET', '', browser)).body)
  check('folder and manifest ids must agree on disk', rescanned.problems.includes('damaged-pack') && rescanned.packs.every(pack => pack.id !== 'damaged-pack' && pack.id !== 'different-id'), JSON.stringify(rescanned))
  for (const name of Object.keys(damaged)) fs.rmSync(path.join(mismatchRoot, name), { force: true })
  fs.rmdirSync(path.join(mismatchRoot, 'spritesheet'))
  fs.rmdirSync(mismatchRoot)
  const gemini = entries('gemini')
  const version = (value) => document({ schemaVersion: 1, id: 'gemini', name: 'Gemini', idleAnimationId: 'rest',
    source: 'https://github.com/hunmer/aboutme-pets', version: value })
  gemini['manifest.json'] = version('0000000001')
  const first = await upload(host, browser, gemini)
  const before = JSON.parse(first.body).packs.find(item => item.id === 'gemini')
  const stale = await upload(host, browser, gemini, '?replace=stale')
  const invalid = await upload(host, browser, { ...gemini, 'avatar.webp': 'invalid' }, '?replace=' + before.rev)
  const unchanged = await request(host, ROUTE + '?id=gemini&rev=' + before.rev, 'GET', '', browser)
  check('a stale or incomplete update leaves the installed pack intact',
    stale.status === 400 && invalid.status === 400 && unchanged.status === 200, invalid.body)
  gemini['manifest.json'] = version('0000000002')
  const upgrade = await upload(host, browser, gemini, '?replace=' + before.rev)
  const after = JSON.parse(upgrade.body).packs.find(item => item.id === 'gemini')
  check('a checked update publishes the new Gemini revision',
    after.rev !== before.rev && after.sourceVersion === '0000000002', upgrade.body)
  const staleRemove = await request(host, ROUTE + '?rev=' + before.rev, 'DELETE', '', browser)
  const remove = await request(host, ROUTE + '?rev=' + after.rev, 'DELETE', '', browser)
  const kept = JSON.parse(remove.body)
  const archived = fs.readdirSync(root).filter(name => name.startsWith('.backup-'))
  check('uninstall archives just the current revision and keeps choices and manual packs',
    staleRemove.status === 409 && remove.status === 200 && kept.packs.length === 1 && kept.packs[0].id === 'smoke-pack' &&
    kept.options.size === 125 && archived.length === 2, remove.body)
}
