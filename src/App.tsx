import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { useStore } from 'zustand'
import { AppRail, PAGES, type Page } from '@/components/app-rail'
import { AiImportHost } from '@/components/ai-import'
import { NaiImportHost } from '@/components/nai-import'
import { AccountStatus } from '@/components/gen/account-status'
import { Toaster } from '@/components/ui/sonner'
import { ConfirmHost } from '@/components/confirm'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ArtistsHint, ArtistsPage } from '@/pages/artists-page'
import { EditorPage } from '@/pages/editor-page'
import { GalleryHint, GalleryPage } from '@/pages/gallery-page'
import { LibraryHint, LibraryPage } from '@/pages/library-page'
import { Playground } from '@/pages/playground'
import { DiscoverHint, DiscoverPage } from '@/pages/discover-page'
import { readPage, goToPage } from '@/lib/route'
import { subscribePanelFocus, TEXT_HINT } from '@/lib/status-hints'
import { GachaHint, GachaPage } from '@/pages/gacha-page'
import { SettingsPage } from '@/pages/settings-page'
import { startAgentBridge } from '@/store/agent'
import { useAssistantMode } from '@/store/assistant-mode'
import { allSections, findChip, findSection } from '@/store/doc'
import { useDnd } from '@/store/dnd'
import { usePrefs } from '@/store/prefs'
import { RELEASE } from '@/store/seed'
import { getDocStore, useTabs } from '@/store/tabs'
import { useUi } from '@/store/ui'

export const VERSION = __APP_VERSION__

function usePage(): [Page, (p: Page) => void] {
  const [page, setPage] = useState<Page>(() => readPage(PAGES))
  useEffect(() => {
    const on = () => setPage(readPage(PAGES))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return [page, goToPage]
}

export default function App() {
  const [page, setPage] = usePage()
  useHotkeys('mod+s', (e) => e.preventDefault(), { enableOnFormTags: true, enableOnContentEditable: true })
  useEffect(startAgentBridge, [])

  return (
    <TooltipProvider delayDuration={500}>
      <div className="grid h-full min-h-0 grid-cols-[var(--rail-w)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_24px] bg-shell">
        <AppRail page={page} onPage={setPage} />
        <main className="min-h-0 min-w-0">
          {page === 'editor' && <EditorPage />}
          {page === 'gallery' && <GalleryPage />}
          {page === 'discover' && <DiscoverPage />}
          {page === 'gacha' && <GachaPage />}
          {page === 'artists' && <ArtistsPage />}
          {page === 'library' && <LibraryPage />}
          {!RELEASE && page === 'playground' && <Playground />}
          {page === 'settings' && <SettingsPage />}
        </main>
        <StatusBar page={page} />
      </div>
      <NaiImportHost />
      <AiImportHost />
      <Toaster position="bottom-center" offset={page === 'gacha' ? { bottom: 100 } : undefined} />
      <ConfirmHost />
    </TooltipProvider>
  )
}

function StatusBar({ page }: { page: Page }) {
  useTranslation()
  const activeId = useTabs((s) => s.activeId)
  const isStart = useTabs((s) => s.starts.includes(s.activeId))
  return (
    <footer className="flex min-w-0 items-center gap-4 border-t border-line bg-shell px-3 text-[12px] whitespace-nowrap text-ink-2 tabular-nums" data-testid="status-bar">
      {page === 'editor' && (isStart ? <span>{tr('shell.newTab')}</span> : <DocStatus id={activeId} />)}
      {page === 'editor' && !isStart && <StatusHint id={activeId} />}
      {page === 'editor' && isStart && <StatusText state="start" />}
      {page === 'gacha' && <GachaHint />}
      {page === 'gallery' && <GalleryHint />}
      {page === 'library' && <LibraryHint />}
      {page === 'discover' && <DiscoverHint />}
      {page === 'artists' && <ArtistsHint />}
      <span className="ml-auto flex items-center gap-4">
        <AccountStatus />
        <span>{VERSION}</span>
      </span>
    </footer>
  )
}

const HINTS = {
  get 'drag-chip'() { return tr('shell.dragChip') },
  get 'drag-section'() { return tr('shell.dragSection') },
  get 'drag-character'() { return tr('shell.dragCharacter') },
  get 'drag-template'() { return tr('shell.dragTemplate') },
  get 'drag-char-template'() { return tr('shell.dragCharacterTemplate') },
  get 'drag-random-char'() { return tr('shell.dragRandomCharacter') },
  get 'drag-artist'() { return tr('shell.dragArtist') },
  get tag() { return tr('shell.tagHint') },
  get multi() { return tr('shell.multiHint') },
  get text() { return TEXT_HINT },
  get section() { return tr('shell.sectionHint') },
  get random() { return tr('shell.randomHint') },
  get 'random-tag'() { return tr('shell.randomTagHint') },
  get character() { return tr('shell.characterHint') },
  get none() { return tr('shell.editorHint') },
  get start() { return tr('shell.startHint') },
} as const

const libraryActive = () => !!document.querySelector<HTMLElement>('[data-assist-library]:not([inert]):is(:hover, :focus-within)')?.checkVisibility()
const chatActive = () => !!document.querySelector<HTMLElement>('[data-ai-chat]:not([inert]):is(:hover, :focus-within)')?.checkVisibility()

function StatusText({ state }: { state: keyof typeof HINTS }) {
  useTranslation()
  const active = useSyncExternalStore(subscribePanelFocus, libraryActive)
  const chat = useSyncExternalStore(subscribePanelFocus, chatActive)
  const sendKey = usePrefs((s) => s.chatSendKey)
  const characters = usePrefs((s) => s.libraryTab === 'characters')
  const library = active && (state === 'none' || state === 'start')
  const hint =
    state === 'start'
      ? tr('shell.libraryStartHint')
      : characters
        ? tr('shell.libraryCharacterHint')
        : tr('shell.libraryBlockHint')
  return (
    <span className="truncate max-sm:hidden" data-testid="status-hint" data-state={chat ? 'ai-chat' : library ? 'library' : state}>
      {chat ? (sendKey === 'enter' ? tr('shell.chatEnterHint') : tr('shell.chatShiftHint')) : library ? hint : HINTS[state]}
    </span>
  )
}

function StatusHint({ id }: { id: string }) {
  const key = useDnd((s) => (s.dragging ? (`drag-${s.dragging}` as const) : null))
  const mode = useAssistantMode()
  const textEditing = useUi((s) => s.textEditing)
  const sel = textEditing ? 'text' : mode === 'library' ? 'none' : mode
  const focus = useUi((s) => s.focusSectionId)
  const chip = useUi((s) => s.selectedChipId)
  const random = useStore(getDocStore(id), (s) => (sel === 'section' && focus ? !!findSection(s.doc, focus)?.section.random : sel === 'tag' && chip ? !!findChip(s.doc, chip)?.section.random : false))
  const state = key ?? (random ? (sel === 'tag' ? 'random-tag' : 'random') : sel)
  return (
    <StatusText state={state} />
  )
}

function DocStatus({ id }: { id: string }) {
  useTranslation()
  const store = getDocStore(id)
  const past = useStore(store.temporal, (s) => s.pastStates.length)
  const future = useStore(store.temporal, (s) => s.futureStates.length)
  const chips = useStore(store, (s) => allSections(s.doc).reduce((n, sec) => n + sec.chips.length, 0))
  return (
    <>
      <span data-testid="history-count">{tr('shell.historyCount', { v0: past, v1: future })}</span>
      <span>{tr('common.tagCount', { count: chips })}</span>
    </>
  )
}
