import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { Page, Section, Row } from '@/components/settings/kit'
import { Switch } from '@/components/ui/switch'
import { nsfwOf, usePrefs } from '@/store/prefs'
import { MoreGenders } from './genders'

const NSFW_HINT = {
  get off() { return tr('settings.safeContentHint') },
  get on() { return tr('settings.explicitContentHint') },
}

export function ContentSettings() {
  useTranslation()
  const nsfw = usePrefs((s) => s.nsfw)
  const r18gOn = usePrefs((s) => s.r18gOn)
  const set = usePrefs((s) => s.set)
  const on = nsfw !== 'off'
  return (
    <Page title={tr('settings.content')} sub={tr('settings.contentScope')}>
      <Section title="NSFW">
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
      <Section title={tr('settings.characters')}>
        <MoreGenders />
      </Section>
    </Page>
  )
}
