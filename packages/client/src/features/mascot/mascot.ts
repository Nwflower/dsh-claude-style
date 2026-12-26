import { MASCOT_BRAND, MASCOT_CRAB, MASCOT_DEEPY, MASCOT_MODEL, MASCOT_PACK, MASCOT_SCOPE_ALL, MASCOT_WHALEGIRL } from '../../constants'
import { readPrefs, resolveMascot } from '../../core/prefs'
import { createMascotCrab } from './crab'
import { createMascotWhaleGirl } from './whale-girl'
import { createMascotWhale } from './whale'
import { resolvePack } from '@dsh-claude-style/contracts/mascot-packs'
import { createMascotPlayer } from './mascot-player'
import { packCharacter } from './pack-player'
import { createRotation } from './pack-motion'
import { registerRightPage } from '@dsh-claude-style/engine/host'
import { importFiles } from './pack-import'
import { Workshop, connectWorkshop } from './workshop'
import { registerWorkshopRuntime } from './workshop-channel'
import { copy } from './copy'
import { getCatalogue, getPack, packChange } from './pack-store'
import type { Catalogue } from './pack-store'
import { createModelCatalog } from '../../shared/model-catalog'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './mascot.manifest'

registerWorkshopRuntime({ Workshop, importFiles })

function samePlayback(a: Catalogue, b: Catalogue) {
  return JSON.stringify([a.packs, a.options]) === JSON.stringify([b.packs, b.options])
}

/**
 * The mascot on the composer: Claude Code's pixel crab
 * (packages/client/src/features/mascot/crab.ts), Deepy, the DeepSeek brand's pixel whale
 * (packages/client/src/features/mascot/whale.ts), or the pixel whale girl of the shipped
 * emoji set (packages/client/src/features/mascot/whale-girl.ts), all played by the agent's
 * state (packages/client/src/features/mascot/mascot-player.ts).
 *
 * Which one is out is the mascot preference, resolved onto <body> as
 * MASCOT_ATTR: "follow the brand" puts the crab under Claude and Deepy
 * under DeepSeek, and the reader may pick any of the three, or none. Where it
 * stands is the "where it appears" preference: the home page alone, or the home
 * page and the conversation. The other characters are released, so only one
 * mascot is ever on the page.
 */
export function install(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  const workshop = registerRightPage(ctx, 'dsh-claude-style-mascot-workshop', () => copy('packWorkshop'), Workshop, connectWorkshop)
  const crab = createMascotCrab(ctx, ui)
  const whale = createMascotWhale(ctx, ui)
  const whaleGirl = createMascotWhaleGirl(ctx, ui)
  const models = createModelCatalog({ ctx, schedule: () => ui.schedule?.() })
  const rotations = new Map<string, ReturnType<typeof createRotation>>()
  let external: ReturnType<typeof createMascotPlayer> | undefined
  let catalogue: Catalogue | undefined
  let requested = ''
  let revision = 0
  let disposed = false
  let failed = ''

  function setCatalogue(next: Catalogue) {
    if (disposed) return
    const matches = catalogue && samePlayback(catalogue, next)
    catalogue = next
    if (matches && external) return
    failed = requested = ''
    revision++
    sync()
  }
  function onChange(event: Event) { setCatalogue((event as CustomEvent<Catalogue>).detail) }
  window.addEventListener(packChange, onChange)
  void getCatalogue().then(data => { if (!catalogue) setCatalogue(data) }, () => {
    if (!disposed && !catalogue) console.warn('[dsh-claude-style] Local mascot catalogue unavailable')
  })

  function sync() {
    const prefs = readPrefs()
    let mascot = resolveMascot(prefs)
    if (mascot === MASCOT_MODEL) { models.directory(); models.warm() }
    else models.reset()
    const selection = !catalogue ? undefined : mascot === MASCOT_MODEL
      ? resolvePack(catalogue.options, catalogue.packs, models.snapshot()?.current?.model ?? '')
      : mascot === MASCOT_PACK ? catalogue.packs.find(pack => pack.id === catalogue!.options.id) : undefined
    const wanted = selection ? selection.id + '/' + selection.rev : ''
    if (!selection || failed === wanted) {
      if (requested) { revision++; requested = '' }
      external?.dispose()
      external = undefined
    } else if (wanted !== requested && catalogue) {
      requested = wanted
      const ticket = ++revision
      const options = catalogue.options
      const unavailable = () => {
        if (disposed || revision !== ticket) return
        failed = wanted
        sync()
      }
      void getPack(selection).then(pack => {
        if (disposed || revision !== ticket) return
        external?.dispose()
        const rotation = rotations.get(pack.id) ?? createRotation()
        rotations.set(pack.id, rotation)
        external = createMascotPlayer(ctx, ui, packCharacter(pack, options, unavailable, rotation))
        sync()
      }, unavailable)
    }
    if (mascot === MASCOT_PACK || mascot === MASCOT_MODEL) {
      if (!external) mascot = resolveMascot({ ...prefs, mascot: MASCOT_BRAND })
      else external.sync(prefs.mascotScope === MASCOT_SCOPE_ALL)
    }
    const conversation = prefs.mascotScope === MASCOT_SCOPE_ALL
    if (mascot === MASCOT_CRAB) crab.sync(conversation)
    else crab.release()
    if (mascot === MASCOT_DEEPY) whale.sync(conversation)
    else whale.release()
    if (mascot === MASCOT_WHALEGIRL) whaleGirl.sync(conversation)
    else whaleGirl.release()
  }

  function onActivity() {
    external?.onActivity()
    crab.onActivity()
    whale.onActivity()
    whaleGirl.onActivity()
  }

  ui.mascot = { sync, onActivity, skipOnContentOnly: true }

  return () => {
    disposed = true
    workshop?.dispose()
    window.removeEventListener(packChange, onChange)
    models.reset()
    external?.dispose()
    crab.dispose()
    whale.dispose()
    whaleGirl.dispose()
    delete ui.mascot
  }
}
