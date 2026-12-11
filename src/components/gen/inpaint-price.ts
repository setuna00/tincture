import { useMemo } from 'react'
import { useStore } from 'zustand'
import { maxSamplesForSize } from '@/lib/nai-api'
import { inpaintPrice, inpaintSize } from '@/lib/nai-inpaint'
import type { GenImage } from '@/store/gen'
import { useInpaint } from '@/store/inpaint'
import { pricingAccount, useNai } from '@/store/nai'
import { getDocStore } from '@/store/tabs'

export function useInpaintPrice(tabId: string, img: GenImage): { price: number; n: number }
export function useInpaintPrice(tabId: string, img: GenImage | null): { price: number; n: number } | null
export function useInpaintPrice(tabId: string, img: GenImage | null) {
  const doc = useStore(getDocStore(tabId), (s) => s.doc)
  const account = useNai(pricingAccount)
  const strength = useInpaint((s) => s.strength)
  return useMemo(() => {
    if (!img) return null
    const size = inpaintSize(img.width, img.height)
    const n = Math.min(doc.settings.gen.nSamples ?? 1, maxSamplesForSize(size.width, size.height))
    return { price: inpaintPrice(doc.settings, size, n, strength, account), n }
  }, [img, doc, strength, account])
}
