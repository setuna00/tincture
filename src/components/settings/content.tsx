import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { Section, Row } from '@/components/settings/kit'
import { Switch } from '@/components/ui/switch'
import { nsfwOf, usePrefs } from '@/store/prefs'
import { MoreGenders } from './genders'

const NSFW_HINT = {
  get off() { return tr('settings.safeContentHint') },
  get on() { return tr('settings.explicitContentHint') },
}

/** NSFW filter section of the General page; the NSFW row is the jump target for openSettings('general'). */
export function NsfwSection() {
  useTranslation()
  const nsfw = usePrefs((s) => s.nsfw)
  const r18gOn = usePrefs((s) => s.r18gOn)
  const set = usePrefs((s) => s.set)
  const on = nsfw !== 'off'
  return (
    <Section title="NSFW" sub={tr('settings.contentScope')} testId="set-nsfw-section">
      <div data-jump-target>
        <Row label={tr('settings.showNsfw')} hint={NSFW_HINT[on ? 'on' : 'off']}>
          {({ describedBy }) => (
            <Switch aria-describedby={describedBy} checked={on} onCheckedChange={(v) => set({ nsfw: nsfwOf(v, r18gOn) })} aria-label={tr('settings.showNsfw')} data-testid="set-nsfw" />
          )}
        </Row>
      </div>
      <div className="transition-opacity duration-200 data-[off]:opacity-45" data-off={on ? undefined : ''} data-testid="set-r18g-row">
        <Row label={tr('settings.showR18g')} hint={tr('settings.r18gHint')} indent>
          {({ describedBy }) => (
            <Switch aria-describedby={describedBy} className="data-disabled:opacity-100" checked={r18gOn} disabled={!on} onCheckedChange={(v) => set({ r18gOn: v, nsfw: nsfwOf(on, v) })} aria-label={tr('settings.showR18g')} data-testid="set-r18g" />
          )}
        </Row>
      </div>
    </Section>
  )
}

/** Characters section of the Editor page. */
export function CharactersSection() {
  useTranslation()
  return (
    <Section title={tr('settings.characters')}>
      <MoreGenders />
    </Section>
  )
}
