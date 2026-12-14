import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resolveLang } from '@/i18n'
import { Seg } from '@/components/seg'
import { NsfwSection } from '@/components/settings/content'
import { Page, Section, Row } from '@/components/settings/kit'
import { LibrarySection } from '@/components/settings/library'
import { Button } from '@/components/ui/button'
import { BROWSER_ONLY, loginEnabled, logOut } from '@/store/storage'
import { usePrefs } from '@/store/prefs'
import { flushDocWrites } from '@/store/tabs'

/** App-wide settings: interface language, the NSFW filter and the library folder. */
export function GeneralSettings() {
  const { t } = useTranslation()
  const uiLang = usePrefs((s) => s.uiLang)
  const set = usePrefs((s) => s.set)
  return (
    <Page title={t('settings.general')} testId="general-settings">
      <Section>
        <Row label={t('settings.uiLanguage')}>
          {({ labelId, describedBy }) => (
            <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={resolveLang(uiLang)} onChange={(uiLang) => set({ uiLang })} options={{ zh: '中文', en: 'English' }} testId="set-ui-lang" />
          )}
        </Row>
      </Section>
      <NsfwSection />
      {!BROWSER_ONLY && <LibrarySection />}
      {loginEnabled() && <LoginSection />}
    </Page>
  )
}

/** Server mode with a password only: drops this browser's login cookie. */
function LoginSection() {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  return (
    <Section testId="login-settings">
      <Row label={t('settings.loggedIn')}>
        {() => (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              flushDocWrites()
              void logOut()
            }}
            data-testid="log-out"
          >
            {t('settings.logOut')}
          </Button>
        )}
      </Row>
    </Section>
  )
}
