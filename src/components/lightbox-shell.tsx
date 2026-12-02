import type { MouseEventHandler, ReactNode } from 'react'
import { ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { Icon } from '@/components/icon'
import { DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useDim } from '@/lib/use-dim'

interface ShellProps {
  title: string
  description: string
  closeLabel: string
  testId: string
  className: string
  onClick?: MouseEventHandler<HTMLDivElement>
  onClose: () => void
  onStep?: (delta: number) => void
  children: ReactNode
  counter: ReactNode
}

export function LightboxShell({ title, description, testId, className, onClick, children, ...controls }: ShellProps) {
  return (
    <DialogContent
      showCloseButton={false}
      overlayClassName="bg-black/80 supports-backdrop-filter:backdrop-blur-xs"
      className={`inset-0 top-0 left-0 h-dvh w-screen max-w-none translate-x-0 translate-y-0 rounded-none bg-transparent p-0 ring-0 duration-200 sm:max-w-none ${className}`}
      onClick={onClick}
      onEscapeKeyDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') controls.onStep?.(-1)
        else if (e.key === 'ArrowRight') controls.onStep?.(1)
      }}
      data-testid={testId}
    >
      <DialogTitle className="sr-only">{title}</DialogTitle>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      {children}
      <LightboxControls {...controls} />
    </DialogContent>
  )
}

function LightboxControls({ onStep, counter, onClose, closeLabel }: Pick<ShellProps, 'onStep' | 'counter' | 'onClose' | 'closeLabel'>) {
  const { t } = useTranslation()
  // The portal mounts these controls only while the dialog is visible, including its exit animation.
  useDim()
  return (
    <>
      {onStep && (['left', 'right'] as const).map((side) => (
        <button
          key={side}
          type="button"
          className={`absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/70 ${side === 'left' ? 'left-4' : 'right-4'}`}
          onClick={() => onStep(side === 'left' ? -1 : 1)}
          aria-label={side === 'left' ? t('artists.artistMedia.previousImage') : t('artists.artistMedia.nextImage')}
          data-testid={side === 'left' ? 'lightbox-prev' : 'lightbox-next'}
        >
          <Icon icon={side === 'left' ? ArrowLeft01Icon : ArrowRight01Icon} size={18} />
        </button>
      ))}
      {counter}
      <button
        type="button"
        className="absolute top-[calc(1rem+var(--wco-h))] right-4 grid size-9 place-items-center rounded-full bg-black/45 text-white transition-colors hover:bg-black/70"
        onClick={onClose}
        aria-label={closeLabel}
        data-testid="lightbox-close"
      >
        <Icon icon={Cancel01Icon} size={16} />
      </button>
    </>
  )
}
