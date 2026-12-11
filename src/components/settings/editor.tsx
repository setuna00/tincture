import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { ArtistWeightsSection } from '@/components/settings/artist-weights'
import { CharactersSection } from '@/components/settings/content'
import { Page } from '@/components/settings/kit'

/** What the editor writes into prompts: extra genders for characters and artist random weights. */
export function EditorSettings() {
  useTranslation()
  return (
    <Page title={tr('settings.editor')} testId="editor-settings">
      <CharactersSection />
      <ArtistWeightsSection />
    </Page>
  )
}
