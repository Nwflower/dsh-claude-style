import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { checkLanguageRules } from './language-rules.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

function scan(t, sources, nestedAllowance) {
  fs.mkdirSync(path.join(ROOT, '.debug', 'tmp'), { recursive: true })
  const directory = fs.mkdtempSync(path.join(ROOT, '.debug', 'tmp', 'language-rules-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const files = []
  for (const [name, text] of Object.entries(sources)) {
    const file = path.join(directory, name)
    fs.writeFileSync(file, text)
    files.push(file)
  }
  const allowance = nestedAllowance === undefined
    ? undefined
    : Object.fromEntries(Object.entries(nestedAllowance).map(([name, count]) => [
        path.relative(ROOT, path.join(directory, name)).replaceAll('\\', '/'),
        count,
      ]))
  return checkLanguageRules(ROOT, files, allowance)
}

test('nested conditional expressions are reported in TypeScript and JavaScript', (t) => {
  const problems = scan(t, {
    'nested.ts': [
      'const alternative = first ? one : second ? two : three',
      'const condition = (first ? one : two) ? three : four',
      'const expression = first ? (second ? one : two) + 1 : three',
    ].join('\n'),
    'nested.mjs': 'const nested = first ? one : second ? two : three\n',
  })
  assert.equal(problems.length, 4)
  assert.ok(problems.every((problem) => problem.endsWith('nested ternary expression; use if/else or extract a helper function')))
  assert.ok(problems.some((problem) => /nested\.mjs:1:\d+:/.test(problem)))
  assert.ok(problems.some((problem) => /nested\.ts:2:\d+:/.test(problem)))
  assert.ok(problems.some((problem) => /nested\.ts:3:\d+:/.test(problem)))
})

test('a single conditional expression and handled errors pass', (t) => {
  const problems = scan(t, {
    'allowed.ts': [
      "const label: Label<Value> = ready ? 'yes' : 'no'",
      "type Label<T> = T extends string ? 'text' : 'other'",
      'try { run() } catch (error) { report(error) }',
      "try { run() } catch (error) { throw new Error('failed to run', { cause: error }) }",
      'const text = "first ? one : second ? two : three; try {} catch {}"',
    ].join('\n'),
  })
  assert.deepEqual(problems, [])
})

test('only empty catch blocks without an explanatory comment fail', (t) => {
  const problems = scan(t, {
    'empty.ts': [
      'try { run() } catch {}',
      'try { run() } catch (error) { ; }',
      'try { run() } catch {} // the cleanup is best effort',
      'try { run() } catch { /* optional cleanup is best effort */ }',
      'try { run() } catch (error) { /* report the failure instead */ throw error }',
    ].join('\n'),
  })
  assert.equal(problems.length, 3)
  assert.ok(problems.every((problem) => problem.includes('empty catch block hides the failure')))
  for (const line of [1, 2, 3]) assert.ok(problems.some((problem) => new RegExp(`empty\\.ts:${line}:\\d+:`).test(problem)))
})

test('the nested ternary ledger allows recorded counts and reports drift', (t) => {
  const sources = { 'nested.ts': 'const nested = first ? one : second ? two : three\n' }
  assert.deepEqual(scan(t, sources, { 'nested.ts': 1 }), [])
  const added = scan(t, sources, {})
  assert.equal(added.length, 1)
  assert.match(added[0], /nested\.ts: 1 nested ternary expressions, past its recorded 0 in packages\/testing\/data\/nested-ternaries\.json/)
  const lower = scan(t, sources, { 'nested.ts': 2 })
  assert.equal(lower.length, 1)
  assert.match(lower[0], /nested-ternaries\.json: .*nested\.ts now has 1 nested ternary expressions, below its recorded 2/)
  const stale = scan(t, { 'allowed.ts': 'const label = ready ? yes : no\n' }, { 'allowed.ts': 0, 'missing.ts': 2 })
  assert.equal(stale.length, 1)
  assert.match(stale[0], /nested-ternaries\.json: .*missing\.ts records 2 nested ternary expressions, but the file is gone/)
})
