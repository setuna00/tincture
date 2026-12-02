type Obj = Record<string, unknown>
interface VersionSnapshot {
  base?: { prompt?: unknown; uc?: unknown }
  characters?: unknown
  settings?: object
}

const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : [])
const sectionContent = (s: Obj) => ({ muted: s.muted, chips: list(s.chips).map((c) => ({ text: c.text, type: c.type, weight: c.weight, disabled: c.disabled, interaction: c.interaction })) })

export function versionContent(d: VersionSnapshot) {
  const { perModel: _p, gen, ...settings } = (d.settings ?? {}) as Obj
  const { seed: _s, nSamples: _n, strength, noise, ...g } = (gen ?? {}) as Obj
  if (settings.baseImage) Object.assign(g, { strength, noise })
  return {
    base: { prompt: list(d.base?.prompt).map(sectionContent), uc: list(d.base?.uc).map(sectionContent) },
    characters: list(d.characters).map((c) => ({ gender: c.gender, genderExtra: c.genderExtra, enabled: c.enabled, center: c.center, prompt: list(c.prompt).map(sectionContent), uc: list(c.uc).map(sectionContent) })),
    settings: { ...settings, gen: g },
  }
}

export function contentKey(d: VersionSnapshot): string {
  return stable(versionContent(d))
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}
