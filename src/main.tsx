import { resolveLang, setLang, t as tr } from '@/i18n'
// Stores write whole snapshots, so concurrent pages can overwrite each other; acquire pe-app before importing stores.
// Hydrate backend storage before importing stores because their initializers synchronously read persisted state.
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import './index.css'
import { desktop, markPlatform, syncWindowTheme } from './lib/desktop'
import { isDarkTheme, themeMode } from './lib/theme'
import { applyTokenOverrides, loadTokenOverrides } from './lib/token-overrides'
import { BootError, loadStorage, safeStorage, settleWrites, startStorage } from './store/storage'

markPlatform()
syncWindowTheme()
applyStoredLanguage()

const LOCK = 'pe-app'

let booted: Promise<unknown> | undefined
const boot = () => (booted ??= start())
const hold = () => new Promise<never>(() => {})

if (!navigator.locks) void boot()
else
  navigator.locks
    .request(LOCK, { ifAvailable: true }, (lock) => {
      if (lock) {
        void boot()
        return hold()
      }
      const notice = loadStorage()
        .catch(() => {})
        .then(() => {
          applyStoredLanguage()
          return showNotice(tr('boot.otherBrowserTab'), tr('boot.loadAfterTabCloses'), 'other-tab')
        })
      void navigator.locks.request(LOCK, () => {
        void boot().finally(() => void notice.then((n) => n.close()))
        return hold()
      })
    })
    .catch(boot)

async function start() {
  let notice: Notice | null = null
  let migrated = null
  for (;;) {
    try {
      migrated = await startStorage(() => {
        applyStoredLanguage()
        notice ??= showNotice(tr('boot.movingToLibrary'), '', 'migrating')
        return (done, total) => notice?.set(tr('boot.movingToLibrary'), `${done} / ${total}`)
      })
      break
    } catch (e) {
      if (e instanceof BootError) {
        const [title, sub] =
          e.kind === 'offline'
            ? [tr('common.localServiceUnavailable'), tr('boot.loadAfterServiceStarts')]
            : e.kind === 'locked'
              ? [tr('boot.libraryLocked'), tr('boot.loadAfterWindowCloses')]
              : [tr('common.cannotOpenLibrary'), e.dir ?? '']
        if (notice) notice.set(title, sub)
        else notice = showNotice(title, sub, 'boot-error')
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      console.error(e)
      const msg = tr('boot.cannotMoveToLibrary')
      if (notice) notice.set(msg, tr('boot.browserDataKept'))
      else showNotice(msg, tr('boot.browserDataKept'), 'boot-error')
      return hold()
    }
  }
  applyStoredLanguage()
  const { ready } = await import('./boot')
  const [, { flushDocWrites }, { useGen }] = await Promise.all([ready, import('./store/tabs'), import('./store/gen')])
  // Wait for generation and all document/image/chat writes before allowing Electron to exit; unload keepalive cannot guarantee persistence.
  desktop?.onBeforeClose(async () => {
    useGen.setState({ closing: true })
    flushDocWrites()
    if (useGen.getState().running)
      await new Promise<void>((done) => {
        const off = useGen.subscribe((s) => {
          if (s.running) return
          off()
          done()
        })
      })
    flushDocWrites()
    return settleWrites(Infinity)
  }, () => useGen.setState({ closing: false }))
  ;(notice as Notice | null)?.close()
  if (migrated) setTimeout(() => toast(tr('boot.movedToLibrary')), 300)
}

interface Notice {
  set(title: string, sub: string): void
  close(): void
}

function showNotice(title: string, sub: string, testId: string): Notice {
  applyTokenOverrides(loadTokenOverrides())
  applyStoredTheme()
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  const render = (t: string, s: string) =>
    root.render(
      <div className="fixed inset-0 z-50 grid place-items-center bg-shell transition-opacity duration-200 data-closing:opacity-0" data-testid={testId}>
        <div className="flex animate-in flex-col items-center gap-1.5 duration-200 fade-in-0">
          <p className="text-[13px] font-medium text-ink-1">{t}</p>
          {s && <p className="text-[13px] text-ink-2 tabular-nums">{s}</p>}
        </div>
      </div>,
    )
  render(title, sub)
  return {
    set: render,
    close() {
      el.firstElementChild?.setAttribute('data-closing', '')
      setTimeout(() => {
        root.unmount()
        el.remove()
      }, 200)
    },
  }
}

/** Read theme without importing stores, which must wait for storage hydration and the app lock. */
function applyStoredTheme() {
  let theme = 'system'
  try {
    let raw = safeStorage.getItem('pe:prefs')
    try {
      raw ??= localStorage.getItem('pe:prefs')
    } catch {
    }
    theme = (JSON.parse(raw ?? '{}') as { state?: { theme?: string } }).state?.theme ?? theme
  } catch {
  }
  const root = document.documentElement
  const forced = root.getAttribute('data-theme')
  root.classList.toggle('dark', isDarkTheme(theme, forced))
  root.dataset.themeMode = themeMode(theme, forced)
}

/** Boot notices must respect language preferences without importing unhydrated stores. */
function applyStoredLanguage() {
  let lang: 'system' | 'zh' | 'en' = 'system'
  try {
    let raw = safeStorage.getItem('pe:prefs')
    try { raw ??= localStorage.getItem('pe:prefs') } catch { /* Storage may be unavailable. */ }
    const value = (JSON.parse(raw ?? '{}') as { state?: { uiLang?: string } }).state?.uiLang
    if (value === 'zh' || value === 'en') lang = value
  } catch { /* Use the system language when preferences cannot be read. */ }
  void setLang(resolveLang(lang))
}
