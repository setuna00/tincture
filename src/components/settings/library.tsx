import { t as tr } from '@/i18n'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { cn } from 'cn'
import { composing } from '@/components/draft-field'
import { Section, Collapse } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { Tip } from '@/components/tip'
import { useGen } from '@/store/gen'
import { desktop } from '@/lib/desktop'
import { changeLibraryDir, libraryDir, revealLibraryDir, serverMode } from '@/store/storage'
import { flushDocWrites } from '@/store/tabs'

/** Library folder section of the General page; hidden in browser-only builds. */
export function LibrarySection() {
  useTranslation()
  const [dir] = useState(libraryDir)
  const fixed = serverMode()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Switching libraries reloads the page and would lose an in-flight image after Anlas is spent, so block it during generation.
  const running = useGen((s) => !!s.running)
  const input = useRef<HTMLInputElement>(null)
  const edit = async () => {
    let next = dir
    if (desktop) {
      const picked = await desktop.pickFolder(dir)
      if (!picked) return
      next = picked
    }
    setDraft(next)
    setError('')
    setEditing(true)
    requestAnimationFrame(() => input.current?.select())
  }
  const same = draft.trim() === dir
  const blocked = running ? tr('settings.cannotChangeWhileGenerating') : same ? tr('settings.sameLibraryFolder') : null
  const apply = async () => {
    if (busy || !draft.trim() || same || useGen.getState().running) return
    setBusy(true)
    flushDocWrites()
    const r = await changeLibraryDir(draft)
    if ('error' in r) {
      setError(r.error)
      setBusy(false)
      input.current?.focus()
      return
    }
    location.reload()
  }
  return (
    <Section title={tr('settings.gallery')} sub={tr('settings.libraryHint')} testId="library-settings">
      <div className="flex items-start gap-6 px-4 py-3 max-md:flex-col max-md:gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[13px] text-ink-1">{tr('settings.libraryFolder')}</span>
          <span className="font-mono text-[12px] break-all text-ink-2" data-testid="library-dir">
            {dir}
          </span>
        </div>
        {/* In server mode the folder is the container's volume: it cannot be changed here or opened on this machine. */}
        {!fixed && (
          <div className="flex shrink-0 gap-2 pt-0.5">
            <Button variant="outline" size="sm" onClick={() => void revealLibraryDir().catch(() => toast.error(tr('common.cannotOpenLibrary')))} data-testid="library-reveal">{tr('settings.openExplorer')}</Button>
            <Button variant="outline" size="sm" disabled={editing} onClick={() => void edit()} data-testid="library-change">{tr('settings.change')}</Button>
          </div>
        )}
      </div>
      <Collapse open={editing} testId="library-edit">
        <div className="flex flex-col gap-1.5 pr-4 pb-3 pl-10" onKeyDown={(e) => e.key === 'Escape' && !composing(e) && setEditing(false)}>
          <div className="flex items-center gap-2">
            <input
              ref={input}
              className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-2/60 px-2 font-mono text-[12px] text-ink-1 outline-none focus:border-lamp-text aria-invalid:border-danger"
              value={draft}
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              onChange={(e) => (setDraft(e.target.value), setError(''))}
              onKeyDown={(e) => e.key === 'Enter' && !composing(e) && void apply()}
              aria-label={tr('settings.newLibraryFolder')}
              data-testid="library-input"
            />
            <Tip label={blocked}>
              <span className="flex">
                <Button size="sm" disabled={!draft.trim() || !!blocked} onClick={() => void apply()} data-testid="library-apply">{tr('settings.useFolder')}</Button>
              </span>
            </Tip>
            <Button variant="ghost" size="sm" className="text-ink-2" onClick={() => setEditing(false)} data-testid="library-cancel">{tr('common.cancel')}</Button>
          </div>
          <span className={cn('text-[12px]', error ? 'text-danger' : 'text-ink-2')} data-testid="library-hint">
            {error || tr('settings.switchLibraryHint')}
          </span>
        </div>
      </Collapse>
    </Section>
  )
}
