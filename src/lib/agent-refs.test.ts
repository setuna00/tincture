import { describe, expect, it } from 'vitest'
import { sampleDoc } from '@/store/sample'
import type { VibeRef } from '@/types'
import { agentRefs } from './agent-refs'
import { aiAgentText, aiPromptText } from './ai-doc'
import { naiModelId } from './nai-api'
import { vibeCodeKey } from './nai-refs'

function fixture() {
  const doc = sampleDoc()
  const s = doc.settings
  s.model = 'v45-full'
  const vibes: VibeRef[] = Array.from({ length: 5 }, (_, i) => ({
    image: String(i + 1).repeat(64), width: 640, height: 480, strength: 0.6, informationExtracted: 0.7, enabled: true,
  }))
  s.vibes = vibes
  const model = naiModelId(s)
  const cached = new Set([
    ...vibes.slice(0, 2).map((v) => vibeCodeKey(v.image, model, 0.7)),
    vibeCodeKey(vibes[2].image, model, 1),
    vibeCodeKey(vibes[3].image, 'nai-diffusion-4-5-curated', 0.7),
  ])
  return { doc, s, vibes, cached }
}

describe('agent reference summary', () => {
  it('prices the three missing encodings and the fifth active Vibe', () => {
    const { s, vibes, cached } = fixture()
    s.gen.nSamples = 3
    const summary = agentRefs(s, cached)
    expect(summary.cost).toEqual({ encodeCount: 3, encodeAnlas: 6, extraVibeAnlas: 2 })
    expect(summary.vibes.map((v) => v.encoded)).toEqual([true, true, false, false, false])
    expect(summary.vibes.every((v) => v.effective && !v.reason)).toBe(true)
    expect(summary.vibes[0]).toMatchObject({ id: vibes[0].image, width: 640, height: 480, strength: 0.6, informationExtracted: 0.7, enabled: true })
  })

  it('reports the model restriction on V5 and the precise reference even when disabled', () => {
    const { s, cached } = fixture()
    s.model = 'v5-full'
    const zero = { encodeCount: 0, encodeAnlas: 0, extraVibeAnlas: 0 }
    const unsupported = agentRefs(s, cached)
    expect(unsupported.vibes.every((v) => !v.effective && v.reason?.includes('does not support'))).toBe(true)
    expect(unsupported.cost).toEqual(zero)

    s.model = 'v45-full'
    const ref = { image: 'a'.repeat(64), width: 512, height: 896 }
    s.characterRefs = [{ ...ref, description: 'style', strength: 0.8, fidelity: 0.9, enabled: false }]
    const blocked = agentRefs(s, cached)
    expect(blocked.vibes.every((v) => !v.effective && v.reason?.includes('precise reference'))).toBe(true)
    expect(blocked.cost).toEqual(zero)
    expect(blocked.preciseReferences).toEqual([{ id: ref.image, width: 512, height: 896, type: 'style', strength: 0.8, fidelity: 0.9, enabled: false }])
  })

  it('excludes disabled and model-locked entries from both charges', () => {
    const { s, vibes, cached } = fixture()
    vibes[3].encodedFor = 'v45-curated'
    vibes[4].enabled = false
    const summary = agentRefs(s, cached)
    expect(summary.vibes[3]).toMatchObject({ encoded: false, encodedFor: 'v45-curated', effective: false, reason: 'Encoded for v45-curated only.' })
    expect(summary.vibes[4]).toMatchObject({ effective: false, reason: 'Disabled.' })
    expect(summary.cost).toEqual({ encodeCount: 1, encodeAnlas: 2, extraVibeAnlas: 0 })
  })

  it('appends reference metadata and cache-aware costs outside the editable JSON', () => {
    const { doc, s, cached } = fixture()
    const image = 'b'.repeat(64)
    s.baseImage = { image, width: 896, height: 512 }
    expect(agentRefs(s, cached).baseImage).toEqual({ id: image, width: 896, height: 512, strength: 0.7, noise: 0 })
    s.gen.strength = 0.35
    s.gen.noise = 0.12
    const [editable, block] = aiAgentText(doc, {}, cached).split('\n\n## References (read-only, cost for next generate)\n')
    expect(editable).not.toMatch(/"baseImage"|"vibes"|"characterRefs"/)
    const summary = JSON.parse(block.split('```json\n')[1].split('\n```')[0])
    expect(summary.baseImage).toEqual({ id: image, width: 896, height: 512, strength: 0.35, noise: 0.12 })
    expect(summary.cost).toEqual({ encodeCount: 3, encodeAnlas: 6, extraVibeAnlas: 2 })
    expect(aiPromptText(doc)).not.toContain(image)
    expect(aiAgentText(sampleDoc())).not.toContain('## References')
  })
})
