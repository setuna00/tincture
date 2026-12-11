import { t as tr } from '@/i18n'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { t } from '@/i18n'
import { PaneHeader } from '@/components/assistant/panel'
import { toast } from 'sonner'
import { AiChat02Icon, AiImageIcon, FileAddIcon, InformationCircleIcon, Key01Icon, PencilEdit02Icon, Settings02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import type { IconSvgElement } from '@hugeicons/react'
import { DefaultSettingsCards } from '@/components/settings-panel'
import { AboutSettings } from '@/components/settings/about'
import { AccountSettings } from '@/components/settings/account'
import { AiSettings } from '@/components/settings/ai'
import { EditorSettings } from '@/components/settings/editor'
import { GenSettings } from '@/components/settings/gen'
import { GeneralSettings } from '@/components/settings/general'
import { Page } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tip } from '@/components/tip'
import { isV5Default } from '@/lib/doc-defaults'
import { clearSettingsPage, pendingSettingsPage, pendingSettingsTarget, type SettingsPageId } from '@/lib/settings-nav'
import { BROWSER_ONLY } from '@/store/storage'
import { usePrefs } from '@/store/prefs'

const ALL_PAGES: readonly { id: SettingsPageId; title: string; icon: IconSvgElement }[] = [
  { id: 'general', get title() { return t('settings.general') }, icon: Settings02Icon },
  { id: 'account', get title() { return tr('settings.account') }, icon: Key01Icon },
  { id: 'gen', get title() { return tr('settings.generation') }, icon: AiImageIcon },
  { id: 'defaults', get title() { return tr('settings.newDocument') }, icon: FileAddIcon },
  { id: 'editor', get title() { return tr('settings.editor') }, icon: PencilEdit02Icon },
  { id: 'ai', title: 'AI', icon: AiChat02Icon },
  { id: 'about', get title() { return tr('settings.about') }, icon: InformationCircleIcon },
]
const PAGES = ALL_PAGES.filter((g) => !BROWSER_ONLY || g.id !== 'ai')

const NARROW = '(max-width: 767.98px)'
const subscribeNarrow = (cb: () => void) => {
  const mq = matchMedia(NARROW)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => matchMedia(NARROW).matches)

// Radix renders an aria-hidden input next to each switch; it is not a control to land on.
const FOCUSABLE = ':is(input, button, select, textarea):not([disabled], [aria-hidden="true"], [tabindex="-1"]), a[href], [tabindex]:not([tabindex="-1"])'

function flash(el: HTMLElement) {
  const on = `color-mix(in oklab, ${getComputedStyle(el).getPropertyValue('--accent')} 24%, transparent)`
  return el.animate([{ backgroundColor: on }, { backgroundColor: on, offset: 0.31 }, { backgroundColor: 'transparent' }], { duration: 1600, easing: 'ease-out' })
}

export function SettingsPage() {
  useTranslation()
  const [jumpTo] = useState(() => PAGES.find((x) => x.id === pendingSettingsPage())?.id ?? null)
  const [target] = useState(pendingSettingsTarget)
  const [active, setActive] = useState<SettingsPageId>(jumpTo ?? 'account')
  const narrow = useNarrow()
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    clearSettingsPage()
    if (!jumpTo) return
    const el = body.current?.querySelector<HTMLElement>(`[data-jump-target="${target || 'true'}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'nearest' })
    // Focus the row's input (the token field), else its first control, so keyboard and screen-reader users land where the highlight is.
    const controls = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
    const control = (!target && controls.find((c) => c.tagName === 'INPUT')) || controls[0]
    control?.focus({ preventScroll: true })
    const a = flash(el)
    return () => a.cancel() // React StrictMode reruns effects; cancel the first animation so highlights do not stack.
  }, [jumpTo, target])
  return (
    <div className="relative flex h-full min-h-0" data-testid="settings-page">
      <div className="wco-backdrop bg-work" />
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-line bg-shell max-md:w-14" data-testid="settings-nav">
        <PaneHeader title={<span className="max-md:hidden">{tr('settings.title')}</span>} cornerLeft />
        <nav className="flex flex-col gap-0.5 p-2">
          {PAGES.map((g) => (
            <Tip key={g.id} label={narrow ? g.title : undefined} side="right" sideOffset={6}>
              <button
                type="button"
                className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-ink-2 transition-colors duration-(--dur-fast) hover:bg-surface-2 hover:text-ink-1 data-[active]:bg-surface-2 data-[active]:font-medium data-[active]:text-ink-1 max-md:justify-center max-md:px-0"
                data-active={active === g.id ? '' : undefined}
                onClick={() => setActive(g.id)}
                aria-label={g.title}
                aria-current={active === g.id ? 'page' : undefined}
                data-testid={`settings-nav-${g.id}`}
              >
                <Icon icon={g.icon} size={16} className="shrink-0" />
                <span className="truncate max-md:hidden">{g.title}</span>
              </button>
            </Tip>
          ))}
        </nav>
        <p className="mt-auto border-t border-line px-3 py-2 text-[11px] leading-relaxed text-ink-2 max-md:hidden">{tr('settings.allPages')}</p>
      </aside>
      <ScrollArea key={active} className="h-full min-w-0 flex-1 bg-work">
        <div
          ref={body}
          className="animate-in duration-180 ease-(--ease-out) fade-in-0 slide-in-from-bottom-1 motion-reduce:slide-in-from-bottom-0"
          data-page={active}
          data-testid="app-settings"
        >
          {active === 'general' && <GeneralSettings />}
          {active === 'account' && <AccountSettings />}
          {active === 'gen' && <GenSettings />}
          {active === 'defaults' && (
            <Page title={tr('settings.newDocument')} sub={tr('settings.newDocumentsOnly')} action={<ResetDefaults />} testId="doc-defaults">
              <DefaultSettingsCards />
            </Page>
          )}
          {active === 'editor' && <EditorSettings />}
          {active === 'ai' && <AiSettings />}
          {active === 'about' && <AboutSettings />}
        </div>
      </ScrollArea>
    </div>
  )
}

function ResetDefaults() {
  useTranslation()
  const saved = usePrefs((s) => s.docDefaults)
  const set = usePrefs((s) => s.set)
  const reset = () => {
    set({ docDefaults: null })
    toast(tr('settings.defaultsRestored'), { action: { label: tr('common.undo'), onClick: () => set({ docDefaults: saved }) } })
  }
  return (
    <Button variant="ghost" size="sm" className="text-ink-2" disabled={isV5Default(saved)} onClick={reset} data-testid="doc-defaults-reset">{tr('settings.restoreDefaults')}</Button>
  )
}
