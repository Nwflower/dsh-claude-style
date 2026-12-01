/**
 * The vendored vendor lockups, keyed by brand id: one file per vendor, composed by
 * scripts/data/fetch-lobe-combines.py, each carrying its word in `data-combine-word`
 * (the word is not derivable from the brand id: `moonshot` draws "MoonshotAI").
 * Markup rather than a data URI, because the picker stamps it in with `innerHTML`
 * so the mono layer inherits the row's `color`.
 *
 * The build and the browser test generation read the same files through this
 * one validator, so a malformed lockup fails both instead of one of them.
 */
export function combineLockups(files) {
  const out = new Map()
  for (const [file, source] of files) {
    if (!file.startsWith('icons/combine/') || !file.endsWith('.svg')) continue
    const id = file.slice('icons/combine/'.length, -'.svg'.length)
    const svg = source.replace(/\r\n/g, '\n').trim()
    if (!svg.startsWith('<svg') || !svg.includes('viewBox=')) {
      throw new Error(`build: packages/assets/src/${file} is not a scalable SVG (needs <svg viewBox=…>)`)
    }
    if (svg.includes('</') && /<\/script/i.test(svg)) throw new Error(`build: packages/assets/src/${file} carries a script end tag`)
    if (svg.includes('\n')) throw new Error(`build: packages/assets/src/${file} is multi-line; run scripts/data/fetch-lobe-combines.py`)
    const word = /data-combine-word="([^"]+)"/.exec(svg)
    if (word === null) throw new Error(`build: packages/assets/src/${file} has no data-combine-word`)
    out.set(id, { file, svg, word: word[1] })
  }
  if (out.size === 0) throw new Error('build: packages/assets/src/icons/combine/ holds no lockups; run scripts/data/fetch-lobe-combines.py')
  return out
}