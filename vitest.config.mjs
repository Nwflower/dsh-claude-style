// Logic and mechanism specs run in a local browser (D92); the aliases expose
// only the product surfaces lint permits.
// Generate the virtual module from the shipped values (D36, D65); names that
// require a bundle stay unavailable so no spec silently uses a stand-in.
import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import fs from 'node:fs'
import path from 'node:path'
import { motionValues } from './scripts/shared/motion-tokens.mjs'
import { cachePath } from './scripts/shared/debug-paths.mjs'
import { generatedSource } from './scripts/build/virtual-modules.mjs'
import { findChrome } from './packages/testing/browser.mjs'
import { combineLockups } from './scripts/build/combines.mjs'

const executablePath = findChrome()
if (executablePath === undefined) throw new Error('vitest: no Chrome or Edge found; set CHROME_PATH')

const SRC = path.resolve(import.meta.dirname, 'packages', 'client', 'src')
const GENERATED_FILE = cachePath(import.meta.dirname, 'vitest', 'generated.mjs')
const tokens = JSON.parse(fs.readFileSync(path.join(SRC, 'theme', 'tokens.json'), 'utf8'))
fs.mkdirSync(path.dirname(GENERATED_FILE), { recursive: true })
const lockupDir = path.resolve(import.meta.dirname, 'packages', 'assets', 'src', 'icons', 'combine')
const lockups = combineLockups(fs.readdirSync(lockupDir)
  .filter((file) => file.endsWith('.svg'))
  .map((file) => [`icons/combine/${file}`, fs.readFileSync(path.join(lockupDir, file), 'utf8')]))
fs.writeFileSync(GENERATED_FILE, `${generatedSource({
  MOTION: motionValues(tokens),
  PALETTE_CARDS: tokens.palette.cards,
  COMBINE_SVGS: Object.fromEntries([...lockups].map(([id, lockup]) => [id, lockup.svg])),
  COMBINE_WORDS: Object.fromEntries([...lockups].map(([id, lockup]) => [id, lockup.word])),
})}\n`)

export default defineConfig({
  resolve: {
    alias: {
      '@dsh-claude-style/client/pure': path.join(SRC, 'pure.ts'),
      '@dsh-claude-style/client/mechanisms': path.join(SRC, 'mechanisms.ts'),
      '@dsh-claude-style/contracts': path.resolve(import.meta.dirname, 'packages/contracts/src'),
      '@dsh-claude-style/engine': path.resolve(import.meta.dirname, 'packages/engine/src'),
      '@deepseek-ai/dsh-client-ui-primitives': path.resolve(import.meta.dirname, 'packages/testing/specs/fixtures/ui-primitives.ts'),
      'virtual:dsh-claude-style/generated': GENERATED_FILE,
    },
  },
  test: {
    include: ['packages/testing/specs/logic/**/*.spec.ts', 'packages/testing/specs/mechanism/**/*.spec.ts'],
    // Fixtures supply their own engine vocabulary, keeping specs off skin names (D73).
    setupFiles: ['packages/testing/specs/fixtures/setup.ts'],
    attachmentsDir: '.debug/runs/vitest',
    // Fixed IPv4 avoids localhost mismatches; the OS picks the port, because
    // Windows reserves blocks of the dynamic range that a fixed port can land in.
    api: { host: '127.0.0.1', port: 0 },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ launchOptions: { executablePath } }),
      instances: [{ browser: 'chromium' }],
    },
  },
})
