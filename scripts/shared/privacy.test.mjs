import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SWEEP_JS, assertClean, sanitizePage } from './privacy.mjs'

test('assertClean accepts sanitized visible text', () => {
  assert.doesNotThrow(() => {
    assertClean('Ada\ndemo-project\nFix flaky onboarding test\nBalance hidden')
  })
})

test('assertClean reports matched categories and counts without echoing sensitive text or page body', () => {
  const username = 'Nwflower'
  const drivePath = 'C:\\Users\\Alice\\secret-workspace\\notes.txt'
  const secondPath = 'D:/private/report.pdf'
  const balance = '\u00a5128.50'
  const surrounding = 'UNRELATED_PRIVATE_TRANSCRIPT_BODY_MARKER'
  const pageText = `Account: ${username}\nWorkspace: ${drivePath} and ${secondPath}\nQuota: ${balance}\n${surrounding}`

  let caughtError = null
  try {
    assertClean(pageText)
  } catch (error) {
    caughtError = error
  }
  assert.ok(caughtError instanceof Error)
  assert.match(caughtError.message, /username \(1\)/)
  assert.match(caughtError.message, /drive-path \(2\)/)
  assert.match(caughtError.message, /balance \(1\)/)
  assert.match(caughtError.message, /raw text redacted/)

  for (const forbidden of [username, drivePath, secondPath, 'Alice', balance, '128.50', surrounding]) {
    assert.equal(caughtError.message.includes(forbidden), false, `error message leaked "${forbidden}"`)
  }
})

test('assertClean reports single-category leaks with exact counts and no raw echo', () => {
  const secretPath = 'E:\\Confidential\\Payroll\\2026.csv'
  assert.throws(
    () => assertClean(`Open file ${secretPath}`),
    (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /drive-path \(1\)/)
      assert.equal(error.message.includes('username'), false)
      assert.equal(error.message.includes('balance'), false)
      assert.equal(error.message.includes('Confidential'), false)
      assert.equal(error.message.includes('Payroll'), false)
      return true
    },
  )
})

test('sanitizePage fails with redacted error when sensitive text survives retries', async () => {
  const leakedText = 'Persistent header Nwflower \u00a599.00 C:\\Secret\\Dir'
  const run = async (expression) => {
    if (expression === 'document.body.innerText') return leakedText
    if (expression === SWEEP_JS) return ['username+drive-path+balance']
    if (expression.startsWith('new Promise')) return undefined
    return 0
  }

  await assert.rejects(
    () => sanitizePage(run),
    (error) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /username \(1\)/)
      assert.match(error.message, /drive-path \(1\)/)
      assert.match(error.message, /balance \(1\)/)
      for (const forbidden of ['Nwflower', '99.00', 'Secret', 'Persistent header']) {
        assert.equal(error.message.includes(forbidden), false, `error message leaked "${forbidden}"`)
      }
      return true
    },
  )
})
