import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { fetchSubscription, NaiError, type NaiAccount } from '@/lib/nai-api'
import { DEFAULT_FILENAME_TEMPLATE } from '@/lib/filename-template'
import { safeStorage } from './storage'

export const TRANSPARENCY_BG = ['checker', 'checkerLight', 'checkerDark', 'none', 'black', 'white', 'gray', 'red', 'green', 'blue', 'custom'] as const
export type TransparencyBg = (typeof TRANSPARENCY_BG)[number]

export interface NaiSettings {
  token: string
  alwaysShowOpus: boolean
  stream: boolean
  rawIntermediates: boolean
  imageFormat: 'png' | 'webp'
  transparencyBg: TransparencyBg
  transparencyColor: string
  /** NAI alpha mode is true for Straight and false for Premultiplied; transparent-image requests send this flag. */
  straightAlpha: boolean
  filenameTemplateOn: boolean
  filenameTemplate: string
  confirmSpend: boolean
}

export type AccountState =
  | { status: 'none' }
  | { status: 'checking'; account?: NaiAccount }
  | { status: 'ok'; account: NaiAccount }
  | { status: 'error'; error: 'unauthorized' | 'network' | 'server'; account?: NaiAccount }

export type TokenRejection = 'unauthorized' | 'network' | 'server'

interface NaiState extends NaiSettings {
  account: AccountState
  set(patch: Partial<Omit<NaiSettings, 'token'>>): void
  setToken(token: string): void
  /** Check a token with NAI first; the stored token changes only when NAI accepts it and `wanted()` still holds ('stale' otherwise). */
  replaceToken(token: string, wanted?: () => boolean): Promise<'ok' | 'stale' | TokenRejection>
  refresh(): Promise<void>
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const NAI_DEFAULTS: NaiSettings = {
  token: '',
  alwaysShowOpus: true,
  stream: !reducedMotion(),
  rawIntermediates: false,
  imageFormat: 'png',
  transparencyBg: 'checker',
  transparencyColor: '#808080',
  straightAlpha: true,
  filenameTemplateOn: false,
  filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
  confirmSpend: true,
}

let seq = 0

export const useNai = create<NaiState>()(
  persist(
    (set, get) => ({
      ...NAI_DEFAULTS,
      account: { status: 'none' },
      set: (patch) => set(patch),
      setToken: (token) => {
        const next = token.trim()
        if (next !== get().token) set({ token: next, account: { status: 'none' } })
        void get().refresh()
      },
      replaceToken: async (token, wanted = () => true) => {
        const next = token.trim()
        try {
          const account = await fetchSubscription(next)
          if (!wanted()) return 'stale'
          ++seq // A refresh of the old token still in flight must not overwrite the new account.
          set({ token: next, account: { status: 'ok', account } })
          return 'ok'
        } catch (e) {
          const kind = e instanceof NaiError ? e.kind : 'network'
          return kind === 'unauthorized' || kind === 'network' ? kind : 'server'
        }
      },
      refresh: async () => {
        const token = get().token
        const my = ++seq
        if (!token) {
          set({ account: { status: 'none' } })
          return
        }
        const prev = get().account
        const kept = prev.status === 'ok' ? prev.account : prev.status !== 'none' ? prev.account : undefined
        set({ account: { status: 'checking', account: kept } })
        try {
          const account = await fetchSubscription(token)
          if (my === seq) set({ account: { status: 'ok', account } })
        } catch (e) {
          if (my !== seq) return
          const kind = e instanceof NaiError ? e.kind : 'network'
          set({ account: { status: 'error', error: kind === 'unauthorized' || kind === 'network' ? kind : 'server', account: kind === 'unauthorized' ? undefined : kept } })
        }
      },
    }),
    {
      name: 'pe:nai',
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s): NaiSettings => ({
        token: s.token,
        alwaysShowOpus: s.alwaysShowOpus,
        stream: s.stream,
        rawIntermediates: s.rawIntermediates,
        imageFormat: s.imageFormat,
        transparencyBg: s.transparencyBg,
        transparencyColor: s.transparencyColor,
        straightAlpha: s.straightAlpha,
        filenameTemplateOn: s.filenameTemplateOn,
        filenameTemplate: s.filenameTemplate,
        confirmSpend: s.confirmSpend,
      }),
    },
  ),
)

export const useConnected = () => useNai((s) => s.token !== '')

export const accountOf = (a: AccountState): NaiAccount | null => (a.status === 'none' ? null : (a.account ?? null))
// A routine refresh keeps the same token's account while checking; setToken() clears it when the token changes,
// so a new token is never priced with the old account's free tier.
export const pricingAccount = ({ account }: NaiState): NaiAccount | null => accountOf(account)

if (typeof window !== 'undefined') queueMicrotask(() => void useNai.getState().refresh())
