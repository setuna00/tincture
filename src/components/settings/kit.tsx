import { useId, type ReactNode } from 'react'
import { cn } from 'cn'

export function Page({ title, sub, action, testId, children }: { title: string; sub?: string; action?: ReactNode; testId?: string; children: ReactNode }) {
  return (
    <div className="flex max-w-[860px] flex-col gap-7 px-8 pt-7 pb-16 max-md:px-4" data-testid={testId}>
      <header className="flex min-w-0 items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="text-[20px] font-semibold text-ink-1">{title}</h1>
          {sub && <p className="text-[12px] text-ink-2">{sub}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      {children}
    </div>
  )
}

export function Section({ title, sub, testId, jump, children }: { title?: string; sub?: string; testId?: string; jump?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      {title && (
        <div className="flex items-baseline gap-2 px-1">
          <h2 className="text-[13px] font-semibold text-ink-1">{title}</h2>
          {sub && <span className="text-[12px] text-ink-2">{sub}</span>}
        </div>
      )}
      <div className="divide-y divide-line overflow-hidden rounded-lg border border-line-strong" data-jump-target={jump}>
        {children}
      </div>
    </section>
  )
}

export function Row({ label, hint, note, aside, indent, children }: {
  label: string
  hint?: string
  note?: string
  /** A second note that folds in and out with `show`. */
  aside?: { text: string; show: boolean; testId?: string }
  indent?: boolean
  children: (ids: { labelId: string; describedBy?: string }) => ReactNode
}) {
  const labelId = useId()
  const hintId = useId()
  const noteId = useId()
  const asideId = useId()
  const describedBy = [hint && hintId, note && noteId, aside?.show && asideId].filter(Boolean).join(' ') || undefined
  return (
    <div className={cn('flex items-start gap-6 px-4 py-3 max-md:flex-col max-md:gap-2', indent && 'pl-10')}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span id={labelId} className="text-[13px] text-ink-1">{label}</span>
        {hint && (
          <span id={hintId} className="text-[12px] text-ink-2" data-testid="settings-hint">
            {hint}
          </span>
        )}
        {note && <span id={noteId} className="text-[12px] text-ink-3">{note}</span>}
        {aside && (
          // -mt-1 cancels the column gap while folded; the inner pt-1 restores it when open.
          <div className="-mt-1">
            <Collapse open={aside.show} testId={aside.testId}>
              <span id={asideId} className="block pt-1 text-[12px] text-ink-3">{aside.text}</span>
            </Collapse>
          </div>
        )}
      </div>
      <div className="shrink-0 pt-0.5">{children({ labelId, describedBy })}</div>
    </div>
  )
}

export function Collapse({ open, children, testId }: { open: boolean; children: ReactNode; testId?: string }) {
  return (
    <div
      className="grid transition-[grid-template-rows,opacity] duration-200"
      style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0 }}
      inert={!open}
      data-open={open ? '' : undefined}
      data-testid={testId}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 shrink-0 text-[12px] text-ink-2">{label}</span>
      {children}
    </div>
  )
}
