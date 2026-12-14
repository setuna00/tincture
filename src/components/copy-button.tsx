import { useTranslation } from 'react-i18next'
import { writeClipboardText } from '@/lib/clipboard'
import { t as tr } from '@/i18n'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export async function copyText(text: string, what: string) {
  try {
    await writeClipboardText(text)
    toast.success(tr('common.copiedItem', { v0: what }))
    return true
  } catch {
    toast.error(tr('common.clipboardDenied'))
    return false
  }
}

export function CopyButton({
  text,
  what,
  label = tr('common.copy'),
  size = 'xs',
  className,
  testId,
}: {
  text: string
  what: string
  label?: string
  size?: 'xs' | 'default'
  className?: string
  testId?: string
}) {
  useTranslation()
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(false), 1200)
    return () => clearTimeout(t)
  }, [done])
  return (
    <Button
      variant="outline"
      size={size}
      className={cn('gap-1 text-ink-2 data-[done]:border-lamp-text data-[done]:text-lamp-text', className)}
      data-done={done ? '' : undefined}
      disabled={!text}
      onClick={async (e) => {
        e.stopPropagation()
        setDone(await copyText(text, what))
      }}
      data-testid={testId}
    >
      <Icon icon={done ? Tick02Icon : Copy01Icon} size={14} />
      {done ? tr('common.copied') : label}
    </Button>
  )
}
