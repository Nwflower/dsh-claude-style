import { hostConfigForms } from './host'
import type { HostContext } from './host'
import type { HostConfigForm, HostConfigFormsService } from '@dsh-claude-style/contracts/services'

/**
 * The binding to the host's settings namespace (D75, D73): the host's form
 * controller is the store, and this module finds the namespace the host serves,
 * follows its values and writes a change through it. What the values mean
 * (which keys exist, how a stored value is held to the table, what is mirrored
 * onto the page) is the skin's, and comes in through the adopt function.
 */

export interface SettingsBindingOptions {
  /** Namespaces to try after the loader's entry id, best first: the package name, the id the host inserted under. */
  namespaces: string[]
  /**
   * The values to adopt, once the form carries them; runs on every host change.
   * A field this page's own write has not settled yet carries the value it asked
   * for rather than the one the document still holds. The second argument
   * is the unmodified document for consumers that persist confirmed values.
   */
  adoptForm(value: Record<string, unknown>, stored: Record<string, unknown>): void
}

function servedNamespace<Served extends { ns?: unknown }>(namespaces: Served[] | undefined, candidates: (string | null)[]) {
  if (!namespaces) return null
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate === '') continue
    const served = namespaces.find((entry) => entry?.ns === candidate)
    if (served !== undefined) return { namespace: candidate, served }
  }
  return null
}

export function createSettingsBinding(options: SettingsBindingOptions) {
  /** The official settings form (the host's form controller); null until the service serves the namespace. */
  let form: HostConfigForm | null = null
  /** Disposer for the bound form's own change subscription. */
  let formUnsubscribe: (() => void) | null = null
  /** Disposer for the served-namespace directory watch, while one is open. */
  let watchOff: (() => void) | null = null
  /** Whether the served-namespace directory is already being watched. */
  let binding = false
  /** The namespace the bound controller came from; null until one is bound. */
  let boundNamespace: string | null = null
  /**
   * Fields a write of ours has not settled yet, by the value it asked for. The
   * document keeps the value from before the write until the host answers it,
   * and a change anywhere in it makes the host's mirror re-read it whole (D75),
   * so a read landing inside that window hands back the value the reader just
   * changed away from: a switch would flip over and back. Held here, and
   * released when the write settles, after which the host's answer is the truth.
   */
  const held = new Map<string, { value: unknown, generation: number }>()
  /** Writes of ours so far: a field is released by the write that holds it last. */
  let holds = 0

  /**
   * Namespaces to try, best first: loader entry id, then the package's own
   * names. The loader mints a random id for each boot entry, so asking for our
   * own entry id can hand back a controller for nobody's namespace; the served
   * list is the truth.
   */
  function candidatesOf(ctx: HostContext) {
    // The dynamic façade can hide the fiber; the other candidates remain.
    const id = ctx?.fiber?.entry?.id
    const entryId = typeof id === 'string' && id !== '' ? id.slice(id.lastIndexOf(':') + 1) : null
    return [entryId, ...options.namespaces]
  }

  /** The form's current field values, or null while it is not ready. */
  function readValue(): Record<string, unknown> | null {
    const snapshot = form?.getSnapshot()
    if (snapshot?.status !== 'ready') return null
    return snapshot.value && typeof snapshot.value === 'object' ? snapshot.value as Record<string, unknown> : null
  }

  /** The values to adopt: the form's own, with this page's unsettled writes over them. */
  function withHeld(value: Record<string, unknown>) {
    if (held.size === 0) return value
    const out = { ...value }
    for (const [name, entry] of held) out[name] = entry.value
    return out
  }

  /** Hold one write's fields until it settles; @returns the hold to release. */
  function hold(patch: Record<string, unknown>) {
    const generation = ++holds
    for (const name of Object.keys(patch)) held.set(name, { value: patch[name], generation })
    return generation
  }

  /** Release one write's fields; a field a later write holds keeps that write's value. */
  function release(generation: number) {
    for (const [name, entry] of held) if (entry.generation === generation) held.delete(name)
  }

  /**
   * Read the values from the form, once it carries them. The form's
   * subscription calls this on every host change; the binding calls it for
   * values that were ready before the subscription settled.
   */
  function read() {
    const value = readValue()
    if (value === null) return
    options.adoptForm(withHeld(value), value)
  }

  /** Bind one namespace the host already serves; the controller waits for its own snapshot. */
  function bindServedForm(forms: HostConfigFormsService, ctx: HostContext) {
    const match = servedNamespace(forms.describe?.()?.getSnapshot?.()?.view?.namespaces, candidatesOf(ctx))
    if (match === null) return false
    const bound = forms.get(match.namespace)
    if (typeof bound?.getSnapshot !== 'function') return false
    form = bound
    boundNamespace = match.namespace
    // A form without a subscribe face leaves the reads on demand.
    if (typeof bound.subscribe === 'function') formUnsubscribe = bound.subscribe(read)
    return true
  }

  /** Stop following the served-namespace directory. */
  function stopWatching() {
    if (watchOff === null) return
    watchOff()
    watchOff = null
  }

  /**
   * Drop the bound controller and its own subscription, leaving the directory
   * watch in place: the next attempt binds whatever the host serves then.
   */
  function releaseForm() {
    if (formUnsubscribe !== null) {
      formUnsubscribe()
      formUnsubscribe = null
    }
    form = null
    boundNamespace = null
  }

  /**
   * Follow the served-namespace directory for this binding's life: on a cold
   * page the directory can answer after this plugin has applied, and a live page
   * sees the host rebuild a namespace (a plugin reload, a profile recompose). A
   * watch closed on the first bind would leave the form on a controller the host
   * no longer serves, so every later write would read as a refusal.
   */
  function watchNamespace(forms: HostConfigFormsService, ctx: HostContext) {
    if (binding) return
    const mirror = forms.describe?.()
    if (!mirror) return
    binding = true
    const attempt = () => {
      const view = mirror.getSnapshot?.()?.view
      // The directory has not answered yet: keep the binding this page has.
      if (view === undefined) {
        read()
        return
      }
      const served = servedNamespace(view.namespaces, candidatesOf(ctx))
      if (served !== null && served.namespace === boundNamespace && forms.get(served.namespace) === form) {
        read()
        return
      }
      releaseForm()
      if (!bindServedForm(forms, ctx)) return
      read()
    }
    if (typeof mirror.subscribe === 'function') watchOff = mirror.subscribe(attempt)
    if (typeof mirror.ensure === 'function') mirror.ensure()
    attempt()
  }

  return {
    read,

    /**
     * Bind the official form. Called once per install, before the first read,
     * and again when the settings page installs — the service may mount after
     * this plugin. A namespace the host does not serve yet leaves the form null
     * and the defaults in place, so this never blocks or fails the skin.
     */
    adopt(ctx: HostContext) {
      const forms = hostConfigForms(ctx)
      if (forms === null) return false
      if (form === null) bindServedForm(forms, ctx)
      // The directory can answer after this plugin applies, and the host can
      // rebuild a namespace under a live page: one watch carries both (D75).
      watchNamespace(forms, ctx)
      if (form === null) return false
      read()
      return true
    },

    /**
     * Write a partial change through the official form: one `set()` per field,
     * chained, because the controller owns the write queue and takes its
     * revision fence from the last settlement. The fields stay held until the
     * answer lands — a rejection counts as the answer — and the host's value is
     * read back then, so a refusal ends on the stored value rather than on the
     * value we hoped for.
     *
     * @returns a promise for whether the host accepted every field, or null
     *          when the form does not carry values yet.
     */
    save(patch: Record<string, unknown>): Promise<boolean | null> {
      const bound = form
      if (readValue() === null || bound === null) return Promise.resolve(null)
      const generation = hold(patch)
      const step = (name: string) => (accepted: boolean): boolean | Promise<boolean> => {
        if (accepted === false) return false
        let pending
        try {
          pending = bound.set(name, patch[name])
        } catch (error) {
          // set() refuses a field path this Config does not carry by throwing
          // before anything crosses the wire: a refusal, answered with a re-read
          // (D12).
          return false
        }
        if (typeof pending === 'boolean' || pending === undefined) return typeof pending === 'boolean' ? pending : true
        // A rejected set() is the same refusal as the synchronous throw: the
        // field is released and the stored value read back, so a failure that
        // crossed the wire cannot leave this page's value held over the document.
        return pending.then((ok: unknown) => ok === true, () => false)
      }
      let run = Promise.resolve(true)
      for (const key of Object.keys(patch)) run = run.then(step(key))
      return run.then(accepted => {
        release(generation)
        // Refused (a stale revision, or a field this Config does not carry):
        // re-read rather than guess.
        read()
        return accepted
      })
    },

    /** Release the form and directory subscriptions this binding opened. */
    dispose() {
      stopWatching()
      held.clear()
      binding = false
      releaseForm()
    },
  }
}
