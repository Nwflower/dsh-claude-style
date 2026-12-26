#!/usr/bin/env node
/**
 * faults.mjs — whether the specs catch known defects (D92). Only assertion
 * failures count; a patch that no longer applies fails the run.
 * Usage: `node packages/testing/faults.mjs [--fault <id>] [--keep]`.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../../scripts/shared/spec-header.mjs'
import { runsPath } from '../../scripts/shared/debug-paths.mjs'
import { FEATURE_CASES } from './smoke/shared.mjs'

const CORPUS = path.join(import.meta.dirname, 'faults', 'corpus.json')
/** The number of faults each suite catches by an assertion: the record a run may not fall below. */
const RECORD = path.join(import.meta.dirname, 'faults', 'expected.json')
const OUT = runsPath(ROOT, 'faults')
const VITEST = path.join('node_modules', 'vitest', 'vitest.mjs')
/** The behaviour lane waits on frames, so the corpus drives two pages at once. */
const BEHAVIOUR_JOBS = ['--jobs', '2']

function bad(message) {
  console.error(`faults: ${message}`)
  process.exit(2)
}

function request() {
  const args = process.argv.slice(2)
  const asked = { fault: [], keep: false }
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at]
    if (arg === '--keep') { asked.keep = true; continue }
    const flag = arg.replace(/^--/, '')
    const value = args[++at]
    if (value === undefined) bad(`${arg} needs a value`)
    if (flag === 'fault') asked.fault.push(...value.split(',').map((one) => one.trim()).filter(Boolean))
    else bad(`unknown argument "${arg}"`)
  }
  return asked
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

/** A scratch copy of the working tree, with `node_modules` linked in from here. */
function scratchCopy(dir) {
  removeCopy(dir)
  fs.mkdirSync(dir, { recursive: true })
  for (const file of git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0')) {
    if (file === '' || !fs.existsSync(path.join(ROOT, file))) continue
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file))
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
}

/** Restore only the files a patch referenced so subsequent faults reuse the scratch copy and build cache. */
function restoreFiles(dir, files, snapshots) {
  for (let at = 0; at < files.length; at += 1) {
    const target = path.join(dir, files[at])
    const saved = snapshots[at]
    if (saved === null) fs.rmSync(target, { force: true })
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, saved)
    }
  }
}

/** Take a scratch copy down: the link first, so nothing it points at goes with it. */
function removeCopy(dir) {
  const link = path.join(dir, 'node_modules')
  if (fs.existsSync(link)) fs.unlinkSync(link)
  fs.rmSync(dir, { recursive: true, force: true })
}

/** Run one node script in the copy, answering its exit code and its output. */
function run(dir, script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CI: '' } })
  return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` }
}

/** The feature directories a patch touches, and whether it reaches past them.
 *  The engine and the contracts compile into the browser bundle, so a fault
 *  there is read by the behaviour lane as much as one in a feature. */
function reach(patch) {
  const files = [...patch.matchAll(/^\+\+\+ b\/(\S+)|^--- a\/(\S+)/gm)].map((match) => match[1] ?? match[2])
  const features = new Set()
  let wide = false
  for (const file of files) {
    const feature = /^packages\/client\/src\/features\/([^/]+)\//.exec(file)
    if (feature !== null) features.add(feature[1])
    else if (/^packages\/client\/src\//.test(file)) wide = true
  }
  const vitestNeeded = files.some((file) => file.startsWith('packages/client/') || file.startsWith('packages/engine/src/') || file.startsWith('packages/contracts/src/'))
  const browserHalf = files.some((file) => file.startsWith('packages/client/src/') || file.startsWith('packages/engine/src/') || file.startsWith('packages/contracts/src/'))
  const hostHalf = files.some((file) => file.startsWith('packages/host/src/') || file.startsWith('packages/host/data/') || file.startsWith('packages/engine/node/') || file.startsWith('packages/contracts/src/'))
  const hostData = files.some((file) => file.startsWith('packages/host/data/'))
  return { features: [...features], wide, vitestNeeded, browserHalf, hostHalf, hostData }
}

function vitestRed(dir, file) {
  if (!fs.existsSync(file)) return ['(the lane did not report)']
  const report = JSON.parse(fs.readFileSync(file, 'utf8'))
  const red = []
  for (const suite of report.testResults) {
    const rel = path.relative(dir, suite.name).replace(/\\/g, '/')
    const layered = /^packages\/testing\/specs\/(\w+)\/([^/]+)\//.exec(rel)
    for (const test of suite.assertionResults) {
      if (test.status !== 'failed') continue
      red.push(layered === null ? `${rel} › ${test.title}` : `${layered[1]}/${layered[2]}/${test.title}`)
    }
    if (suite.status === 'failed' && suite.assertionResults.length === 0) red.push(`${rel} (did not load)`)
  }
  return red
}

/** Apply one fault in the copy, run the layers it reaches, then restore touched files. */
function judge(dir, fault, cleanBehaviour) {
  const patchFile = path.join(import.meta.dirname, 'faults', fault.patch)
  const patch = fs.readFileSync(patchFile, 'utf8')
  const touched = [...new Set([...patch.matchAll(/^(?:\+\+\+ b\/|--- a\/)(\S+)/gm)].map((match) => match[1]))]
  const before = touched.map((file) => fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file)) : null)
  const json = runsPath(dir, 'faults-vitest.json')
  const report = runsPath(dir, 'behaviour', 'report.json')
  const installation = runsPath(dir, 'stand-in', 'report.json')
  try {
    // The copy sits inside this repository's tree, and `git apply` run in a
    // repository's subdirectory skips every path outside it without a word: the
    // ceiling stops the search for a repository at the copy, so the patch is
    // applied to the copy's own files.
    const applied = spawnSync('git', ['apply', ...(fault.apply === 'reverse' ? ['-R'] : []), patchFile], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) },
    })
    if (applied.status !== 0) return { id: fault.id, applied: false, red: [], note: applied.stderr.trim() }
    const changed = touched.some((file, at) => {
      const now = fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file)) : null
      const prev = before[at]
      if (now === null || prev === null) return now !== prev
      return !now.equals(prev)
    })
    if (!changed) return { id: fault.id, applied: false, red: [], note: 'the patch changed no file of the copy' }
    fs.rmSync(json, { force: true })
    fs.rmSync(report, { force: true })
    fs.rmSync(installation, { force: true })
    const red = []
    const { features, wide, vitestNeeded, browserHalf, hostHalf, hostData } = reach(patch)
    if (vitestNeeded) {
      run(dir, VITEST, ['run', '--reporter=json', `--outputFile=${json}`])
      red.push(...vitestRed(dir, json))
    }
    // The behaviour specs read the built page: the build is paid only where one of
    // them, or an installation case, covers what the patch touches.
    const selection = wide || features.length === 0 ? [] : ['--feature', features.join(',')]
    const hasCases = features.some((name) => (FEATURE_CASES[name] ?? []).length > 0)
    const listed = browserHalf ? run(dir, 'packages/testing/stand-in.mjs', ['--list', ...selection]) : null
    if (listed !== null && listed.code !== 0) console.log(`  ${fault.id}: the coverage list refused (exit ${listed.code}): ${listed.output.split('\n').slice(-3).join(' | ')}`)
    const runBrowserLane = listed !== null && listed.code === 0 && (listed.output.trim() !== '' || hasCases)
    // Patches touching packages/host/src/, packages/host/data/, packages/engine/node/, or
    // contracts also need a host rebuild and hostHalf() run when the browser lane did not run.
    if (runBrowserLane || hostHalf) {
      const buildScript = runBrowserLane || hostData ? 'scripts/build/build.mjs' : 'scripts/build/build-host.mjs'
      const build = run(dir, buildScript, [])
      if (build.code !== 0) {
        red.push(`build (${build.output.split('\n').find((line) => /error|refus/i.test(line)) ?? 'failed'})`)
      } else {
        const laneArgs = runBrowserLane ? [...BEHAVIOUR_JOBS, ...selection] : ['--host']
        const lane = run(dir, 'packages/testing/stand-in.mjs', laneArgs)
        // A behaviour test that already fails on the untouched copy is red for
        // its own reason, and saying the fault was caught by it would credit the
        // corpus with a judgement nothing made.
        if (fs.existsSync(report)) red.push(...JSON.parse(fs.readFileSync(report, 'utf8')).results
          .filter((result) => !result.ok && !result.quarantined && !cleanBehaviour.has(result.id))
          .map((result) => result.id))
        // The installation half's failed checks are judgements too (D92): one
        // stand-in lane answers both kinds, and the corpus reads both reports.
        if (fs.existsSync(installation)) red.push(...(JSON.parse(fs.readFileSync(installation, 'utf8')).failedChecks ?? [])
          .filter((label) => !cleanBehaviour.has(`installation/${label}`))
          .map((label) => `installation/${label}`))
        // A lane that reported nothing judged nothing: say so instead of a MISS
        // that looks like a spec gap.
        if (!fs.existsSync(report) && !fs.existsSync(installation)) {
          console.log(`  ${fault.id}: the stand-in lane reported nothing (exit ${lane.code})`)
          for (const line of lane.output.split('\n').slice(-6)) console.log(`    ${line}`)
        }
      }
    }
    // A spec file that no longer loads — or a build whose type check fails over the
    // declared surface or a spec — is red because the surface the specs import
    // moved, not because an assertion saw the defect; a build check refusing the
    // product's own sources is the static layer's catch. Each is reported apart.
    const surfaceBroke = (entry) => entry.endsWith('(did not load)') || entry.startsWith('(the lane') || (entry.startsWith('build (') && /(?:pure|mechanisms)\.ts|packages[\\/]testing[\\/]specs/.test(entry))
    const asserted = red.filter((entry) => !surfaceBroke(entry) && !entry.startsWith('build ('))
    const built = red.filter((entry) => entry.startsWith('build (') && !surfaceBroke(entry))
    const how = asserted.length > 0 ? 'assertion' : built.length > 0 ? 'build' : red.length > 0 ? 'load' : 'none'
    // Only an assertion counts as caught: a fault that merely stops a spec loading,
    // or trips a build check, exercised no judgement about the reader's page, and
    // counting it would let the corpus look effective while nothing is asserted.
    return { id: fault.id, applied: true, caught: asserted.length > 0, how, red }
  } finally {
    restoreFiles(dir, touched, before)
  }
}

function main() {
  const asked = request()
  const corpus = JSON.parse(fs.readFileSync(CORPUS, 'utf8')).faults
  const chosen = asked.fault.length === 0 ? corpus : corpus.filter((fault) => asked.fault.includes(fault.id))
  if (chosen.length === 0) bad('the selection holds no fault')
  fs.mkdirSync(OUT, { recursive: true })
  // One directory per run: a copy a scanner still holds open cannot block the next run.
  const dir = path.join(OUT, `copy-new-${process.pid}`)
  // A clean run first: a lane already red on the untouched copy would count every fault as caught.
  scratchCopy(dir)
  const reaches = chosen.map((fault) => reach(fs.readFileSync(path.join(import.meta.dirname, 'faults', fault.patch), 'utf8')))
  const needsVitest = reaches.some((item) => item.vitestNeeded)
  const needsBrowser = reaches.some((item) => item.browserHalf)
  const needsHost = reaches.some((item) => item.hostHalf)
  if (needsVitest) {
    const clean = run(dir, VITEST, ['run', '--reporter=json', `--outputFile=${runsPath(dir, 'faults-vitest.json')}`])
    const cleanRed = vitestRed(dir, runsPath(dir, 'faults-vitest.json'))
    if (clean.code !== 0 || cleanRed.length > 0) bad(`the suite is red before any fault: ${cleanRed.slice(0, 5).join(' | ')}`)
  }
  // The stand-in lane gets the same clean reading where a fault reaches it: a
  // test red on the untouched copy is red for its own reason. Both halves run,
  // so installation checks and behaviour specs are baselined alike.
  const cleanBehaviour = new Set()
  if (needsBrowser || needsHost) {
    const build = run(dir, 'scripts/build/build.mjs', [])
    if (build.code !== 0) bad('the build is red before any fault; the stand-in lane cannot be read')
    run(dir, 'packages/testing/stand-in.mjs', needsBrowser ? [...BEHAVIOUR_JOBS] : ['--host'])
    const report = runsPath(dir, 'behaviour', 'report.json')
    if (fs.existsSync(report)) {
      for (const result of JSON.parse(fs.readFileSync(report, 'utf8')).results) {
        if (!result.ok && !result.quarantined) cleanBehaviour.add(result.id)
      }
    }
    const installation = runsPath(dir, 'stand-in', 'report.json')
    if (fs.existsSync(installation)) {
      for (const label of JSON.parse(fs.readFileSync(installation, 'utf8')).failedChecks ?? []) cleanBehaviour.add(`installation/${label}`)
    }
    if (cleanBehaviour.size > 0) console.log(`  clean stand-in failures, not credited to any fault: ${[...cleanBehaviour].join(' | ')}`)
  }
  const results = []
  for (const fault of chosen) {
    const result = judge(dir, fault, cleanBehaviour)
    results.push({ ...result, from: fault.from, defect: fault.defect })
    const kind = { load: ', only by specs that no longer load', build: ', by a build check' }[result.how] ?? ''
    console.log(`  ${!result.applied ? 'skip' : result.caught ? 'red ' : 'MISS'} ${fault.id}${result.applied ? ` — ${result.red.length} red${kind}` : ` — ${result.note}`}`)
    for (const id of result.red.slice(0, 6)) console.log(`         ${id}`)
  }
  if (!asked.keep) removeCopy(dir)
  const notApplied = results.filter((result) => !result.applied)
  const appliedResults = results.filter((result) => result.applied)
  const caught = appliedResults.filter((result) => result.caught).length
  const byLoad = appliedResults.filter((result) => result.how === 'load').length
  const byBuild = appliedResults.filter((result) => result.how === 'build').length
  // A run over part of the corpus files its own report, beside the whole one.
  const file = path.join(OUT, `report-new${asked.fault.length > 0 ? '-part' : ''}.json`)
  fs.writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), suite: 'new', results }, null, 2)}\n`)
  console.log(`\nfaults: caught ${caught} of ${appliedResults.length} faults by an assertion — ${byBuild} only by a build check, ${byLoad} only by specs that no longer load (${notApplied.length} did not apply); report in ${path.relative(ROOT, file).replace(/\\/g, '/')}`)
  // A fault that no longer applies has left the corpus: that is reported and
  // fails the run, so the corpus cannot quietly shrink to nothing.
  if (notApplied.length > 0) {
    console.error(`faults: ${notApplied.length} fault(s) did not apply: ${notApplied.map((result) => result.id).join(', ')} — take them out of packages/testing/faults/corpus.json or bring the patch up to the tree`)
    return 1
  }
  // A run over part of the corpus answers per fault: each has to be caught by an
  // assertion. A whole run answers against the record, which only rises.
  if (asked.fault.length > 0) return caught === appliedResults.length ? 0 : 1
  const floor = JSON.parse(fs.readFileSync(RECORD, 'utf8')).new
  if (caught < floor) {
    console.error(`faults: caught ${caught} faults by an assertion, below the ${floor} packages/testing/faults/expected.json records — a spec that used to turn red on a fault no longer does`)
    return 1
  }
  if (caught > floor) console.log(`faults: ${caught} faults caught by an assertion, past the ${floor} on record — write "new": ${caught} into packages/testing/faults/expected.json`)
  const uncaught = appliedResults.filter((result) => !result.caught)
  if (uncaught.length > 0) {
    console.log(`faults: ${uncaught.length} fault(s) no assertion catches yet: ${uncaught.map((result) => result.id).join(', ')} — each is a spec the corpus still has to prove`)
  }
  return 0
}

process.exit(main())
