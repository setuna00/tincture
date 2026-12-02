import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { Anlas } from '@/components/anlas'
import type { RefCost } from '@/lib/nai-refs'

export function PriceParts({ parts, label = tr('settings.generate') }: { parts: RefCost & { gen: number }; label?: string }) {
  useTranslation()
  const row = (name: string, n: number) => (
    <span className="flex items-center justify-between gap-4">
      {name}
      <Anlas n={n} />
    </span>
  )
  return (
    <span className="flex min-w-36 flex-col gap-0.5" data-testid="gen-price-parts">
      {row(label, parts.gen)}
      {parts.encode > 0 && row(tr('gen.price.encodeCount', { count: parts.encodeCount, v0: parts.encodeCount }), parts.encode)}
      {parts.extraVibes > 0 && row(tr('gen.price.extraVibes'), parts.extraVibes)}
      {parts.characters > 0 && row(tr('editor.refImages.refMeta.character.name'), parts.characters)}
    </span>
  )
}
