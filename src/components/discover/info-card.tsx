import { treeLabel } from '@/lib/tree-label'
import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { WikiBlock } from '@/components/wiki-gloss'
import { countLabel } from '@/lib/tagdb'
import type { Catalog } from '@/lib/discover'
import { useWikiZh } from './data'
import type { TagEntry } from '@/types'

const CAT: Record<string, string> = { get general() { return tr('discover.infoCard.general') }, get meta() { return tr('discover.infoCard.meta') }, get character() { return tr('discover.infoCard.character') }, get copyright() { return tr('discover.infoCard.copyright') }, get artist() { return tr('discover.infoCard.artist') } }
const MAX_WORDS = 6

export function InfoCard({ t, catalog, used }: { t: TagEntry; catalog: Catalog; used?: string[] }) {
  useTranslation()
  const ups = catalog.parents.get(t.name) ?? []
  const downs = catalog.children.get(t.name) ?? []
  const atoms = catalog.atomsOf.get(t.name) ?? []
  const gloss = useWikiZh()?.gloss(t.name)
  return (
    <div className="flex flex-col gap-2" data-testid="discover-card" data-name={t.name}>
      <div>
        <div className="tn items-baseline gap-2" data-has-zh={t.zh ? '' : undefined}>
          <span className="tn-en text-[16px] font-semibold text-ink-1">{t.name}</span>
          {t.zh && <span className="tn-zh text-[13px]">{t.zh}</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="meta-chip">{t.nai ? tr('discover.infoCard.nai') : (CAT[t.category] ?? t.category)}</span>
          {atoms.map((a) => (
            <span key={a} className="meta-chip">
              {treeLabel(a)}
            </span>
          ))}
          <span className="ml-auto text-[12px] text-ink-2 tabular-nums">{t.nai ? 'NAI' : tr('discover.infoCard.posts', { count: t.count, v0: countLabel(t) })}</span>
        </div>
      </div>
      <WikiBlock key={t.name} name={t.name} gloss={gloss} />
      <dl className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-2 gap-y-1 border-t border-line pt-2 text-[12px] leading-relaxed">
        <dt className="text-ink-2">{tr('discover.infoCard.parents')}</dt>
        <dd className="text-ink-2" data-testid="discover-card-up">
          {words(ups)}
        </dd>
        <dt className="text-ink-2">{tr('discover.infoCard.children')}</dt>
        <dd className="text-ink-2" data-testid="discover-card-down">
          {words(downs)}
        </dd>
        <dt className="text-ink-2">{tr('discover.infoCard.used')}</dt>
        <dd className={used ? 'text-ink-2' : 'text-ink-3'} data-testid="discover-card-used">
          {used ? (used.length > 4 ? tr('discover.infoCard.places', { count: used.length, v0: used.slice(0, 4).join('、'), v1: used.length }) : used.join('、')) : '—'}
        </dd>
      </dl>
    </div>
  )
}

const words = (l: string[]) => (l.length ? (l.length > MAX_WORDS ? tr('discover.infoCard.moreWords', { count: l.length, v0: l.slice(0, MAX_WORDS).join(' · '), v1: l.length }) : l.join(' · ')) : '—')
