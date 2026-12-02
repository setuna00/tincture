import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { VERSION } from '@/App'
import { Page, Section } from '@/components/settings/kit'
import { Tip } from '@/components/tip'
import { DATA_DATE_GROUPS, DATA_DATES, KIND_LABEL, type DataDateRow } from '@/lib/data-dates'

export function AboutSettings() {
  useTranslation()
  return (
    <Page title={tr('settings.about')}>
      <Section>
        <div className="flex items-baseline gap-6 px-4 py-3">
          <span className="flex-1 text-[13px] text-ink-1">{tr('settings.version')}</span>
          <span className="text-[13px] text-ink-2 tabular-nums" data-testid="about-version">
            {VERSION}
          </span>
        </div>
      </Section>
      <Section title={tr('settings.dataDates')} testId="data-dates">
        {DATA_DATE_GROUPS.map((g) => (
          <div key={g.title} className="px-4 pt-2.5 pb-2">
            <div className="pb-1 text-(length:--fs-label) font-semibold tracking-(--tracking-label) text-ink-2">{g.title}</div>
            {g.rows.map((r) => (
              <DateRow key={r.key} row={r} />
            ))}
          </div>
        ))}
      </Section>
    </Page>
  )
}

function DateRow({ row: { key, label, source, kind } }: { row: DataDateRow }) {
  return (
    <div
      className="grid grid-cols-[13rem_minmax(0,1fr)_auto] items-baseline gap-x-4 py-1 max-md:grid-cols-[minmax(0,1fr)_auto] max-md:py-1.5"
      data-testid="data-date-row"
      data-key={key}
    >
      <span className="text-[13px] text-ink-1 max-md:col-start-1 max-md:row-start-1">{label}</span>
      <Tip label={source}>
        <span className="truncate text-[12px] text-ink-2 max-md:col-span-2 max-md:row-start-2">
          {source}
        </span>
      </Tip>
      <span className="flex items-baseline gap-1.5 max-md:col-start-2 max-md:row-start-1">
        <span className="text-[12px] text-ink-2">{KIND_LABEL[kind]}</span>
        <span className="w-[10ch] text-[12px] text-ink-2 tabular-nums" data-testid="data-date-value">
          {DATA_DATES[key] ?? '—'}
        </span>
      </span>
    </div>
  )
}
