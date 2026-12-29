import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Minimal DSH loader context types (D73); the host ships no types for them.
 * `get` returns undefined for missing services and callers handle that boundary (D12).
 */

export interface DshContext {
  get(name: string): any
  /** Wait for services and hand back a scope that declares them. */
  inject(deps: string[], run: (scope: DshScope) => void): void
  logger?: { warn?(message: string): void, info?(message: string): void, error?(message: string): void }
  /** Run a function and drop its disposals with this generation. */
  effect?(run: () => void): void
  /** Listen for one host event; the listener drops with this generation. */
  on?(name: string, listener: (...args: any[]) => void, options?: { prepend?: boolean }): unknown
  /** The loader fiber, which carries the entry that mounted this half and optional lifecycle primitives. */
  fiber?: {
    entry?: { id?: unknown, options?: unknown }
    readonly signal?: AbortSignal
    readonly isLive?: boolean
    readonly isDisposed?: boolean
    task?<T>(callback: () => Promise<T> | T): Promise<T>
  }
}

export interface DshScope extends DshContext {
  webServer?: DshWebServer
  settings?: DshSettings
  /** Run a function and drop it with this generation, naming it in the host's log. */
  effect(run: () => void, name?: string): void
}

/**
 * A lease pins prepared logs until `dispose()`, and it must be released when the
 * observation ends. `events` is the host's frozen array.
 */
export interface DshSessionObservation {
  readonly events: readonly unknown[]
  readonly header?: { cwd?: string }
  readonly projections?: { values?: Record<string, unknown> }
  dispose?(): void
  [Symbol.dispose]?(): void
}

/** The host's settings domain, as the half configures it. */
interface DshSettings {
  configure(options: { auto?: boolean }, fiber?: unknown): unknown
}

/** The host's web server service, as the half registers routes on it. */
interface DshWebServer {
  /** Register one route; a path another plugin holds is refused by throwing, and the answer disposes it. */
  register(options: DshRoute): unknown
}

/** Authenticated peer scope handed to route handlers by hosts that fence routes in `webServer`. */
export interface DshPeerScope {
  readonly principal?: { readonly kind?: string }
  readonly signal?: AbortSignal
}

/** One route registration: the path it answers, how paths match, and its handler. */
export interface DshRoute {
  path: string
  /** `prefix` matches every path under `path`; a route without it matches the path alone. */
  kind?: string
  handler: (req: DshRequest, res: DshResponse, peer?: DshPeerScope) => void | Promise<void>
}

export type DshRequest = IncomingMessage

export type DshResponse = ServerResponse
