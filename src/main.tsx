import { resolveLang, setLang, t as tr } from '@/i18n'
// Stores write whole snapshots, so concurrent pages can overwrite each other; acquire pe-app before importing stores.
// Server mode (Docker) replaces that browser-tab lock with the server's lease, which covers every tab on every device
// with one rule and lets a page take over ("Open here"); see store/storage.ts.
// Hydrate backend storage before importing stores because their initializers synchronously read persisted state.
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import './index.css'
import { BootHeld } from './components/boot-held'
import { BootLogin } from './components/boot-login'
import { desktop, markPlatform, syncWindowTheme } from './lib/desktop'
import { isDarkTheme, themeMode } from './lib/theme'
import { applyTokenOverrides, loadTokenOverrides } from './lib/token-overrides'
import { BootError, handleLease, handOverLease, loadStorage, probeServerMode, safeStorage, serverMode, settleWrites, startStorage } from './store/storage'

markPlatform()
syncWindowTheme()
applyStoredLanguage()

const LOCK = 'pe-app'

let booted: Promise<unknown> | undefined
const boot = () => (booted ??= start())
const hold = () => new Promise<never>(() => {})

if (!navigator.locks) void boot()
else void probeServerMode().then((server) => (server ? void boot() : lockTab()))

function lockTab() {
  return navigator.locks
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
}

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
      if (e instanceof BootError && e.kind === 'login') {
        notice?.close()
        notice = null
        await showLogin()
        continue
      }
      if (e instanceof BootError && e.kind === 'held') {
        notice?.close()
        notice = null
        await showHeld()
        continue
      }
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
  const genIdle = () =>
    new Promise<void>((done) => {
      if (!useGen.getState().running) return done()
      const off = useGen.subscribe((s) => {
        if (s.running) return
        off()
        done()
      })
    })
  desktop?.onBeforeClose(async () => {
    useGen.setState({ closing: true })
    flushDocWrites()
    await genIdle()
    flushDocWrites()
    return settleWrites(Infinity)
  }, () => useGen.setState({ closing: false }))
  // Server mode: another page asked to take over. Like closing the desktop window, the image whose Anlas is spent comes
  // first: wait for the generation, write everything, then hand over. Reloading then shows "Open here" on this page.
  let leaving = false
  handleLease(async (event) => {
    if (leaving) return
    leaving = true
    useGen.setState({ closing: true })
    if (event === 'yield') {
      // A generation the user starts on this page meanwhile is waited for as well; the server's time limit bounds this.
      do {
        flushDocWrites()
        await genIdle()
        flushDocWrites()
        await settleWrites(30_000)
      } while (useGen.getState().running)
      await handOverLease()
    } else await genIdle()
    location.reload()
  })
  // Closing or reloading a browser tab mid-generation loses an image whose Anlas is already spent; the desktop app waits instead (above).
  if (!desktop && serverMode())
    window.addEventListener('beforeunload', (e) => {
      if (!useGen.getState().running) return
      e.preventDefault()
      e.returnValue = ''
    })
  ;(notice as Notice | null)?.close()
  if (migrated) setTimeout(() => toast(tr('boot.movedToLibrary')), 300)
}

interface Notice {
  set(title: string, sub: string): void
  close(): void
}

/** Full-window boot screen on the shell background; closing fades it out over the app. */
function bootScreen(testId: string) {
  applyTokenOverrides(loadTokenOverrides())
  applyStoredTheme()
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  return {
    render: (content: ReactNode) =>
      root.render(
        <div className="fixed inset-0 z-50 grid place-items-center bg-shell transition-opacity duration-200 data-closing:opacity-0" data-testid={testId}>
          <div className="flex animate-in flex-col items-center gap-1.5 duration-200 fade-in-0">{content}</div>
        </div>,
      ),
    close() {
      el.firstElementChild?.setAttribute('data-closing', '')
      setTimeout(() => {
        root.unmount()
        el.remove()
      }, 200)
    },
  }
}

/** Server mode, another page holds the lease: resolves once this page has taken it over. */
function showHeld() {
  const screen = bootScreen('boot-held')
  return new Promise<void>((done) => screen.render(<BootHeld onDone={() => (screen.close(), done())} />))
}

/** Server mode with a password: resolves once the login cookie is set. */
function showLogin() {
  const screen = bootScreen('boot-login')
  return new Promise<void>((done) => screen.render(<BootLogin onDone={() => (screen.close(), done())} />))
}

function showNotice(title: string, sub: string, testId: string): Notice {
  const screen = bootScreen(testId)
  const render = (t: string, s: string) =>
    screen.render(
      <>
        <p className="text-[13px] font-medium text-ink-1">{t}</p>
        {s && <p className="text-[13px] text-ink-2 tabular-nums">{s}</p>}
      </>,
    )
  render(title, sub)
  return {
    set: render,
    close: screen.close,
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
