import { t as tr } from '@/i18n'
import type { ReactElement } from 'react'
import { Tip } from '@/components/tip'
import { canCopyImage } from '@/lib/clipboard'

/** Over plain HTTP the image copy item is disabled; a disabled menu item gets no hover, so the wrapper carries the reason. */
export function ImageCopyTip({ children }: { children: ReactElement }) {
  if (canCopyImage()) return children
  return (
    <Tip side="right" label={tr('common.cannotCopyImageOverHttp')}>
      <div>{children}</div>
    </Tip>
  )
}
