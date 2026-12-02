import { t as tr } from '@/i18n'
import { ARTIST_ALGO_LABEL } from '@/lib/artist-rank'
import type { ArtistSortBy } from '@/store/prefs'

export const EASE = [0.2, 0.8, 0.2, 1] as const

export interface Row {
  name: string
  count: number
  missing?: boolean
}

export const sortLabels = (): Record<ArtistSortBy, string> => ({ ...ARTIST_ALGO_LABEL, name: tr('artists.artistsPage.name'), added: tr('artists.artistsPage.dateAdded') })
export const SORT_DEFAULT_DESC: Record<ArtistSortBy, boolean> = { count: true, rep: true, hit: true, total: true, name: false, added: true }
