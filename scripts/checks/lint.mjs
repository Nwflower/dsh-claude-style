#!/usr/bin/env node
/** lint.mjs — check source limits, source-language rules, repository references, dependency direction and spec contracts (D76, D92). */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { filesUnder } from '../shared/file-walk.mjs'
import { checkWorkOrders } from '../dev/work/store.mjs'
import { createTemporaryFiles } from '../shared/temporary-files.mjs'
import { DEBUG_HOMES, debugPath } from '../shared/debug-paths.mjs'
import { AREAS, specFiles, specIdExists, readHeader } from '../shared/spec-header.mjs'
import { checkElementCollections } from '../../packages/testing/element-collections.mjs'
import { checkLanguageRules, NESTED_TERNARY_LEDGER } from './language-rules.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const DECISIONS = path.join(ROOT, 'docs', 'adr')
/** The stop line: a source file approaching this gets split, not extended. */
const MAX_LINES = 750
/** Recorded oversize files may not grow before their split. */
const OVERSIZE = {}

const problems = []

/** Exclude scratch and editor state so duplicate documents are not linted as repository files. */
const SKIPPED_DIRS = new Set(['.git', '.debug', '.claude', 'node_modules'])

const relative = (file) => path.relative(ROOT, file).replace(/\\/g, '/')
const textCache = new Map()
const existsCache = new Map()
const readText = (file) => {
  const key = path.resolve(file)
  let text = textCache.get(key)
  if (text === undefined) {
    text = fs.readFileSync(key, 'utf8')
    textCache.set(key, text)
  }
  return text
}
const pathExists = (file) => {
  const key = path.resolve(file)
  let known = existsCache.get(key)
  if (known === undefined) {
    known = fs.existsSync(key)
    existsCache.set(key, known)
  }
  return known
}

function runAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => resolve({ status: 1, stdout, stderr, error }))
    child.on('close', (status) => resolve({ status: status ?? 1, stdout, stderr }))
  })
}

// Start the external subprocess checks immediately so they overlap with the in-process scans.
const jscpdTask = runAsync([
  path.join(ROOT, 'node_modules', 'jscpd', 'run-jscpd.js'),
  '--threshold', '0',
  '--fail-on-empty',
  '--reporters', 'console',
  '--no-colors',
])
const overlayTask = runAsync(['--test', 'scripts/build/overlay-contracts.test.mjs'])
const languageRulesTask = runAsync(['--test', 'scripts/checks/language-rules.test.mjs'])
const privacyTask = runAsync(['--test', 'scripts/shared/privacy.test.mjs'])
const contractProbeTask = runAsync(['--test', 'packages/testing/scenarios/contract-probe.test.mjs'])

const reportFlag = process.argv.indexOf('--report')
const reportFile = reportFlag === -1 ? null : process.argv[reportFlag + 1] ?? null

/** Retired numbers remain citable and are never reused. */
function decisionNumbers() {
  const live = new Set()
  const retired = new Set()
  for (const name of fs.readdirSync(DECISIONS)) {
    if (!/^D\d+-.*\.md$/.test(name)) continue
    live.add(Number(name.match(/^D(\d+)/)[1]))
    const text = readText(path.join(DECISIONS, name))
    const replaced = text.match(/^- \*\*取代\*\*：(.+)$/m)
    if (replaced !== null) for (const number of replaced[1].matchAll(/D(\d+)/g)) retired.add(Number(number[1]))
  }
  const retiredFile = path.join(DECISIONS, 'retired.txt')
  if (fs.existsSync(retiredFile)) {
    fs.readFileSync(retiredFile, 'utf8').split('\n').forEach((line, at) => {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) return
      const entry = trimmed.match(/^D(\d+)$/)
      if (entry === null) { problems.push(`docs/adr/retired.txt:${at + 1}: not a bare number: ${trimmed}`); return }
      retired.add(Number(entry[1]))
    })
  }
  return { live, retired }
}

// 1. The stop line. A unit test file counts like any other: a test that grew past the
// line is one file holding several subjects, which is the shape the line exists to catch
// (D92). Declaration files are generated and stand aside.
const sources = [
  ...filesUnder(path.join(ROOT, 'packages'), ['.ts', '.css', '.mjs', '.js'], SKIPPED_DIRS),
  ...filesUnder(path.join(ROOT, 'scripts'), ['.mjs', '.js'], SKIPPED_DIRS),
].filter((file) => !/\.d\.ts$/.test(file))
for (const file of sources) {
  const lines = readText(file).split('\n').length
  const exception = OVERSIZE[relative(file)]
  if (exception === undefined) {
    if (lines > MAX_LINES) problems.push(`${relative(file)}: ${lines} lines, over the ${MAX_LINES}-line stop line`)
  } else if (lines > exception.ceiling) {
    problems.push(`${relative(file)}: ${lines} lines, past its recorded ${exception.ceiling} (${exception.reason})`)
  }
}

const nestedTernaryAllowance = JSON.parse(fs.readFileSync(path.join(ROOT, NESTED_TERNARY_LEDGER), 'utf8')).files
problems.push(...checkLanguageRules(ROOT, sources, nestedTernaryAllowance))

/** Every module specifier a source imports, re-exports or requires. */
const importSpecifiers = (text) => [...text.matchAll(/\bfrom\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g)]
  .map((match) => match[1] ?? match[2] ?? match[3] ?? match[4])

// Layer dependency direction (D73): contracts sit at the bottom; browser and node engine
// halves stay separate from each other and from the skin; the host half never reaches
// browser code.
for (const file of sources) {
  const rel = relative(file)
  if (!rel.endsWith('.ts')) continue
  const isContracts = rel.startsWith('packages/contracts/src/')
  const isEngineSrc = rel.startsWith('packages/engine/src/')
  const isEngineNode = rel.startsWith('packages/engine/node/')
  const isHost = rel.startsWith('packages/host/src/')
  if (!isContracts && !isEngineSrc && !isEngineNode && !isHost) continue
  for (const specifier of importSpecifiers(readText(file))) {
    const intoSkin = specifier.startsWith('@dsh-claude-style/client')
      || specifier.startsWith('@dsh-claude-style/host')
      || specifier.startsWith('virtual:dsh-claude-style/')
      || specifier.includes('../client/')
      || specifier.includes('../host/')
    if (isContracts && (intoSkin || specifier.startsWith('@dsh-claude-style/engine') || specifier.includes('../engine/'))) {
      problems.push(`${rel}: contracts import ${specifier}; contracts sit below engine, client and host (D73)`)
    } else if (isEngineSrc && (intoSkin || specifier.startsWith('@dsh-claude-style/engine/node') || specifier.includes('../node/') || specifier.startsWith('node:'))) {
      problems.push(`${rel}: browser engine imports ${specifier}; keep it independent of skin and node runtime (D73)`)
    } else if (isEngineNode && (intoSkin || specifier.startsWith('@dsh-claude-style/engine/') && !specifier.startsWith('@dsh-claude-style/engine/node/') || specifier.includes('../src/'))) {
      problems.push(`${rel}: node engine imports ${specifier}; keep it independent of skin and browser engine (D73)`)
    } else if (isHost && (specifier.startsWith('@dsh-claude-style/client') || specifier.startsWith('virtual:dsh-claude-style/') || specifier.includes('../client/') || (specifier.startsWith('@dsh-claude-style/engine/') && !specifier.startsWith('@dsh-claude-style/engine/node/')))) {
      problems.push(`${rel}: host half imports ${specifier}; host modules must not reach browser code (D73)`)
    }
  }
}

// 2. Links in the committed Markdown.
const markdown = [
  ...filesUnder(ROOT, ['.md'], SKIPPED_DIRS).filter((file) => !relative(file).startsWith('.debug/') && !relative(file).startsWith('node_modules/')),
]
let links = 0
for (const file of markdown) {
  const text = readText(file)
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1]
    if (/^(?:https?:|mailto:|#)/.test(target)) continue
    const [clean] = target.split('#')
    if (clean === '') continue
    links += 1
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(clean))
    if (!pathExists(resolved)) problems.push(`${relative(file)}: link to ${target} resolves to nothing`)
  }
}

// 3. Decision numbers cited by code and documents name the decision in force. A retired
// number is led to its successor by the index for readers of old commits; the living tree
// cites the successor, so a comment never points at a deleted decision file. Only a
// decision's 取代 line and the generated index name retired numbers.
const { live, retired } = decisionNumbers()
const citing = [...new Set([
  ...sources,
  ...markdown,
  path.join(ROOT, 'AGENTS.md'),
  // The licence file is prose as well, and names repository paths the same way.
  path.join(ROOT, 'LICENSE'),
])].filter((file) => pathExists(file))
const DECISION_FILE = /^docs\/adr\/D\d+-.*\.md$/
const REPLACES_LINE = /^\s*[-*]\s*\*\*取代\*\*：/
const DECISION_INDEX = 'docs/adr/README.md'
let citations = 0
let decisionProse = 0
for (const file of citing) {
  const text = readText(file)
  const lines = text.split('\n')
  const isDecision = DECISION_FILE.test(relative(file))
  lines.forEach((line, at) => {
    for (const match of line.matchAll(/(?<![\w#-])D(\d{1,3})(?![\w-])/g)) {
      const number = Number(match[1])
      citations += 1
      if (live.has(number)) {
        if (isDecision) decisionProse += 1
        continue
      }
      if (retired.has(number)) {
        const namesRetired = (isDecision && REPLACES_LINE.test(line)) || relative(file) === DECISION_INDEX
        if (!namesRetired) problems.push(`${relative(file)}:${at + 1}: cites D${number}, which a later decision replaced; name the decision in force (docs/adr/README.md leads to it)`)
        continue
      }
      problems.push(`${relative(file)}:${at + 1}: cites D${number}, which is not a decision`)
    }
  })
}

// 4. The shape of a decision file (D48): 背景、决定、后果 and 重审条件 in that order.
const SECTIONS = ['## 背景', '## 决定', '## 后果', '## 重审条件']
let decisionFiles = 0
for (const name of fs.readdirSync(DECISIONS)) {
  if (!/^D\d+-.*\.md$/.test(name)) continue
  decisionFiles += 1
  const lines = readText(path.join(DECISIONS, name)).split('\n')
  const headings = lines.filter((line) => line.startsWith('## '))
  if (headings.join(' / ') !== SECTIONS.join(' / ')) {
    problems.push(`docs/adr/${name}: its sections are ${headings.join(' ')}; a decision carries ${SECTIONS.join('、')} in that order (D48)`)
    continue
  }
  if (lines.slice(lines.indexOf('## 重审条件') + 1).every((line) => line.trim() === '')) {
    problems.push(`docs/adr/${name}: 重审条件 says nothing; write the condition, or 「无。」 (D48)`)
  }
}

// 5. A backticked repository path in prose has to exist. Directory mentions and placeholder
// segments are out of reach; the CHANGELOG is a historical record, and a path that starts at
// a feature layer names a file under packages/client/src.
const prose = citing.filter((file) => !relative(file).endsWith('CHANGELOG.md'))
const PROSE_PATHS = [
  { pattern: /`((?:packages|scripts|docs|tests|changes|locale)\/[^`\s]+?\.[a-z0-9]+)`/g, base: ROOT },
  { pattern: /`((?:engine|contracts|host|client|testing|assets)\/[^`\s]+?\.[a-z0-9]+)`/g, base: path.join(ROOT, 'packages') },
  { pattern: /`((?:features|core|shared|theme)\/[^`\s]+?\.[a-z0-9]+)`/g, base: path.join(ROOT, 'packages', 'client', 'src') },
]
let prosePaths = 0
for (const file of prose) {
  const text = readText(file)
  const lines = text.split('\n')
  lines.forEach((line, at) => {
    for (const { pattern, base } of PROSE_PATHS) {
      for (const match of line.matchAll(pattern)) {
        const mention = match[1]
        if (mention.includes('<') || mention.includes('*')) continue
        prosePaths += 1
        if (!pathExists(path.resolve(base, mention))) problems.push(`${relative(file)}:${at + 1}: names ${mention}, which does not exist`)
      }
    }
  })
}

// 6. A feature sees `ui` as FeatureUi of its own manifest: its handle and the handles the
// manifest `reads` (D76). A feature module importing the whole registry type would read any
// handle with nothing declared. Every client module reads host services through the engine's
// host.ts accessors rather than calling `.get(...)` on a host context directly (D3, D73).
const clientModules = filesUnder(path.join(ROOT, 'packages', 'client', 'src'), ['.ts'], SKIPPED_DIRS).filter((file) => !/\.(test|manifest|d)\.ts$/.test(file))
let featureUiChecked = 0
for (const file of clientModules) {
  const rel = relative(file)
  const text = readText(file)
  if (rel.startsWith('packages/client/src/features/')) {
    if (/\bFeatureUi\b/.test(text)) featureUiChecked += 1
    if (/^import type \{[^}]*\bUi\b[^}]*\} from '[./]+core\/scheduler'/m.test(text)) problems.push(`${rel}: imports the whole ui registry type; type ui as FeatureUi<typeof manifest> and list the handles it reads in the manifest (D76)`)
    const ownFeature = rel.split('/')[4]
    for (const specifier of importSpecifiers(text)) {
      if (!specifier.startsWith('.')) continue
      const targetRel = relative(path.resolve(path.dirname(file), specifier))
      if (targetRel.startsWith('packages/client/src/features/')) {
        const targetFeature = targetRel.split('/')[4]
        if (targetFeature !== ownFeature) {
          problems.push(`${rel}: imports sibling feature "${targetFeature}" (${specifier}); move shared mechanisms to packages/client/src/shared/ or read through FeatureUi handles (D76)`)
        }
      }
    }
  } else if (rel.startsWith('packages/client/src/core/') || rel.startsWith('packages/client/src/shared/')) {
    const runtimeText = text.replace(/^\s*(?:import|export)\s+type\b[\s\S]*?from\s+['"][^'"]+['"]/gm, '')
    for (const specifier of importSpecifiers(runtimeText)) {
      if (!specifier.startsWith('.')) continue
      const targetRel = relative(path.resolve(path.dirname(file), specifier))
      if (targetRel.startsWith('packages/client/src/features/')) {
        problems.push(`${rel}: core/shared runtime-imports feature module ${specifier}; keep dependency direction downward from features to shared/core`)
      }
    }
  }
  text.split('\n').forEach((line, at) => {
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return
    if (/(?:\b(?:ctx|hostCtx|scope|lookup)|\b(?:ctx|hostCtx|scope|lookup)\b[^;\n]*\))\??\.get\(/.test(line)) {
      problems.push(`${rel}:${at + 1}: reads a host service by name; add an accessor to packages/engine/src/host.ts and call it (D73)`)
    }
    if (/\bnew\s+MutationObserver\b/.test(line)) {
      problems.push(`${rel}:${at + 1}: creates a raw MutationObserver; subscribe through @dsh-claude-style/engine/bus (D40)`)
    }
    if (/\bnew\s+ResizeObserver\b/.test(line)) {
      problems.push(`${rel}:${at + 1}: creates a raw ResizeObserver; observe through observeSize in @dsh-claude-style/engine/bus (D40)`)
    }
  })
}

// 7. Copied code (jscpd, started at module top in parallel with in-process scans).
const copies = await jscpdTask
if (copies.status !== 0) {
  problems.push(`copied code; move the shared part into the shared layer (npx jscpd lists every copy):\n${copies.stdout}${copies.stderr}`)
}

// 8. The whole-document lookups the browser half makes outside the modules that own them
// (D9): a lookup inside a refresh pass or a frame callback costs the page's own size on
// every frame of a long conversation. A query by an element's id is not counted, and the
// sanctioned readers are the accessors and registries that cache their answer — the
// engine's host-seats.ts, bus.ts and chat-dom.ts, and the sheet stylesheet.ts mounts. Every other
// site is recorded in packages/testing/data/document-lookups.json with its reason: a file's
// count has to match its entry, an entry whose count reaches zero comes out, and
// scripts/ci/ci-scope.mjs --ledgers holds the total against the base. A unit test stands outside the rule.
const LOOKUP = /document\.(?:querySelectorAll|querySelector)(?:<[^>]*>)?\s*\(|document\.body\.(?:querySelectorAll|querySelector)(?:<[^>]*>)?\s*\(|removeStrayNodes\(\s*document\b/g
const LOOKUP_OWNERS = new Set([
  'packages/engine/src/host-seats.ts',
  'packages/engine/src/bus.ts',
  'packages/engine/src/stylesheet.ts',
  'packages/engine/src/chat-dom.ts',
])
const recordedLookups = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'testing', 'data', 'document-lookups.json'), 'utf8')).files
let lookups = 0
for (const file of sources) {
  if (!file.endsWith('.ts') || /\.test\.ts$/.test(file) || relative(file).includes('packages/testing/')) continue
  if (LOOKUP_OWNERS.has(relative(file))) continue
  const rel = relative(file)
  const count = (readText(file).match(LOOKUP) ?? []).length
  lookups += count
  const entry = recordedLookups[rel]
  if (count === 0) {
    if (entry !== undefined) {
      problems.push(`packages/testing/data/document-lookups.json: ${rel} now has 0 whole-document lookups — take its entry out`)
    }
    continue
  }
  if (entry === undefined) {
    problems.push(`${rel}: ${count} whole-document ${count === 1 ? 'lookup' : 'lookups'} with no entry in packages/testing/data/document-lookups.json — read the seat through the engine's host.ts accessors or bus.ts registry, or record it there with the reason it stays`)
    continue
  }
  if (count !== entry.count) {
    problems.push(`packages/testing/data/document-lookups.json: ${rel} has ${count} whole-document lookups, not its recorded ${entry.count} — update the entry so the ceiling stays tight`)
  }
}
for (const file of Object.keys(recordedLookups)) {
  if (fs.existsSync(path.join(ROOT, file))) continue
  problems.push(`packages/testing/data/document-lookups.json: ${file} is gone from the tree — take its entry out`)
}

// 9. The bounds a check compares against, and every name a check asks for.
// packages/testing/data/bounds.json holds each limit on a reading with the reason for its
// value, so loosening one is a line in a diff rather than a number in an assertion (D92). A
// name nothing reads means the rule it guards is gone; a name something reads and the table
// does not hold fails where it is read, which is why the sources are walked here too.
const boundsFile = path.join(ROOT, 'packages', 'testing', 'data', 'bounds.json')
const readBounds = JSON.parse(fs.readFileSync(boundsFile, 'utf8'))
if (!Array.isArray(readBounds.bounds) || readBounds.bounds.length === 0) {
  problems.push('packages/testing/data/bounds.json: the table holds no bounds')
}
const boundNames = new Set()
for (const entry of readBounds.bounds) {
  if (typeof entry.name !== 'string' || entry.name === '') {
    problems.push('packages/testing/data/bounds.json: a bound has no name')
    continue
  }
  boundNames.add(entry.name)
  if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) {
    problems.push(`packages/testing/data/bounds.json: ${entry.name} is not a finite number`)
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim() === '') {
    problems.push(`packages/testing/data/bounds.json: ${entry.name} carries no reason for its value`)
  }
}
if (boundNames.size !== readBounds.bounds.length) {
  problems.push('packages/testing/data/bounds.json: a name stands twice in the table')
}
const readBound = /bound\(\s*'([A-Za-z0-9_]+)'/g
const askedBounds = new Set()
let boundReads = 0
for (const file of sources) {
  if (!file.endsWith('.mjs') || !relative(file).startsWith('packages/testing/')) continue
  if (relative(file) === 'packages/testing/bounds.mjs') continue
  const text = readText(file)
  for (const match of text.matchAll(readBound)) {
    if (match[1] === 'name') continue
    askedBounds.add(match[1])
    boundReads += 1
  }
}
for (const name of askedBounds) {
  if (!boundNames.has(name)) problems.push(`packages/testing/data/bounds.json: ${name} is read by a check and the table does not hold it`)
}
for (const name of boundNames) {
  if (!askedBounds.has(name)) problems.push(`packages/testing/data/bounds.json: ${name} is in the table and no check reads it — take the entry out, or read it where its rule lives`)
}
if (boundReads === 0) problems.push('lint: no bound was read — the bounds pattern matches nothing')

// 10. The specs (D92). A spec reaches the product through three channels only — the declared
// logic surface, the contract and engine packages, and what the reader sees on the built
// page — and it names the skin's and the host's own marks through the surface table and the
// host contract, never by spelling them. Each opens with the header the runners and the fault
// corpus read (scripts/shared/spec-header.mjs).
const featureDirs = new Set(fs.readdirSync(path.join(ROOT, 'packages', 'client', 'src', 'features'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name))
/** What a spec may import or require by name; a relative path must stay inside packages/testing/specs/. */
const SPEC_IMPORTS = [/^vitest$/, /^vitest\/browser$/, /^fast-check$/, /^@dsh-claude-style\/client\/(?:pure|mechanisms)$/, /^@dsh-claude-style\/contracts\/[\w-]+$/, /^@dsh-claude-style\/engine\/[\w-]+$/]
/** Refuse mocks, global stubs and snapshots, including bracket-call forms (D92). */
const REFUSED_NAMES = 'mock|doMock|importMock|importActual|hoisted|stubGlobal|stubEnv'
const SPEC_REFUSED = [
  new RegExp(`\\bvi\\.(?:${REFUSED_NAMES})\\s*\\(`),
  new RegExp(`\\bvi\\[\\s*['"](?:${REFUSED_NAMES})['"]\\s*\\]\\s*\\(`),
  /\.toMatch(?:Inline|File)?Snapshot\s*\(/,
]
/** Watching the browser's own methods is allowed only for a cost the decisions name, said beside it. */
const SPEC_WATCHES = new RegExp(`\\bvi\\.spyOn\\s*\\(|\\bvi\\[\\s*['"]spyOn['"]\\s*\\]\\s*\\(|\\.prototype\\.\\w+\\s*=(?!=)`)
/** A host mark spelled out: a skin mark, a host attribute, a host's hashed class name. */
const SPEC_SPELLED = [
  { pattern: /(?<![@\w])(?:data-)?dsh-claude-(?!style\/)[a-z][\w-]*/, what: 'a skin mark; read it from packages/testing/data/surface.json' },
  { pattern: /['"`[]data-(?!test-)[a-z][\w-]*/, what: 'a host attribute; read it from packages/contracts (by constant or by table id)' },
  { pattern: /['"`]\.?_[A-Za-z]+_[A-Za-z0-9]+(?:_\d+)?['"`]/, what: 'a host class name; read it from the engine\'s part tables' },
]
/** A class name assembled from its own prefix at run time keeps the source free of the name. */
const CONCATENATED_CLASS = /['"`]_?[A-Za-z]+_['"`]\s*\+/
const specs = specFiles()
const spellingSpec = (file) => /\.spec\.(ts|mjs)$/.test(file)
/** Where a spec stands: `<layer>/<capability>/<name>.spec.(ts|mjs)`, and nowhere else. */
const SPEC_PLACE = /^packages\/testing\/specs\/(logic|mechanism|behaviour)\/[^/]+\/[^/]+\.spec\.(ts|mjs)$/
for (const file of specs) {
  if (!SPEC_PLACE.test(file)) problems.push(`${file}: a spec stands at packages/testing/specs/<layer>/<capability>/<name>.spec.(ts|mjs) (D92)`)
  const header = readHeader(file)
  if (!header.hasHeader) { problems.push(`${file}: opens with no header comment carrying @capability, @features and @risk (D92)`); continue }
  if (header.capability !== header.directory) problems.push(`${file}: @capability "${header.capability}" is not the directory it sits in (${header.directory})`)
  if (header.features.length === 0) problems.push(`${file}: @features names nothing`)
  for (const feature of header.features) {
    if (!featureDirs.has(feature) && !AREAS.includes(feature)) problems.push(`${file}: @features names "${feature}", which is neither a feature directory nor one of ${AREAS.join(', ')}`)
  }
  if (typeof header.risk !== 'string' || header.risk.trim() === '') problems.push(`${file}: @risk does not say, in the reader's terms, what goes wrong when it fails`)
  const text = readText(path.join(ROOT, file))
  const lines = text.split('\n')
  // Every way a module reaches the file by name: a static import, an export-from, a require
  // and a dynamic import, each quoted with either mark.
  const specifiers = importSpecifiers(text)
  for (const specifier of specifiers) {
    if (specifier.startsWith('.')) {
      const resolved = path.resolve(path.dirname(path.join(ROOT, file)), specifier)
      if (!relative(resolved).startsWith('packages/testing/specs/')) problems.push(`${file}: reaches ${specifier} outside packages/testing/specs/; reach the product through its declared surface (D92)`)
      continue
    }
    if (file.endsWith('.mjs') && specifier.startsWith('node:')) continue
    if (file.startsWith('packages/testing/specs/logic/') && specifier === '@dsh-claude-style/client/mechanisms') {
      problems.push(`${file}: imports ${specifier}; logic specs use @dsh-claude-style/client/pure only (D92)`)
      continue
    }
    if (!SPEC_IMPORTS.some((allowed) => allowed.test(specifier))) problems.push(`${file}: imports ${specifier}; a spec reaches the product through @dsh-claude-style/client/pure (or mechanisms), the contracts and the engine's public modules (D92)`)
  }
  lines.forEach((line, at) => {
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return
    for (const refused of SPEC_REFUSED) if (refused.test(line)) problems.push(`${file}:${at + 1}: puts a stand-in where the product runs, or freezes an output instead of judging it (D92)`)
    if (SPEC_WATCHES.test(line) && !lines.slice(Math.max(0, at - 2), at + 1).some((near) => /\/\/\s*cost: D\d+/.test(near))) {
      problems.push(`${file}:${at + 1}: watches a method; say the cost a decision names beside it (// cost: D<n> — …)`)
    }
    if (!spellingSpec(file)) return
    for (const { pattern, what } of SPEC_SPELLED) {
      if (!pattern.test(line)) continue
      // A class name built from its own prefix at run time spells no name.
      if (what.startsWith('a host class') && CONCATENATED_CLASS.test(line)) continue
      problems.push(`${file}:${at + 1}: spells ${what} (D92)`)
    }
  })
}

// The surface table (packages/testing/data/surface.json): each entry names a mark the
// browser half writes, under one id, and a spec reads every entry.
const surfaceTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'testing', 'data', 'surface.json'), 'utf8')).surface
const clientText = filesUnder(path.join(ROOT, 'packages', 'client', 'src'), ['.ts', '.css'], SKIPPED_DIRS).map(readText).join('\n')
const specText = filesUnder(path.join(ROOT, 'packages', 'testing', 'specs'), ['.ts', '.mjs'], SKIPPED_DIRS).map(readText).join('\n')
const surfaceIds = new Set()
for (const entry of surfaceTable) {
  if (surfaceIds.has(entry.id)) problems.push(`packages/testing/data/surface.json: "${entry.id}" stands twice`)
  surfaceIds.add(entry.id)
  if ((entry.selector === undefined) === (entry.attribute === undefined)) problems.push(`packages/testing/data/surface.json: "${entry.id}" names neither or both of a selector and an attribute`)
  if (!featureDirs.has(entry.feature) && !AREAS.includes(entry.feature)) problems.push(`packages/testing/data/surface.json: "${entry.id}" belongs to "${entry.feature}", which is no feature directory`)
  if (typeof entry.sees !== 'string' || entry.sees.trim() === '') problems.push(`packages/testing/data/surface.json: "${entry.id}" does not say what the reader sees there`)
  const names = entry.attribute !== undefined ? [entry.attribute] : [...String(entry.selector).matchAll(/\.([\w-]+)|\[([\w-]+)/g)].map((match) => match[1] ?? match[2])
  for (const name of names) {
    if (!clientText.includes(name)) problems.push(`packages/testing/data/surface.json: "${entry.id}" names ${name}, which the browser half never writes`)
  }
  if (!specText.includes(`'${entry.id}'`)) problems.push(`packages/testing/data/surface.json: "${entry.id}" is read by no spec — take the entry out`)
}
for (const match of specText.matchAll(/surface(?:Attribute|Class|Selector|\.attribute)?\('([\w.-]+)'\)/g)) {
  if (!surfaceIds.has(match[1])) problems.push(`a spec reads the surface entry "${match[1]}", which packages/testing/data/surface.json does not hold`)
}

// Every symbol exported by pure.ts and mechanisms.ts must be imported by at least one spec
// or spec fixture so the declared test surface does not accumulate dead exports (D92).
const specTreeText = filesUnder(path.join(ROOT, 'packages', 'testing', 'specs'), ['.ts', '.mjs'], SKIPPED_DIRS)
  .map(readText).join('\n')
const specIdentifiers = new Set(specTreeText.match(/[A-Za-z_$][\w$]*/g) ?? [])
let surfaceExports = 0
for (const surfaceRel of ['packages/client/src/pure.ts', 'packages/client/src/mechanisms.ts']) {
  const text = readText(path.join(ROOT, surfaceRel))
  for (const match of text.matchAll(/^export\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*['"][^'"]+['"]/gm)) {
    for (const raw of match[1].split(',')) {
      const cleaned = raw.trim().replace(/^type\s+/, '')
      if (cleaned === '') continue
      const parts = cleaned.split(/\s+as\s+/)
      const name = (parts[1] ?? parts[0]).trim()
      surfaceExports += 1
      if (!specIdentifiers.has(name)) {
        problems.push(`${surfaceRel}: exports "${name}", which no spec under packages/testing/specs/ uses — take it out (D92)`)
      }
    }
  }
}

// Element-keyed collections: a collection keyed by a page node is only
// safe while its author knows how long it is held, so every new one is a
// decision the record shows (docs/ARCHITECTURE.md 的持有期限).
const collections = checkElementCollections()
for (const problem of collections.problems) problems.push(problem)

// The quarantine (packages/testing/data/quarantine.json): each entry is a behaviour test
// that exists, with the defect it fails over said in the reader's terms.
for (const entry of JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'testing', 'data', 'quarantine.json'), 'utf8')).tests) {
  const [layer] = entry.id.replace(/@[\w.]+$/g, '').split('/')
  if (layer !== 'behaviour' || !specIdExists(entry.id)) problems.push(`packages/testing/data/quarantine.json: "${entry.id}" is no behaviour test`)
  if (typeof entry.defect !== 'string' || entry.defect.trim() === '') problems.push(`packages/testing/data/quarantine.json: "${entry.id}" does not name the defect it fails over`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.since))) problems.push(`packages/testing/data/quarantine.json: "${entry.id}" carries no date it entered`)
}

// A width media query reads the window unzoomed, so a page drawn at a zoom would keep the
// layout of a window its own width is not: the stylesheets read the page's width marks
// (packages/client/src/shared/page-scale.ts).
for (const match of clientText.matchAll(/@media[^{]*\((?:max|min)-width:\s*\d+px\)/g)) {
  problems.push(`packages/client/src/: "${match[0]}" reads the window unzoomed — read the page's width mark (data-dsh-claude-page-under-<width>, shared/page-scale.ts) instead`)
}

// The release matrix's viewport bands (packages/testing/data/matrix.json) stand on both
// sides of every page width breakpoint the stylesheets read, so no layout goes unwalked.
const bands = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'testing', 'data', 'matrix.json'), 'utf8')).bands
let breakpoints = 0
for (const match of new Set(clientText.match(/data-dsh-claude-page-under-\d+/g) ?? [])) {
  breakpoints += 1
  const edge = Number(match.slice(match.lastIndexOf('-') + 1))
  if (!bands.some((band) => band.width <= edge) || !bands.some((band) => band.width > edge)) {
    problems.push(`packages/testing/data/matrix.json: no band stands on each side of the ${edge}px breakpoint the stylesheets declare`)
  }
}

// The skin's marks spelled out in the smoke's and the lane's own code, which predate the
// surface table: a count per file that only shrinks (packages/testing/data/skin-literals.json,
// held against the base by scripts/ci/ci-scope.mjs --ledgers). New code reads the table, except
// for the smoke's stand-in form, which writes a mark the host would have written.
const SKIN_MARK = /(?<![@\w/.])(?:data-)?dsh-claude-(?!style\b)[a-z][\w-]*/g
const recordedMarks = JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'testing', 'data', 'skin-literals.json'), 'utf8')).files
/** The page that draws the host's own markup, where a skin mark is what the host's copy of it carries. */
const STAND_IN_FORM = 'packages/testing/smoke/page.mjs'
/** A skin mark the stand-in form writes for the host's own markup, which never enters the count above. */
const STAND_IN_MARK = /data-dsh-claude-part="input-grow"|id="\$\{HOST_HINT_ID\}"/g
let spelledMarks = 0
for (const file of sources) {
  const rel = relative(file)
  if (!rel.startsWith('packages/testing/') || rel.startsWith('packages/testing/specs/')) continue
  let text = readText(file)
  if (rel === STAND_IN_FORM) text = text.replace(STAND_IN_MARK, '')
  const count = (text.match(SKIN_MARK) ?? []).length
  spelledMarks += count
  const recorded = recordedMarks[rel] ?? 0
  if (count > recorded) problems.push(`${rel}: spells ${count} skin marks, past the ${recorded} packages/testing/data/skin-literals.json records — read new ones from packages/testing/data/surface.json`)
  else if (count < recorded) problems.push(`packages/testing/data/skin-literals.json: ${rel} now spells ${count} skin marks, below its recorded ${recorded} — lower the entry so the ceiling stays tight`)
}
for (const file of Object.keys(recordedMarks)) {
  if (!fs.existsSync(path.join(ROOT, file))) problems.push(`packages/testing/data/skin-literals.json: ${file} is gone from the tree — take its entry out`)
}

// A rule whose pattern stopped matching anything would pass forever: each rule has to have looked at something.
if (specs.length === 0) problems.push('lint: no spec was examined — the spec rule matches nothing')
if (surfaceExports === 0) problems.push('lint: no spec-surface export was examined — the surface export rule matches nothing')
if (breakpoints === 0) problems.push('lint: no viewport breakpoint was read — the matrix rule matches nothing')
if (featureUiChecked === 0) problems.push('lint: no feature module types ui as FeatureUi — the feature rule matches nothing')
if (links === 0) problems.push('lint: no Markdown link was examined — the link pattern matches nothing')
if (citations === 0) problems.push('lint: no decision number was examined — the citation pattern matches nothing')
if (decisionProse === 0) problems.push('lint: no decision file named a decision in force — the decision-citation rule matches nothing')
if (decisionFiles === 0) problems.push('lint: no decision file was read — the decision-shape rule matches nothing')
if (prosePaths === 0) problems.push('lint: no repository path in prose was examined — the path pattern matches nothing')
if (lookups === 0) problems.push('lint: no whole-document lookup was counted — the lookup rule matches nothing')

for (const task of [overlayTask, languageRulesTask, privacyTask, contractProbeTask]) {
  const result = await task
  if (result.status !== 0) problems.push(result.error?.message ?? (result.stdout + result.stderr).trim())
}

// Local workspace checks under .debug/ are tracked apart from source problems so
// verify.mjs never caches a transient .debug/ failure under the source-tree hash.
const localProblems = []
for (const result of [checkWorkOrders(), createTemporaryFiles(ROOT).check()]) {
  localProblems.push(...result.problems)
  for (const warning of result.warnings) console.warn(`lint: ${warning}`)
}

// `.debug/` holds its declared homes and nothing beside them (D83); like the work orders, it exists in the local tree only.
const strays = fs.existsSync(debugPath(ROOT))
  ? fs.readdirSync(debugPath(ROOT)).filter((name) => !DEBUG_HOMES.includes(name))
  : []
if (strays.length > 0) {
  localProblems.push(`.debug: ${strays.length} entries outside its homes (${DEBUG_HOMES.join(', ')}): ${strays.slice(0, 5).join(', ')}${strays.length > 5 ? ', …' : ''} — scratch goes through \`npm run tmp\`, a tool's output through scripts/shared/debug-paths.mjs`)
}

if (reportFile !== null) {
  const target = path.resolve(ROOT, reportFile)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify({
    sourceProblems: problems.length,
    localProblems: localProblems.length,
  }, null, 2)}\n`)
}

const allProblems = [...problems, ...localProblems]
if (allProblems.length > 0) {
  for (const problem of allProblems) console.error(`lint: ${problem}`)
  console.error(`lint: ${allProblems.length} problems in ${sources.length} sources and ${markdown.length} documents`)
  process.exitCode = 1
} else {
  console.log(`lint: ${sources.length} sources, ${markdown.length} documents, ${links} links, ${citations} decision citations in ${decisionFiles} decision files, ${prosePaths} prose paths, ${lookups} recorded whole-document lookups, ${collections.total} element-keyed collections recorded, ${featureUiChecked} feature modules' ui, ${specs.length} specs and ${spelledMarks} recorded skin marks in the older test code clean (stop line ${MAX_LINES} lines; no copied code anywhere)`)
}
