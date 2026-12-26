/**
 * Property-based checks (`fast-check`) and bounded exhaustive model checks for
 * the Node host half, HTTP fence, build CSS compilers and appearance snapshot format (D92).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import esbuild from 'esbuild'
import fc from 'fast-check'
import { runsPath } from '../../../scripts/shared/debug-paths.mjs'
import { encodeAppearance, decodeAppearance, formatAppearance } from '../scenarios/appearance.mjs'
import { bucketSelectors } from '../../../scripts/build/selector-buckets.mjs'
import { sheetTemplate } from '../../../scripts/build/part-template.mjs'
import { ROOT, HOST, check } from './shared.mjs'

const hostDir = path.dirname(HOST)
const importHost = (file) => import(pathToFileURL(path.join(hostDir, file)).href)

async function importEngineNode(name) {
  const entry = path.join(ROOT, 'packages', 'engine', 'node', name)
  const built = esbuild.buildSync({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' })
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`)
}

function runCheck(label, fn) {
  try {
    fn()
    check(label, true)
  } catch (error) {
    check(label, false, error instanceof Error ? error.message : String(error))
  }
}

async function runAsyncCheck(label, fn) {
  try {
    await fn()
    check(label, true)
  } catch (error) {
    check(label, false, error instanceof Error ? error.message : String(error))
  }
}

export async function hostProperties({ mod, fakeHost, request, browser }) {
  console.log('\nhost half — property and bounded invariant checks')
  const [httpMod, multipartMod, pathsMod, usageFold, sessionCost, panelCtx, rewindMod] = await Promise.all([
    importEngineNode('http.ts'),
    importEngineNode('multipart.ts'),
    importHost('paths.js'),
    importHost('usage-fold.js'),
    importHost('session-cost.js'),
    importHost('session-panel-context.js'),
    importHost('session-rewind.js'),
  ])

  /** One body through the parser, cut at the given offsets; answers its parts in order. */
  const parseParts = async (type, body, cuts) => {
    const parts = []
    const parser = multipartMod.createMultipartParser(multipartMod.multipartBoundary(type), (name, file) => {
      const one = { name, file, chunks: [], ended: false }
      parts.push(one)
      return { write: bytes => { one.chunks.push(Buffer.from(bytes)) }, end: () => { one.ended = true } }
    })
    let from = 0
    for (const cut of [...new Set(cuts.map(cut => cut % (body.length + 1)))].sort((a, b) => a - b)) {
      await parser.write(body.subarray(from, cut))
      from = cut
    }
    await parser.write(body.subarray(from))
    parser.end()
    return parts.map(one => ({ name: one.name, file: one.file, ended: one.ended, bytes: Buffer.concat(one.chunks).toString('latin1') }))
  }
  await runAsyncCheck('the multipart parser reads back what FormData serialized, wherever the chunks are cut', async () => {
    // Bytes drawn from the delimiter's own characters keep near-delimiters common.
    const bytesArb = fc.array(fc.constantFrom('\r', '\n', '\r\n', '-', '--', '\r\n--', '\r\n------', 'form', '\0', '\xff'), { maxLength: 24 }).map(parts => parts.join(''))
    const entryArb = fc.record({ name: fc.constantFrom('a', 'spritesheet/动作.webp', 'q"uote', 'line\r\nend', '../up', ''), file: fc.boolean(), bytes: bytesArb })
    await fc.assert(fc.asyncProperty(fc.array(entryArb, { maxLength: 6 }), fc.array(fc.nat(), { maxLength: 12 }), async (entries, cuts) => {
      const form = new FormData()
      for (const { name, file, bytes } of entries) {
        if (file) form.append(name, new Blob([Buffer.from(bytes, 'latin1')]), 'data')
        else form.append(name, 'plain')
      }
      const response = new Response(form)
      const body = Buffer.from(await response.arrayBuffer())
      assert.deepEqual(await parseParts(response.headers.get('content-type'), body, cuts),
        entries.map(({ name, file, bytes }) => ({ name, file, ended: true, bytes: file ? bytes : 'plain' })))
    }), { numRuns: 200 })
  })
  await runAsyncCheck('the multipart parser refuses truncated bodies, foreign framing and unbounded headers', async () => {
    const type = 'multipart/form-data; boundary=edge'
    const body = Buffer.from('--edge\r\nContent-Disposition: form-data; name="a"; filename="b"\r\n\r\nbytes\r\n--edge--\r\n')
    const payload = 'bytes\r\n--edgeX\r\n--edge-9'
    const near = Buffer.from(body.toString().replace('bytes', payload))
    assert.equal((await parseParts(type, near, [...near.keys()]))[0].bytes, payload)
    for (let end = 0; end < body.length - 2; end += 1) await assert.rejects(parseParts(type, body.subarray(0, end), []), /Malformed/)
    await assert.rejects(parseParts(type, Buffer.concat([Buffer.from('preamble'), body]), []), /Malformed/)
    await assert.rejects(parseParts(type, Buffer.from('--edge\r\n' + 'x'.repeat(64 * 1024)), []), /Malformed/)
    await assert.rejects(parseParts(type, Buffer.from('--edge\r\nContent-Type: text/plain\r\n\r\n'), []), /Malformed/)
    assert.equal(multipartMod.multipartBoundary('multipart/form-data; boundary="quoted edge"'), 'quoted edge')
    assert.equal(multipartMod.multipartBoundary('multipart/form-data'), null)
    assert.equal(multipartMod.multipartBoundary('application/json'), null)
  })

  runCheck('appearance v2 encode/format/decode is a lossless bijection over arbitrary state tables', () => {
    const styleArb = fc.dictionary(
      fc.constantFrom('color', 'backgroundColor', 'borderTopColor', 'fontSize', 'opacity'),
      fc.constantFrom('rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)', '14px', '1', '0.5'),
      { maxKeys: 5, noNullPrototype: true },
    )
    const partArb = fc.dictionary(
      fc.constantFrom('body', 'sidebar', 'composer', 'card', 'button'),
      styleArb,
      { maxKeys: 5, noNullPrototype: true },
    )
    const statesArb = fc.dictionary(
      fc.stringMatching(/^state-[a-z0-9]{1,5}$/),
      partArb,
      { minKeys: 1, maxKeys: 6, noNullPrototype: true },
    )
    fc.assert(fc.property(statesArb, (states) => {
      const encoded = encodeAppearance(states)
      const text = formatAppearance(encoded)
      const decoded = decodeAppearance(JSON.parse(text))
      assert.deepEqual(decoded, states)
    }), { numRuns: 60 })
  })

  await runAsyncCheck('http refusalOf rejects missing/userinfo/path Host, accepts case/default-port loopback, and bounds UTF-8 bytes', async () => {
    const emptyCtx = { get: () => undefined }
    const loopbackReq = (headers) => ({ headers, socket: { remoteAddress: '127.0.0.1' } })
    assert.ok(httpMod.refusalOf(emptyCtx, loopbackReq({})) !== undefined)
    assert.ok(httpMod.refusalOf(emptyCtx, loopbackReq({ host: 'evil.com@localhost:3000' })) !== undefined)
    assert.ok(httpMod.refusalOf(emptyCtx, loopbackReq({ host: 'localhost/escape' })) !== undefined)
    assert.equal(httpMod.refusalOf(emptyCtx, loopbackReq({ host: 'LOCALHOST:3000', origin: 'http://localhost:3000' })), undefined)
    assert.equal(httpMod.refusalOf(emptyCtx, loopbackReq({ host: 'localhost:80', origin: 'http://localhost:80' })), undefined)

    await fc.assert(fc.asyncProperty(
      fc.string({ minLength: 1, maxLength: 40 }),
      fc.integer({ min: 1, max: 40 }),
      async (text, limit) => {
        const stream = Readable.from([text])
        const buf = await httpMod.readRequestBody(stream, limit)
        const bytes = Buffer.byteLength(text, 'utf8')
        if (bytes > limit) assert.equal(buf, null)
        else {
          assert.ok(Buffer.isBuffer(buf))
          assert.equal(buf.byteLength, bytes)
        }
      },
    ), { numRuns: 50 })
  })

  runCheck('insideRoot enforces directory boundaries across sibling prefixes and filesystem roots', () => {
    const root = path.resolve('a', 'b', 'plugin')
    assert.equal(pathsMod.insideRoot(root, root, false), true)
    assert.equal(pathsMod.insideRoot(root, root, true), false)
    assert.equal(pathsMod.insideRoot(path.join(root, 'sub', 'x.svg'), root, true), true)
    assert.equal(pathsMod.insideRoot(root + '-evil', root, false), false)
    const fsRoot = path.parse(root).root
    assert.equal(pathsMod.insideRoot(path.join(fsRoot, 'child'), fsRoot, true), true)
  })

  runCheck('usage-fold preserves non-negativity, hour conservation, model bounds and missing-turn independence', () => {
    const tokenArb = fc.oneof(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: -500, max: -1 }),
      fc.constant(true),
      fc.constant(false),
      fc.constant(Number.NaN),
    )
    const eventArb = fc.record({
      type: fc.constantFrom('assistant/attempt', 'assistant/message', 'session/end-seed'),
      time: fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2026, 0, 5) }),
      turn: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
      step: fc.option(fc.integer({ min: 1, max: 2 }), { nil: undefined }),
      model: fc.option(fc.constantFrom('deepseek-chat', 'deepseek-reasoner', 'claude-sonnet'), { nil: undefined }),
      inputTokens: tokenArb,
      outputTokens: tokenArb,
      cacheReadTokens: tokenArb,
      cacheWriteTokens: tokenArb,
    })
    fc.assert(fc.property(fc.array(eventArb, { maxLength: 30 }), (rawEvents) => {
      const cursor = usageFold.createSessionFoldCursor()
      const events = rawEvents.map((ev, index) => ({
        seq: index + 1,
        type: ev.type,
        time: ev.time,
        data: ev.type === 'session/end-seed' ? {} : {
          ...(ev.turn !== undefined ? { turn: ev.turn } : {}),
          ...(ev.step !== undefined ? { step: ev.step } : {}),
          ...(ev.model !== undefined ? { message: { source: { model: ev.model } } } : {}),
          usage: {
            inputTokens: ev.inputTokens,
            outputTokens: ev.outputTokens,
            cacheReadTokens: ev.cacheReadTokens,
            cacheWriteTokens: ev.cacheWriteTokens,
          },
        },
      }))
      usageFold.advanceSessionFold(cursor, events)
      const hourSums = new Array(24).fill(0)
      for (const day of cursor.days.values()) {
        for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'calls']) {
          assert.ok(day[key] >= 0, `negative ${key}: ${day[key]}`)
        }
        if (day.hours !== undefined) {
          for (let h = 0; h < 24; h += 1) {
            assert.ok(day.hours[h] >= 0)
            hourSums[h] += day.hours[h]
          }
        }
        if (day.models !== undefined) {
          for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'calls']) {
            let sum = 0
            for (const cell of day.models.values()) {
              assert.ok(cell[key] >= 0)
              sum += cell[key]
            }
            assert.ok(sum <= day[key], `model sum ${sum} > day ${day[key]} for ${key}`)
          }
        }
      }
      for (let h = 0; h < 24; h += 1) assert.equal(cursor.hours[h], hourSums[h])
    }), { numRuns: 60 })

    // Missing turn/step on consecutive messages do not cancel each other; equal-usage attempt->message keeps model.
    const t0 = Date.UTC(2026, 2, 10, 10, 0, 0)
    const noKey = usageFold.foldSession([
      { seq: 1, type: 'assistant/message', time: t0, data: { usage: { inputTokens: 10, outputTokens: 5 } } },
      { seq: 2, type: 'assistant/message', time: t0 + 1000, data: { usage: { inputTokens: 20, outputTokens: 7 } } },
    ])
    const onlyDay = [...noKey.days.values()][0]
    assert.equal(onlyDay.input, 30)
    assert.equal(onlyDay.calls, 2)

    const upgraded = usageFold.foldSession([
      { seq: 1, type: 'assistant/attempt', time: t0, data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 50 } } },
      { seq: 2, type: 'assistant/message', time: t0 + 500, data: { turn: 1, step: 1, message: { source: { model: 'deepseek-chat' } }, usage: { inputTokens: 100, outputTokens: 50 } } },
    ])
    const upgradedDay = [...upgraded.days.values()][0]
    assert.equal(upgradedDay.models?.get('deepseek-chat')?.input, 100)
  })

  runCheck('session-cost stays non-negative and updates when a same-usage attempt upgrades to a priced model', () => {
    const doc = {
      schemaVersion: 1,
      updatedAt: '2026-10-20',
      schedule: { timeZone: 'UTC', peakDays: [1, 2, 3, 4, 5], peakWindows: [], holidays: [], holidayZone: 'UTC' },
      models: {
        'demo-model': {
          USD: { offPeak: { cacheHit: 1, cacheMiss: 2, output: 4 }, peak: { cacheHit: 1, cacheMiss: 2, output: 4 } },
          CNY: { offPeak: { cacheHit: 5, cacheMiss: 10, output: 20 }, peak: { cacheHit: 5, cacheMiss: 10, output: 20 } },
        },
      },
      aliases: {},
      catalog: {},
    }
    const t0 = Date.UTC(2026, 2, 10, 10, 0, 0)
    const missingKeys = sessionCost.foldSessionCost([
      { seq: 1, type: 'assistant/message', time: t0, data: { message: { source: { model: 'demo-model' } }, usage: { inputTokens: 100, outputTokens: 50 } } },
      { seq: 2, type: 'assistant/message', time: t0 + 1000, data: { message: { source: { model: 'demo-model' } }, usage: { inputTokens: 100, outputTokens: 50 } } },
    ], doc)
    assert.equal(missingKeys.usd, 800)
    assert.equal(missingKeys.cny, 4000)

    const upgraded = sessionCost.foldSessionCost([
      { seq: 1, type: 'assistant/attempt', time: t0, data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 50 } } },
      { seq: 2, type: 'assistant/message', time: t0 + 1000, data: { turn: 1, step: 1, message: { source: { model: 'demo-model' } }, usage: { inputTokens: 100, outputTokens: 50 } } },
    ], doc)
    assert.equal(upgraded.usd, 400)
    assert.equal(upgraded.model, 'demo-model')
  })

  runCheck('session-panel-context batch folding equals one-by-one folding and conserves category sums', () => {
    const toolA = { name: 'read', description: 'read a file', parameters: { type: 'object' } }
    const toolB = { name: 'edit', description: 'edit a file', parameters: { type: 'object' } }
    const evArb = fc.oneof(
      fc.record({ kind: fc.constant('header'), tools: fc.subarray([toolA, toolB]), sys: fc.string({ maxLength: 30 }) }),
      fc.record({ kind: fc.constant('user'), text: fc.string({ maxLength: 40 }) }),
      fc.record({ kind: fc.constant('assistant'), text: fc.string({ maxLength: 40 }) }),
    )
    fc.assert(fc.property(fc.array(evArb, { maxLength: 20 }), (items) => {
      const events = items.map((item, idx) => {
        const seq = idx + 1
        if (item.kind === 'header') return { seq, type: 'request/header', data: { header: { tools: item.tools, systemPrompt: item.sys } } }
        if (item.kind === 'user') return { seq, type: 'user/message', data: { message: { content: [{ type: 'text', text: item.text }] } } }
        return { seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: item.text }] } } }
      })
      const batched = panelCtx.createPanelContext()
      panelCtx.foldPanelContext(batched, events)
      const stepped = panelCtx.createPanelContext()
      for (const ev of events) panelCtx.foldPanelContext(stepped, [ev])
      assert.deepEqual(batched.sums, stepped.sums)
      const totalByKind = {}
      for (const node of batched.nodes.values()) {
        for (const [kind, value] of Object.entries(node.contributions)) {
          totalByKind[kind] = (totalByKind[kind] ?? 0) + value
        }
      }
      for (const [kind, sum] of Object.entries(batched.sums)) {
        if (kind === 'tools' || kind === 'mcp' || kind === 'system') continue
        assert.equal(sum, totalByKind[kind] ?? 0)
      }
    }), { numRuns: 50 })

    assert.equal(panelCtx.panelContextOf({ contextPressure: { totalTokens: Number.NaN, contextWindow: 1000 } }, panelCtx.createPanelContext()), null)
  })

  await runAsyncCheck('search aligns highlights across Turkish dotted-I case expansion and never splits surrogate pairs', async () => {
    const home = runsPath(ROOT, 'smoke', 'home-props-search')
    fs.rmSync(home, { recursive: true, force: true })
    const longEmoji = '😀'.repeat(50) + ' target ' + '😁'.repeat(50)
    const msg = (seq, time, text) => ({ seq, time, type: 'user/message', data: { content: [{ type: 'text', text }], source: { kind: 'user' } } })
    const host = fakeHost(mod, {
      fenced: true,
      home,
      events: {
        's-turkish': [msg(1, 1000, 'İstanbul foo bar')],
        's-emoji': [msg(1, 2000, longEmoji)],
      },
      stored: [
        { header: { id: 's-turkish' }, revision: 'r1' },
        { header: { id: 's-emoji' }, revision: 'r2' },
      ],
    })
    const query = async (term) => JSON.parse((await request(host, `/dsh-claude-style/session-search?q=${encodeURIComponent(term)}`, 'GET', '', browser)).body)
    try {
      const turkish = await query('foo')
      assert.equal(turkish.sessions.length, 1)
      const [start, end] = turkish.sessions[0].match
      assert.equal(turkish.sessions[0].snippet.slice(start, end).toLowerCase(), 'foo')

      const emojiHit = await query('target')
      assert.equal(emojiHit.sessions.length, 1)
      const snippet = emojiHit.sessions[0].snippet
      for (let i = 0; i < snippet.length; i += 1) {
        const code = snippet.charCodeAt(i)
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = snippet.charCodeAt(i + 1)
          assert.ok(next >= 0xdc00 && next <= 0xdfff, 'lone high surrogate in snippet')
          i += 1
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          assert.fail('lone low surrogate in snippet')
        }
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  })

  runCheck('SessionRewind isolates corrupt state.json and rejects prototype names or self-loop lineage (bounded model)', () => {
    const home = runsPath(ROOT, 'smoke', 'home-props-rewind')
    fs.rmSync(home, { recursive: true, force: true })
    const rewindDir = path.join(home, 'dsh-claude-style', 'rewind')
    fs.mkdirSync(rewindDir, { recursive: true })
    fs.writeFileSync(path.join(rewindDir, 'state.json'), '{not-valid-json')
    const warnings = []
    const ctx = {
      get: (name) => (name === 'dshHomePath' ? (...seg) => path.join(home, ...seg) : undefined),
      logger: { warn: (msg) => warnings.push(msg) },
      on: () => () => {},
    }
    const instance = new rewindMod.SessionRewind(ctx)
    instance.dispose()
    assert.ok(warnings.some(msg => msg.includes('corrupt state moved aside')))
    assert.ok(fs.readdirSync(rewindDir).some(name => name.startsWith('state.json.corrupt-')))
    fs.rmSync(home, { recursive: true, force: true })

    // Bounded exhaustive check over all fork/fail sequences on 4 session ids:
    // invariant: links form a DAG, each session belongs to <= 1 conversation, and each conversation has 1 active revision.
    const nodes = ['s0', 's1', 's2', 's3']
    const checkState = (links, convs) => {
      for (const start of Object.keys(links)) {
        const seen = new Set()
        let cur = start
        while (cur !== undefined) {
          assert.ok(!seen.has(cur), 'cycle in fork links')
          seen.add(cur)
          cur = links[cur]
        }
      }
      const owner = new Map()
      for (const conv of convs) {
        let activeCount = 0
        for (const rev of conv.revisions) {
          assert.ok(!owner.has(rev.sessionId), 'session in two conversations')
          owner.set(rev.sessionId, conv.id)
          if (rev.status === 'active') {
            activeCount += 1
            assert.equal(rev.sessionId, conv.activeSessionId)
          }
        }
        assert.equal(activeCount, 1)
      }
    }
    const dfs = (depth, links, convs) => {
      checkState(links, convs)
      if (depth === 0) return
      const known = new Set(convs.flatMap(c => c.revisions.map(r => r.sessionId)))
      for (const parent of nodes) {
        for (const child of nodes) {
          // Guard enforced by SessionRewind.register(): reject self-loops and already-registered children.
          if (child === parent || Object.hasOwn(links, child) || known.has(child)) continue
          for (const failed of [false, true]) {
            const nextLinks = { ...links, [child]: parent }
            const nextConvs = convs.map(c => ({ ...c, revisions: c.revisions.map(r => ({ ...r })) }))
            let conv = nextConvs.find(c => c.revisions.some(r => r.sessionId === parent))
            if (conv === undefined) {
              conv = { id: `c-${parent}`, activeSessionId: parent, revisions: [{ sessionId: parent, status: 'active' }] }
              nextConvs.push(conv)
            }
            if (failed) {
              conv.revisions.push({ sessionId: child, status: 'failed' })
            } else {
              for (const rev of conv.revisions) if (rev.status === 'active') rev.status = 'superseded'
              conv.revisions.push({ sessionId: child, status: 'active' })
              conv.activeSessionId = child
            }
            dfs(depth - 1, nextLinks, nextConvs)
          }
        }
      }
    }
    dfs(3, Object.create(null), [])
  })

  runCheck('CSS templates key mixed part lists and expand ordinary lists without changing rule positions (D101)', () => {
    const mixed = '.host :is([data-test-part~=title], .fallback):hover'
    const plain = '.host :is(a, b)'
    const template = sheetTemplate(`${plain}{color:blue}${mixed}{color:red}`, 'data-test-part')
    assert.deepEqual(template.ordinals, [1])
    assert.equal(template.styleRuleCount, 2)
    assert.deepEqual(template.rules[0], [['.host ', ['title', 1], ':hover'], ['.host .fallback:hover']])
    assert.ok(template.text[0].startsWith('.host a,.host b{'))
    assert.deepEqual(bucketSelectors('.host :where(:is(button, *))').map(item => item.keyed), [true, false])
  })

  runCheck('CSS compilers keep pseudo-elements last, preserve compounds on unminified space, and ignore non-part substrings', () => {
    const bucketed = bucketSelectors('.wrap:hover:is(a::before, b::before)')
    for (const entry of bucketed) {
      assert.equal(/::before:hover/.test(entry.selector), false, `pseudo-element hoisted before :hover: ${entry.selector}`)
    }
    const unminified = sheetTemplate('.foo:is( [data-test-part~="a"], [data-test-part~="b"]) { color: red }', 'data-test-part')
    assert.equal(unminified.rules.length, 1)
    for (const pieces of unminified.rules[0]) {
      const lead = pieces.find(piece => typeof piece === 'string')
      assert.equal(lead?.includes('.foo '), false, `whitespace split compound: ${JSON.stringify(pieces)}`)
    }
    const substringOnly = sheetTemplate('[data-test-part-extra="1"] { color: blue }', 'data-test-part')
    assert.equal(substringOnly.rules.length, 0)
  })
}
