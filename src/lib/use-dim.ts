import { useEffect } from 'react'

let layers = 0

export function acquireDim() {
  if (++layers === 1) document.documentElement.dataset.dim = ''
  return () => {
    if (--layers === 0) delete document.documentElement.dataset.dim
  }
}

export function useDim() {
  useEffect(acquireDim, [])
}
