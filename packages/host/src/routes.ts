/**
 * The plugin's host routes: everything the browser half cannot reach itself.
 *
 * These are the surfaces D75 describes — the model copy document, the webfonts,
 * the OS user, the routed assets, session deletion, the usage
 * and search roll-ups, the peak rate catalog and the reader's brand images — each
 * registered on the host's web server under this plugin's route prefix. Every
 * route is registered on its own: one path the web server refuses is reported,
 * and the other routes still register.
 *
 * The paths are the shared contract (`@dsh-claude-style/contracts/routes`, D73):
 * the browser half addresses the same names.
 */
import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { MASCOT_PACK_PATH, PEAKRATE_PATH, PRICES_PATH, ROUTE_PREFIX, SESSION_COMPACT_PATH, SESSION_COST_PATH, SESSION_DELETE_PATH, SESSION_PANEL_PATH, SESSION_SEARCH_PATH, SOUND_PATH, USAGE_PATH, USERNAME_PATH, WEBFONTS_PATH } from '@dsh-claude-style/contracts/routes'
import { OPTIONAL_WEBFONTS } from '@dsh-claude-style/contracts/webfonts'
import { existsSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { brandRoutes } from './brand.js'
import { appearanceOverlayRoutes } from './appearance-overlays.js'
import { mascotRoutes } from './mascot-routes.js'
import type { DshContext, DshPeerScope, DshRequest, DshResponse, DshRoute, DshScope } from '@dsh-claude-style/engine/node/dsh'
import { harnessPath } from '@dsh-claude-style/engine/node/harness-home'
import { insideRoot, packageRoot, pluginPath } from './paths.js'
import { fenceRefused, methodRefused, readJsonBody, routeFailure, sendJson } from '@dsh-claude-style/engine/node/http'
import { clampSoundVolume, isSoundName, playSystemSound, soundCapability } from './sound.js'
import { createStaticFiles } from '@dsh-claude-style/engine/node/static-files'
import { createPeakRate } from './peakrate.js'
import { createPrices } from './prices.js'
import { QUERY_MAX, createSessionSearch } from './search.js'
import { billingRowsOf, createSessionCost } from './session-cost.js'
import { createSessionPanel } from './session-panel.js'
import { compactSession } from './session-compact.js'
import { SESSION_ID_RE, sessionDirectoryName } from './session-name.js'
import { sessionIsArchived, sessionIsLive, watchSessionHandles, type SessionWatch } from './session-disposal.js'
import type { HostWorkspaceRegistry } from './host-services.js'
import { createUsage, type UsageService } from './usage.js'
import type { HostConfigSource } from './session-rewind-config.js'
import { SessionRewind } from './session-rewind.js'
import { sessionRewindRoutes } from './session-rewind-routes.js'
import { HOME_SESSION_SCOPE_ACTIVE, HOME_SESSION_SCOPE_ALL, HOME_SESSION_SCOPE_WORKSPACE } from '@dsh-claude-style/contracts/prefs'

/** The copy document, built from `packages/client/data/model-descriptions.json` by scripts/build/build.mjs. */
const COPY_FILE = 'model-descriptions.json'

/** The custom price rows one ask carries: one `b` query parameter per row, plus the currency they are written in. */
const BILLING_ROWS_MAX = 32
const BILLING_ROW_MAX = 256

function readBillingRows(query: URLSearchParams) {
  const currency = query.get('cur')
  const rows = query.getAll('b').slice(0, BILLING_ROWS_MAX).filter(row => row.length <= BILLING_ROW_MAX)
  return billingRowsOf(rows, currency === 'CNY' || currency === 'USD' ? currency : null)
}

/**
 * Read one play request and play its cue. The body is the request's own
 * boundary, so a malformed or oversized one is answered 400 or 413 rather than
 * thrown at the server; an unavailable system player is a 409 the browser half
 * reads as "use your own synthesis" (D89).
 */
async function playSoundRequest(req: DshRequest, res: DshResponse) {
  const body = await readJsonBody(req, res, SOUND_BODY_MAX)
  if (!body.ok) return
  const parsed = body.value
  const request = parsed !== null && typeof parsed === 'object' ? parsed as { name?: unknown, volume?: unknown } : null
  if (request === null || !isSoundName(request.name)) {
    sendJson(res, 400, { ok: false, error: 'unknown sound' })
    return
  }
  if (soundCapability().playback !== 'system') {
    sendJson(res, 409, { ok: false, error: 'system playback unavailable' })
    return
  }
  await playSystemSound(request.name, clampSoundVolume(request.volume))
  sendJson(res, 200, { ok: true })
}
/**
 * Webfonts this plugin serves under `${ROUTE_PREFIX}/fonts/`, mapped to their
 * content type. The table is a whitelist: the filename is the whole request
 * contract, so no path outside the two directories below is reachable.
 *
 * A name is looked up in the user's own drop point first — the harness home's
 * `dsh-claude-style/fonts/` — and then in the package's `lib/fonts/` (D75). The
 * Anthropic faces are not in the npm package (copyright), so only a copy the user
 * dropped in answers them; a name neither directory holds is absent, and the
 * browser half registers no `@font-face` for a name this route does not report.
 */
const FONT_FILES = {
  'JetBrainsMonoVariable.woff2': 'font/woff2',
  'JetBrainsMonoItalicVariable.woff2': 'font/woff2',
  ...Object.fromEntries(OPTIONAL_WEBFONTS.map(face => [face.file, 'font/ttf'])),
  'InterVariable.woff2': 'font/woff2',
  'InterCyrillicVariable.woff2': 'font/woff2',
  'NotoSerifVariable.woff2': 'font/woff2',
  'NotoSerifCyrillicVariable.woff2': 'font/woff2',
  'ClaudeStylePixel.woff2': 'font/woff2',
}
/** The webfonts status route as the prefix handler sees it: its path without the registered prefix. */
const WEBFONTS_SUB = WEBFONTS_PATH.slice(ROUTE_PREFIX.length)
/** Largest deletion request body read; a real one carries one id. */
const DELETE_BODY_MAX = 4096
/** Largest play request body read; a real one carries a cue name and a gain. */
const SOUND_BODY_MAX = 1024

/**
 * Drop one id from the workspace registry's archive set, durably.
 *
 * The registry is read at request time because it mounts with the workspace domain
 * and can complete after this plugin. A host without one has no archive set to
 * update, while a failing unarchive propagates: the route answers 500, the row
 * stays, and the next delete retries.
 */
async function unarchiveSession(ctx: DshContext, sessionId: string) {
  const registry = ctx.get('workspaceRegistry') as HostWorkspaceRegistry | null | undefined
  if (typeof registry?.unarchiveSession !== 'function') return
  await registry.unarchiveSession(sessionId)
}

/**
 * Delete one stored session: the directory named by the id under one of the
 * sessions root's working-directory directories, and the id's entry in the
 * workspace registry's archive set.
 *
 * The id reaches the filesystem as the name the harness stores it under, never as
 * its own spelling, and only after the id check: the lookup is by exact name and
 * the resolved directory must stay inside the sessions root.
 *
 * The archive set can name a session whose directory is already gone. The miss
 * answers success too: the unarchive resolves without writing for an id it does
 * not hold, so the entry leaves the set and the row does not come back on the
 * next reload.
 *
 * A live session is refused. The one release path is an archived session with
 * no host-reported activity whose captured AgentHandle can be disposed: the
 * session-controller loses that handle when it resumes an archived conversation,
 * leaving the registry registration behind after the reader closes it. The
 * occupancy check runs again after the disposal await, so a concurrent resume
 * still observes the 409 path.
 */
async function deleteSession(ctx: DshContext, req: DshRequest, res: DshResponse, watch: SessionWatch, peer?: DshPeerScope) {
  if (fenceRefused(ctx, req, res, peer)) return
  const body = await readJsonBody(req, res, DELETE_BODY_MAX)
  if (!body.ok) return
  const request = body.value !== null && typeof body.value === 'object' ? body.value as { sessionId?: unknown } : null
  const sessionId = typeof request?.sessionId === 'string' ? request.sessionId : ''
  if (!SESSION_ID_RE.test(sessionId)) {
    sendJson(res, 400, { ok: false, error: 'invalid session id' })
    return
  }
  // The watch may be rebound to another AgentRegistry while the body was read.
  const disposal = watch.disposal
  // The id is looked up under the name the storage holds it under, never under
  // its own spelling: `:` and `@` in a plugin-generated id are escaped there.
  const storedName = sessionDirectoryName(sessionId)
  // Join an in-flight release before looking at liveness: its disposal may
  // already have removed the live Session while its promise is still pending.
  const priorRelease = await disposal.admitDeletion(ctx, sessionId)
  if (priorRelease === 'failed') {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  let usedArchivedRelease = priorRelease === 'released'
  if (priorRelease === 'none' && sessionIsLive(ctx, sessionId)) {
    if (!await disposal.releaseArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: 'session is open' })
      return
    }
    usedArchivedRelease = true
  }
  // The only release await is behind us. A concurrent resume of the same id
  // may have won it; answer that one with the protected 409 path, never release again here.
  if (sessionIsLive(ctx, sessionId)) {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  const root = resolve(harnessPath(ctx, 'sessions'))
  let dir = null
  // The root listing is the storage's own answer, so a failure there is a
  // fault and propagates to the route's 500 answer; a candidate that does not
  // exist is "not under this entry", and the scan moves past it.
  for (const entry of readdirSync(root)) {
    const candidate = join(root, entry, storedName)
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory() === true) {
      dir = candidate
      break
    }
  }
  if (dir === null) {
    await unarchiveSession(ctx, sessionId)
    sendJson(res, 200, { ok: true, ghost: true })
    return
  }
  // The comparison has to be between resolved paths: an entry inside the root
  // that is itself a symlink carries a recursive removal out of it, and
  // `resolve` only normalizes the spelling (D75).
  const realRoot = realpathSync(root)
  if (!insideRoot(realpathSync(dir), realRoot, true)) {
    sendJson(res, 403, { ok: false, error: 'session directory outside the sessions root' })
    return
  }
  // This is the final gate: no await follows it. An in-flight or failed
  // release, a live Session returned since the first gate, or the loss of the
  // archive authorization that admitted this request all forbid the removal.
  if (disposal.isDeletionBlocked(ctx, sessionId) || sessionIsLive(ctx, sessionId)
    || (usedArchivedRelease && !sessionIsArchived(ctx, sessionId))) {
    sendJson(res, 409, { ok: false, error: 'session is open' })
    return
  }
  // A storage fault propagates to the route's 500 answer, carrying the OS error.
  rmSync(dir, { recursive: true, force: true })
  await unarchiveSession(ctx, sessionId)
  sendJson(res, 200, { ok: true, ghost: false })
}

/**
 * Register the plugin's host routes.
 *
 * @param ctx - host plugin context.
 * @param scope - the inject scope that carries the `webServer` declaration, or
 *     `ctx` itself on a host whose context injects nothing.
 */
export function registerRoutes(ctx: DshContext, scope: DshScope, config?: HostConfigSource, sharedUsage?: UsageService) {
  // The built output and the bundled fonts hang off the plugin package's own
  // directory; the fonts a user drops in live under the harness home.
  const root = packageRoot()
  // The copy document is build output beside the client bundle in lib/.
  const file = join(root, 'lib', COPY_FILE)
  const fontsDir = join(root, 'lib', 'fonts')
  /** Where a user's own faces live; resolved per request, so a file added while the host runs is served. */
  const userFontsDir = () => pluginPath(ctx, 'fonts')
  const assetsDir = join(root, 'lib', 'assets')

  scope.effect(() => {
    const disposers: (() => void)[] = []
    const report = (message: string, error: unknown) => ctx.logger?.warn?.(`${PACKAGE_NAME}: ${message}: ${(error as { message?: string } | null)?.message ?? String(error)}`)

    /**
     * Register one route. The web server refuses a path another plugin already
     * holds by throwing; that refusal is reported and the other routes still
     * register, because a throw here would fail this fiber and drop the client
     * bundle — the whole skin — with it (D12). A host without a web server
     * registers nothing, and nothing below is built for it.
     */
    const server = scope.webServer
    if (server === undefined || server === null) {
      report('web server unavailable', new Error('the host carries no webServer service, so no route of this plugin is registered'))
      return
    }
    const ownsUsage = sharedUsage === undefined
    const staticFiles = createStaticFiles(ctx, PACKAGE_NAME, assetsDir)
    const { sendFile, sendAsset } = staticFiles
    const usage = sharedUsage ?? createUsage(ctx)
    const sessionSearch = createSessionSearch(ctx)
    const peakrate = createPeakRate(ctx)
    const prices = createPrices(ctx)
    const sessionCost = createSessionCost(ctx, prices)
    const sessionPanel = createSessionPanel(ctx)
    const sessionRewind = new SessionRewind(ctx, config)
    const sessionWatch = watchSessionHandles(ctx)
    scope.effect(() => () => sessionWatch.stop())
    // The listener is what makes a total O(1) after the first read; the
    // snapshot loads on the first ask, so a reader who never opens the figures
    // never reaches the repository.
    sessionCost.ensure()
    // The panel's answers are folded on demand; the watch only marks a fold
    // stale, so a reader who never opens the panel never builds one.
    sessionPanel.ensure()

    const register = (label: string, route: DshRoute) => {
      try {
        const dispose = server.register(route)
        // A register that answers nothing has nothing to dispose; a rejection
        // is what the catch below reports.
        if (typeof dispose === 'function') disposers.push(dispose as () => void)
      } catch (error) {
        report(`${label} route unavailable`, error)
      }
    }

    /** Register one route behind HTTP method checks and the host's peer fence (D75). */
    const registerGuarded = (
      label: string,
      kind: DshRoute['kind'],
      path: string,
      methods: string[],
      handle: (req: DshRequest, res: DshResponse) => void | Promise<void>,
    ) => {
      register(label, {
        kind,
        path,
        handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => {
          if (methodRefused(req, res, methods)) return
          if (fenceRefused(ctx, req, res, peer)) return
          return handle(req, res)
        },
      })
    }

    /** Answer with a promise's payload spread under `ok: true`; a rejection is a 500 carrying its message. */
    const sendPayload = (res: DshResponse, answer: Promise<object>) => {
      void answer.then((value: object) => {
        sendJson(res, 200, { ok: true, ...value })
      }, (error: unknown) => {
        routeFailure(res, error)
      })
    }

    /**
     * The session id one read route serves, after the two checks every read of
     * the user's own session runs — the method, then the host's peer fence
     * (D75) — and the shape the id must keep: it names a stored session, so it
     * never reaches the host as a path. Null means the answer already went out.
     */
    const guardedSessionId = (
      req: DshRequest,
      res: DshResponse,
      peer?: DshPeerScope,
      method: 'GET' | 'POST' = 'GET',
    ): string | null => {
      if (methodRefused(req, res, [method])) return null
      if (fenceRefused(ctx, req, res, peer)) return null
      const sessionId = (new URL(req.url ?? '/', 'http://local').searchParams.get('id') ?? '').trim()
      if (SESSION_ID_RE.test(sessionId)) return sessionId
      sendJson(res, 400, { ok: false, error: 'invalid session id' })
      return null
    }

    // The page's own reading material, behind the same fence as every other
    // route: a same-origin subresource sends no Origin and a `same-origin`
    // `Sec-Fetch-Site`, both of which the fence allows (D75).
    registerGuarded('model copy', 'prefix', ROUTE_PREFIX, ['GET', 'HEAD'], (req, res) => {
      /* v8 ignore next -- node:http always sets url on server requests. */
      const sub = new URL(req.url ?? '/', 'http://x').pathname.slice(ROUTE_PREFIX.length)
      if (sub === `/${COPY_FILE}`) {
        sendFile(res, req.method ?? 'GET', file, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-cache',
        })
        return
      }
      if (sub === WEBFONTS_SUB) {
        // The optional faces in place: the browser half declares a @font-face
        // for these alone, so an install without the files sends no font
        // request at all. Read per request, so a file dropped in while the
        // host runs is reported on the page's next load.
        const faces = OPTIONAL_WEBFONTS.filter(face => existsSync(join(userFontsDir(), face.file))).map(face => face.file)
        sendJson(res, 200, { ok: true, faces })
        return
      }
      const fontName = sub.startsWith('/fonts/') ? sub.slice('/fonts/'.length) : ''
      const font = fontName !== '' && Object.hasOwn(FONT_FILES, fontName) ? (FONT_FILES as Record<string, string>)[fontName] : undefined
      if (font !== undefined) {
        // The whitelisted name is the whole contract; the user's own copy
        // wins over the bundled face of the same name.
        const dropped = join(userFontsDir(), fontName)
        // The filename changes with the package, so a long cache is safe
        // and keeps the code face off the network after first paint.
        sendFile(res, req.method ?? 'GET', existsSync(dropped) ? dropped : join(fontsDir, fontName), {
          'content-type': font,
          'cache-control': 'public, max-age=86400',
        })
        return
      }
      const sheet = sub.startsWith('/assets/') ? sub.slice('/assets/'.length) : ''
      if (sheet !== '' && !sheet.includes('/')) {
        if (!sendAsset(req, res, sheet)) {
          res.writeHead(404)
          res.end()
        }
        return
      }
      res.writeHead(404)
      res.end()
    })

    // One-shot OS user resolution for the browser half; it caches the
    // response and never polls. The exact route wins over the prefix above.
    registerGuarded('username', 'exact', USERNAME_PATH, ['GET', 'HEAD'], (req, res) => {
      let username = ''
      try {
        username = userInfo().username || ''
      } catch {
        // Containers without an /etc/passwd entry throw ERR_SYSTEM_ERROR; report an empty OS username.
        username = ''
      }
      const body = Buffer.from(JSON.stringify({ ok: true, username }))
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(body.byteLength),
        'cache-control': 'no-cache',
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    })

    // GET answers whether this machine can play the cues; POST plays one.
    // Both sit behind the same fence as every other route, and a failure to
    // start the player answers 500 so the browser half can fall back (D89).
    registerGuarded('sound', 'exact', SOUND_PATH, ['GET', 'POST'], (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 200, soundCapability())
        return
      }
      void playSoundRequest(req, res).catch((error: unknown) => routeFailure(res, error))
    })

    register('session delete', {
      kind: 'exact',
      path: SESSION_DELETE_PATH,
      handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => {
        // POST only: the browser half sends one id, and a GET must never
        // reach the filesystem.
        if (methodRefused(req, res, ['POST'])) return
        // A fault anywhere in the deletion answers 500 with its message.
        void deleteSession(ctx, req, res, sessionWatch, peer).catch((error: unknown) => routeFailure(res, error))
      },
    })

    // Read-only and same-origin only: the answer is the plugin's own
    // aggregate over the user's session history. A cold pass reports
    // `computing` and the browser half keeps its skeleton up; the service
    // owns when a pass is due, so asking faster than its period starts
    // nothing.
    registerGuarded('usage', 'exact', USAGE_PATH, ['GET', 'HEAD'], (req, res) => {
      const params = new URL(req.url ?? '/', 'http://local').searchParams
      const requested = params.get('scope')
      const scope = requested === HOME_SESSION_SCOPE_ACTIVE || requested === HOME_SESSION_SCOPE_WORKSPACE
        ? requested
        : HOME_SESSION_SCOPE_ALL
      const workspaceId = scope === HOME_SESSION_SCOPE_WORKSPACE
        ? (params.get('workspace') ?? '').trim().slice(0, 128)
        : ''
      void usage.refresh(scope, workspaceId)
      const snapshot = usage.snapshot(scope, workspaceId)
      sendJson(res, 200, {
        ok: true,
        value: snapshot.value,
        computing: snapshot.computing === true,
        ...(snapshot.error === undefined ? {} : { error: snapshot.error }),
      }, req.method)
    })

    // Read-only, behind the same fence as the usage route: the answer quotes
    // the user's own conversations. Without `?q=` it only brings the message
    // cache up to date, which the palette asks for as it opens.
    registerGuarded('session search', 'exact', SESSION_SEARCH_PATH, ['GET'], (req, res) => {
      const query = (new URL(req.url ?? '/', 'http://local').searchParams.get('q') ?? '').trim().slice(0, QUERY_MAX)
      const answer = query === ''
        ? sessionSearch.warm().then(() => ({ sessions: [] }))
        : sessionSearch.search(query)
      sendPayload(res, answer)
    })

    // The catalog is public data and the browser half is the only client, so
    // the fence keeps every other page from making the host reach the source.
    // `POST` is the browser half asking for a fresh copy, because it cannot
    // name the source itself.
    registerGuarded('peak rate', 'exact', PEAKRATE_PATH, ['GET', 'POST'], (req, res) => {
      peakrate.ensure()
      const answer = req.method === 'POST' ? peakrate.refresh().then(() => peakrate.payload()) : Promise.resolve(peakrate.payload())
      sendPayload(res, answer)
    })

    // Read-only apart from the refresh ask; the table is public data, and the
    // fence keeps every other page from making the host reach the repository.
    registerGuarded('prices', 'exact', PRICES_PATH, ['GET', 'POST'], (req, res) => {
      prices.ensure()
      const answer = req.method === 'POST' ? prices.refresh().then(() => prices.payload()) : Promise.resolve(prices.payload())
      sendPayload(res, answer)
    })

    register('session cost', {
      kind: 'exact',
      path: SESSION_COST_PATH,
      handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => {
        // The answer is the user's own conversation priced, so it runs the same
        // fence as the usage roll-up and never accepts a path outside one id.
        const sessionId = guardedSessionId(req, res, peer)
        if (sessionId === null) return
        // The reader's own rows travel with the ask (billing-table.ts): the host
        // prices with them, so a session is priced the same on a restart as in
        // the page that holds the settings.
        const billing = readBillingRows(new URL(req.url ?? '/', 'http://local').searchParams)
        sendPayload(res, sessionCost.get(sessionId, billing).then(value => ({ value })))
      },
    })

    register('session panel', {
      kind: 'exact',
      path: SESSION_PANEL_PATH,
      handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => {
        // The answer describes the user's own session, so it runs the same
        // fence as the figures and never accepts a path outside one id.
        const sessionId = guardedSessionId(req, res, peer)
        if (sessionId === null) return
        const params = new URL(req.url ?? '/', 'http://local').searchParams
        // `?live=1` asks past the kept answer: the page wakes its reading on every
        // figure the host lands, and a cache hit would hand it the numbers the
        // wake was meant to replace (D113).
        sendPayload(res, sessionPanel.get(sessionId, params.get('live') === '1').then(value => ({ value })))
      },
    })

    register('session compact', {
      kind: 'exact',
      path: SESSION_COMPACT_PATH,
      handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => {
        // Compacting rewrites the user's own history, so it runs the same fence as
        // every other read of that session and takes an id, never a path (D75).
        const sessionId = guardedSessionId(req, res, peer, 'POST')
        if (sessionId === null) return
        // The seam classifies the failures a reader can act on; the rest are faults
        // and answer 500 with their message.
        void compactSession(ctx, sessionId).then(
          answer => sendJson(res, 200, answer),
          (error: unknown) => routeFailure(res, error),
        )
      },
    })

    for (const { label, route } of sessionRewindRoutes(ctx, sessionRewind)) register(label, route)
    for (const { label, route } of brandRoutes(ctx)) register(label, route)
    const appearanceOverlays = appearanceOverlayRoutes(ctx)
    const mascots = mascotRoutes(ctx)
    registerGuarded('mascot packs', 'exact', MASCOT_PACK_PATH, ['GET', 'PUT', 'POST', 'PATCH', 'DELETE'], mascots.handler)
    register(appearanceOverlays.label, appearanceOverlays.route)

    return () => {
      const services: [string, () => void][] = [
        ...(ownsUsage ? [['usage', () => usage.dispose()] as [string, () => void]] : []),
        ['peakrate', () => peakrate.dispose()],
        ['prices', () => prices.dispose()],
        ['session cost', () => sessionCost.dispose()],
        ['session search', () => sessionSearch.dispose()],
        ['session panel', () => sessionPanel.dispose()],
        ['session rewind', () => sessionRewind.dispose()],
        ['static files', () => staticFiles.dispose()],
      ]
      // Isolate every service and route disposer so one failure never leaves
      // remaining services or HTTP routes registered (D12).
      for (const [label, dispose] of services) {
        try {
          dispose()
        } catch (error) {
          report(`${label} disposal failed`, error)
        }
      }
      for (const dispose of disposers) {
        try {
          dispose()
        } catch (error) {
          report('route disposal failed', error)
        }
      }
    }
  }, `${PACKAGE_NAME}: host routes`)
}
