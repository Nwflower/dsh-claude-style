import { Unzip, UnzipInflate } from 'fflate'
import { getCatalogue } from './pack-store'
const LIMIT = 448 * 1024 * 1024
const ENTRY = 12 * 1024 * 1024
function checkName(path: string) {
  if (/[\0-\x1f\\:]/.test(path) || path.split('/').some(part => part === '.' || part === '..' || !part)) throw new Error('Unsafe path')
}
function addEntry(entries: Map<string, Blob>, path: string, file: Blob, canonical: Set<string>) {
  const key = path.normalize('NFC').toLowerCase()
  if (canonical.has(key)) throw new Error('Duplicate filename')
  canonical.add(key)
  entries.set(path, file)
}
export async function unzip(file: File) {
  const entries = new Map<string, Blob>()
  const canonical = new Set<string>()
  let total = 0
  let outstanding = 0
  let count = 0
  const reader = new Unzip(item => {
    const path = item.name
    if (path.endsWith('/')) return
    checkName(path)
    if (++count > 1100 || (item.originalSize ?? 0) > ENTRY) throw new Error('Archive limit')
    const chunks: BlobPart[] = []
    let size = 0
    outstanding++
    item.ondata = (error, data, done) => {
      if (error) throw error
      size += data.length
      total += data.length
      if (size > ENTRY || total > LIMIT) throw new Error('Archive limit')
      chunks.push(new Uint8Array(data))
      if (done) {
        addEntry(entries, path, new Blob(chunks), canonical)
        outstanding--
      }
    }
    item.start()
  })
  reader.register(UnzipInflate)
  const stream = file.stream().getReader()
  try {
    for (;;) {
      const { done, value } = await stream.read()
      if (done) break
      for (let at = 0; at < value.length; at += 4096) reader.push(value.subarray(at, at + 4096))
    }
    reader.push(new Uint8Array(), true)
  } finally {
    await stream.cancel()
  }
  if (outstanding || !entries.size) throw new Error('Incomplete ZIP')
  return entries
}
/** A single pack root per import. Only declared static data reaches the host. */
export async function importFiles(files: File[]) {
  if (files.length > 1100 || files.reduce((sum, file) => sum + file.size, 0) > LIMIT) throw new Error('448 MiB')
  let entries: Map<string, Blob>
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) entries = await unzip(files[0])
  else {
    entries = new Map<string, Blob>()
    const canonical = new Set<string>()
    for (const file of files) {
      const path = file.webkitRelativePath || file.name
      checkName(path)
      addEntry(entries, path, file, canonical)
    }
  }
  const manifests = [...entries.keys()].filter(name => /(^|\/)manifest\.json$/.test(name))
  if (manifests.length !== 1) throw new Error('manifest.json')
  const prefix = manifests[0].slice(0, -'manifest.json'.length)
  const form = new FormData()
  const uploaded = new Set<string>()
  for (const [name, file] of entries) {
    if (!name.startsWith(prefix) || /(^|\/)(\.DS_Store|__MACOSX)(\/|$)/.test(name)) continue
    const path = name.slice(prefix.length)
    if (/^spritesheet\/[^/]+\.json$/.test(path) || /^README\.md$/i.test(path)) continue
    if (file.size > ENTRY) throw new Error('12 MiB')
    if (!/^(?:(?:manifest|actions|mappings)\.json|LICENSE(?:\.txt)?|avatar\.webp|spritesheet\/[^/]+\.webp|audio\/[^/]+\.(?:aac|m4a|wav|mp3|ogg))$/i.test(path))
      throw new Error('Unexpected entry: ' + path)
    const canonical = path.normalize('NFC').toLowerCase()
    if (uploaded.has(canonical)) throw new Error('Duplicate filename')
    uploaded.add(canonical)
    form.append(path, file, 'data')
  }
  if (!form.has('actions.json')) throw new Error('actions.json')
  return getCatalogue(form)
}