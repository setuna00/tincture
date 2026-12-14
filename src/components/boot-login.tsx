import { t as tr } from '@/i18n'
import { useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { logIn } from '@/store/storage'

/** Server mode login on the boot screen; rendered before stores load, so it reads only storage helpers. */
export function BootLogin({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  // The text stays while it fades out; `shown` alone hides it.
  const [error, setError] = useState('')
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const submit = async () => {
    if (busy || !password) return
    setBusy(true)
    const r = await logIn(password)
    if (r.ok) return onDone()
    setBusy(false)
    setShown(true)
    setError(r.error === 'wrong' ? tr('boot.wrongPassword') : r.error === 'limited' ? tr('boot.tooManyAttempts', { count: r.minutes }) : tr('common.localServiceUnavailable'))
    requestAnimationFrame(() => input.current?.select())
  }
  return (
    <form
      className="flex flex-col items-center gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <p className="text-[13px] font-medium text-ink-1">{tr('boot.enterPassword')}</p>
      <div className="flex items-center gap-2">
        <Input
          ref={input}
          type="password"
          autoFocus
          autoComplete="current-password"
          aria-label={tr('boot.password')}
          aria-invalid={shown ? true : undefined}
          aria-describedby="boot-login-error"
          className="w-56 text-[13px] md:text-[13px]"
          value={password}
          onChange={(e) => (setPassword(e.target.value), setShown(false))}
          data-testid="login-password"
        />
        <Button type="submit" disabled={busy || !password} data-testid="login-submit">{tr('boot.logIn')}</Button>
      </div>
      {/* The line keeps its height so the form does not jump when an error appears. */}
      <p id="boot-login-error" role="alert" className={cn('h-4 text-[12px] text-danger transition-opacity duration-200', shown ? 'opacity-100' : 'opacity-0')} aria-hidden={!shown} data-testid="login-error">
        {error}
      </p>
    </form>
  )
}
