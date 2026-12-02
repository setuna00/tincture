import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useMemo } from 'react'
import { toast } from 'sonner'
import { Alert02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { aliasFixes, naiDupChips } from '@/lib/cleanup'
import { cn } from '@/lib/utils'
import { useActions, useDoc } from '@/store/context'
import { useLibrary } from '@/store/library'

const listed = (xs: string[], n = 6) =>
  xs
    .slice(0, n)
    .map((x) => x.replace(/ /g, ' '))
    .join('、') + (xs.length > n ? tr('editor.cleanupMenu.andInTotal', { v0: xs.length }) : '')

export function CleanupMenu() {
  useTranslation()
  const doc = useDoc((s) => s.doc)
  const actions = useActions()
  const variants = useLibrary((s) => s.variants)
  const fixes = useMemo(() => aliasFixes(doc, variants), [doc, variants])
  const dups = useMemo(() => naiDupChips(doc), [doc])
  const total = fixes.length + dups.length
  const fixAliases = () => {
    actions.updateChips(fixes.map((f) => ({ id: f.id, patch: { text: f.to, type: f.type } })))
    toast.success(tr('editor.cleanupMenu.replacedAliasesWithOfficialTags', { count: fixes.length }), { description: tr('editor.cleanupMenu.ctrlZToUndo', { v0: listed(fixes.map((f) => `${f.from} → ${f.to}`), 3) }) })
  }
  const removeDups = () => {
    actions.removeChips(dups.map((c) => c.id))
    toast.success(tr('editor.cleanupMenu.removedTagsDuplicatedByNai', { count: dups.length }), { description: tr('editor.cleanupMenu.ctrlZToUndo', { v0: listed(dups.map((c) => c.text), 4) }) })
  }
  const summary = [dups.length && tr('editor.cleanupMenu.duplicatedByNai', { v0: dups.length }), fixes.length && tr('editor.cleanupMenu.aliases', { count: fixes.length })].filter(Boolean).join(' · ')
  return (
    <div
      className={cn(
        'grid transition-[grid-template-columns,opacity,margin] duration-200 ease-(--ease-out) motion-reduce:transition-none',
        total ? 'grid-cols-[1fr] opacity-100' : '-mr-3 grid-cols-[0fr] opacity-0',
      )}
      aria-hidden={!total}
      inert={!total}
    >
      <div className="min-w-0 overflow-hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Tip label={tr('editor.cleanupMenu.cleanupAvailable', { v0: summary })}>
              <Button variant="ghost" size="sm" className="gap-1 text-warn hover:text-warn aria-expanded:text-warn" aria-label={tr('editor.cleanupMenu.cleanUp')} data-testid="cleanup-button">
                <Icon icon={Alert02Icon} size={14} />
                <span className="tabular-nums">{total}</span>
              </Button>
            </Tip>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52" data-testid="cleanup-menu">
            <Tip side="left" label={dups.length ? tr('editor.cleanupMenu.removeTagsAddedAutomaticallyByNaiDuring', { v0: listed(dups.map((c) => c.text)) }) : undefined}>
              <DropdownMenuItem disabled={!dups.length} onSelect={removeDups} data-testid="remove-nai-dups">
                {tr('editor.cleanupMenu.deduplicateNaiTags')}<DropdownMenuShortcut className="tabular-nums">{dups.length}</DropdownMenuShortcut>
              </DropdownMenuItem>
            </Tip>
            <Tip side="left" label={fixes.length ? tr('editor.cleanupMenu.weightUnchanged', { v0: listed(fixes.map((f) => `${f.from} → ${f.to}`)) }) : undefined}>
              <DropdownMenuItem disabled={!fixes.length} onSelect={fixAliases} data-testid="fix-aliases">
                {tr('editor.cleanupMenu.replaceAliasesWithOfficialTags')}<DropdownMenuShortcut className="tabular-nums">{fixes.length}</DropdownMenuShortcut>
              </DropdownMenuItem>
            </Tip>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
