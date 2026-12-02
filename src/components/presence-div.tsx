import type { ComponentPropsWithRef } from 'react'
import { motion, useIsPresent, useReducedMotion } from 'motion/react'

type Props = Pick<ComponentPropsWithRef<'div'>, 'children' | 'className' | 'ref'> & { collapse?: boolean }

export function PresenceDiv({ collapse, ...props }: Props) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  const hidden = collapse ? { height: 0, opacity: 0, overflow: 'hidden' } : { opacity: 0 }
  return (
    <motion.div {...props} inert={!present} initial={hidden} exit={hidden}
      animate={collapse ? { height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } } : { opacity: 1 }}
      transition={{ duration: reduced ? 0 : collapse ? 0.18 : 0.16, ease: [0.2, 0, 0, 1] }}
    />
  )
}
