import { t as tr } from '@/i18n'
import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { claimLease } from '@/store/storage'

/** Server mode: another page holds the write lease. "Open here" waits for it to finish writing, then loads this page. */
export function BootHeld({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  // The line keeps its text while it fades out; `shown` alone hides it.
  const [line, setLine] = useState<{ text: string; error: boolean }>({ text: '', error: false })
  const [shown, setShown] = useState(false)
  const claim = async () => {
    if (busy) return
    setBusy(true)
    setLine({ text: tr('boot.waitingForOtherPage'), error: false })
    setShown(true)
    const r = await claimLease()
    if (r === 'ok') return onDone()
    setBusy(false)
    if (r === 'offline') setLine({ text: tr('common.localServiceUnavailable'), error: true })
    else setShown(false)
  }
  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-[13px] font-medium text-ink-1">{tr('boot.openInOtherPage')}</p>
      <Button disabled={busy} onClick={() => void claim()} data-testid="lease-claim">{tr('boot.openHere')}</Button>
      {/* The line keeps its height so the screen does not jump when it appears. */}
      <p role="status" className={cn('h-4 text-[12px] transition-opacity duration-200', line.error ? 'text-danger' : 'text-ink-2', shown ? 'opacity-100' : 'opacity-0')} aria-hidden={!shown} data-testid="lease-status">
        {line.text}
      </p>
    </div>
  )
}
