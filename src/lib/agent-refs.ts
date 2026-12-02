import type { DocSettings, RefImage } from '@/types'
import { generationPriceParts, naiModelId } from './nai-api'
import { activeRefs, DEFAULT_NOISE, DEFAULT_STRENGTH, vibeBlocked, vibeEncoded } from './nai-refs'

const imageInfo = ({ image, width, height }: RefImage) => ({ id: image, width, height })

export function agentRefs(settings: DocSettings, encodedKeys: ReadonlySet<string>) {
  const active = activeRefs(settings)
  const blocked = vibeBlocked(settings)
  const encoded = vibeEncoded(encodedKeys, naiModelId(settings))
  // The Vibe portion of the price is independent of sample count and subscription.
  const { encodeCount, encode, extraVibes } = generationPriceParts(settings, 1, null, encoded)
  return {
    model: settings.model,
    baseImage: active.base && { ...imageInfo(active.base), strength: settings.gen.strength ?? DEFAULT_STRENGTH, noise: settings.gen.noise ?? DEFAULT_NOISE },
    vibes: (settings.vibes ?? []).map((v) => {
      const effective = active.vibes.includes(v)
      let reason
      if (blocked === 'model') reason = 'This model does not support Vibe Transfer.'
      else if (blocked === 'character') reason = 'A precise reference is present.'
      else if (!v.enabled) reason = 'Disabled.'
      else if (!effective) reason = `Encoded for ${v.encodedFor} only.`
      return { ...imageInfo(v), strength: v.strength, informationExtracted: v.informationExtracted, enabled: v.enabled, encoded: encoded(v), encodedFor: v.encodedFor, effective, reason }
    }),
    preciseReferences: (settings.characterRefs ?? []).map((c) => ({ ...imageInfo(c), type: c.description, strength: c.strength, fidelity: c.fidelity, enabled: c.enabled })),
    cost: { encodeCount, encodeAnlas: encode, extraVibeAnlas: extraVibes },
  }
}
