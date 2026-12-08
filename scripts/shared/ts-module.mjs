/** ts-module.mjs — load repository TypeScript modules through the existing esbuild setup (D73, D92). */
import path from 'node:path'
import vm from 'node:vm'
import esbuild from 'esbuild'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const moduleCache = new Map()

function loadModule(file) {
  const resolved = path.resolve(ROOT, file)
  const cached = moduleCache.get(resolved)
  if (cached !== undefined) return cached
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [resolved],
    bundle: true,
    format: 'cjs',
    platform: 'neutral',
    write: false,
    logLevel: 'silent',
  })
  const module = { exports: {} }
  vm.runInNewContext(outputFiles[0].text, { module, exports: module.exports }, { filename: file })
  moduleCache.set(resolved, module.exports)
  return module.exports
}

export { loadModule, ROOT }
