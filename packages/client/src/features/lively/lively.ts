import { LIVELINESS_ATTR } from '../../constants'
import { installAmbient } from './ambient'
import { installZen } from './zen'
import { installTurnBar } from './turn-bar'
import { createMascotVoice } from './mascot-say'
import { installLinkPill } from './link-pill'
import { installGlide } from './glide'
import { installCopyEffects } from './copy-fx'
import { installArrivals } from './arrivals'
import { installBlocks } from './blocks'
import { installInputEffects } from './input-fx'
import { installMascotReactions } from './mascot-fx'
import { installQuote } from './quote'
import { installRunEffects } from './run-fx'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './lively.manifest'

export function install(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  const voice = createMascotVoice()
  const stops = [
    installRunEffects(ctx, voice.say),
    installCopyEffects(voice.hop),
    installLinkPill(),
    installTurnBar(),
    installZen(),
    installGlide(),
    installArrivals(),
    installInputEffects(),
    installQuote(),
    installBlocks(),
    installAmbient(),
    installMascotReactions(),
  ]
  ui.lively = {}
  return () => {
    for (const stop of stops.reverse()) stop()
    voice.dispose()
    delete ui.lively
    document.body.removeAttribute(LIVELINESS_ATTR)
  }
}
