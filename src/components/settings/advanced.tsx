import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { WeightValues, type WeightPatch } from '@/components/gacha/controls'
import { Page, Row, Section } from '@/components/settings/kit'
import type { ArtistWeights } from '@/lib/gacha'
import { usePrefs } from '@/store/prefs'

/** Defaults for artist random blocks; a block's own panel values override them. */
export function AdvancedSettings() {
  useTranslation()
  const w = usePrefs((s) => s.artistWeights)
  const set = usePrefs((s) => s.set)
  const patch = (p: WeightPatch) => {
    const next: ArtistWeights = { ...w }
    if ('weightMain' in p && p.weightMain !== undefined) next.main = p.weightMain
    if ('weightRest' in p && p.weightRest !== undefined) next.rest = p.weightRest
    if ('weightRange' in p && p.weightRange) next.range = p.weightRange
    set({ artistWeights: next })
  }
  return (
    <Page title={tr('settings.advanced')}>
      <Section title={tr('settings.artistWeights')} sub={tr('settings.artistWeightsScope')} testId="set-artist-weights">
        <Row label={tr('settings.weightMainRest')} hint={tr('settings.weightMainRestHint')}>
          {() => <WeightValues pool={{ weight: 'main' }} defaults={w} onChange={patch} testId="set-weight" />}
        </Row>
        <Row label={tr('settings.weightRandom')} hint={tr('settings.weightRandomHint')}>
          {() => <WeightValues pool={{ weight: 'rand' }} defaults={w} onChange={patch} testId="set-weight" />}
        </Row>
      </Section>
    </Page>
  )
}
