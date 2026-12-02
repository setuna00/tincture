import { treeLabel } from '@/lib/tree-label'
import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown01Icon, ArrowRight01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { customTree, LISTS, listTree, useCatalog } from '@/components/discover/data'
import { Icon } from '@/components/icon'
import { Seg } from '@/components/seg'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ancestors, UNASSIGNED_PATH, type ListNode } from '@/lib/discover'
import { addSources, DEFAULT_MIN_COUNT, type GachaPool, type PoolSource } from '@/lib/gacha'
import { cn } from '@/lib/utils'
import { useLists } from '@/store/lists'
import type { BuiltinListId } from '@/store/prefs'
import { resolveSource, sameSource } from './data'

const fmt = (n: number) => n.toLocaleString('en-US')

function Box({ on, done }: { on: boolean; done?: boolean }) {
  useTranslation()
  return (
    <span
      className={cn('grid size-3.5 shrink-0 place-items-center rounded-sm border transition-colors', on ? 'border-lamp-text bg-lamp text-lamp-ink' : 'border-line-strong', done && 'opacity-45')}
    >
      {on && <Icon icon={Tick02Icon} size={14} />}
    </span>
  )
}

const keyOf = (s: PoolSource) => (s.kind === 'list' ? `${s.list}:${s.path}` : s.kind === 'mylist' ? `m:${s.list}:${s.node}` : s.kind === 'work' ? `w:${s.work}` : 'artists')

export interface SinglePick {
  title: string
  description: string
  action: string
  current?: PoolSource
  onPick: (s: PoolSource, tags: string[], name: string) => void
}

export function AddCategoryDialog({
  open,
  onOpenChange,
  p,
  onChange,
  single,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  p: GachaPool
  onChange: (next: GachaPool) => void
  single?: SinglePick
}) {
  useTranslation()
  const catalog = useCatalog()
  const lists = useLists((s) => s.lists)
  const already = single ? (single.current ? [single.current] : []) : p.source
  const firstList = already.find((s) => s.kind === 'list') ?? p.source.find((s) => s.kind === 'list')
  const [tab, setTab] = useState<BuiltinListId | 'mine'>(firstList?.kind === 'list' ? firstList.list : 'b')
  const initial = () => new Set(already.flatMap((s) => (s.kind === 'list' ? ancestors(s.path).map((a) => `${s.list}:${a}`) : [])))
  const [opened, setOpened] = useState<Set<string>>(initial)
  const [pending, setPending] = useState<PoolSource[]>([])
  useEffect(() => {
    if (!open) return
    setPending([])
    setOpened(initial())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const added = (s: PoolSource) => !single && p.source.some((x) => sameSource(x, s))
  const isCurrent = (s: PoolSource) => !!single?.current && sameSource(single.current, s)
  const isPending = (s: PoolSource) => pending.some((x) => sameSource(x, s))
  const toggle = (s: PoolSource) => {
    if (single) return setPending(isCurrent(s) ? [] : [s])
    if (!added(s)) setPending((list) => (isPending(s) ? list.filter((x) => !sameSource(x, s)) : [...list, s]))
  }
  const titles = useRef(new Map<string, string>())
  const sizeCache = useRef(new Map<string, number>())
  const size = (s: PoolSource) => {
    const k = keyOf(s)
    let n = sizeCache.current.get(k)
    if (n === undefined && catalog) sizeCache.current.set(k, (n = resolveSource(s, catalog, lists)?.length ?? 0))
    return n ?? 0
  }
  const rows = useMemo(() => {
    const out: { node: ListNode; src: PoolSource; key: string; branch: boolean; header?: boolean }[] = []
    const walkBuiltin = (list: BuiltinListId, n: ListNode) => {
      for (const ch of n.children) {
        if (ch.atom || ch.path.startsWith(UNASSIGNED_PATH)) continue
        const key = `${list}:${ch.path}`
        const branch = ch.children.some((x) => !x.atom)
        out.push({ node: ch, src: { kind: 'list', list, path: ch.path, minCount: DEFAULT_MIN_COUNT }, key, branch })
        if (branch && opened.has(key)) walkBuiltin(list, ch)
      }
    }
    if (tab !== 'mine') walkBuiltin(tab, listTree(tab))
    else
      for (const l of lists) {
        const t = customTree(l)
        out.push({ node: { ...t, title: l.name, depth: 1 }, src: { kind: 'mylist', list: l.id, node: '' }, key: `${l.id}:`, branch: false, header: true })
        const walk = (n: ListNode) => {
          for (const ch of n.children) {
            const key = `${l.id}:${ch.path}`
            const branch = ch.children.length > 0
            out.push({ node: { ...ch, depth: ch.depth + 1 }, src: { kind: 'mylist', list: l.id, node: ch.id! }, key, branch })
            if (branch && opened.has(key)) walk(ch)
          }
        }
        walk(t)
      }
    return out
  }, [tab, opened, lists])
  const total = useMemo(() => {
    if (!catalog) return 0
    const set = new Set<string>()
    for (const s of pending) for (const t of resolveSource(s, catalog, lists) ?? []) set.add(t)
    return set.size
  }, [pending, catalog, lists])
  const confirm = () => {
    if (!catalog || !pending.length) return
    if (single) {
      const s = pending[0]
      single.onPick(s, resolveSource(s, catalog, lists) ?? [], titles.current.get(keyOf(s)) ?? '')
      return onOpenChange(false)
    }
    onChange(
      addSources(
        p,
        pending.map((s) => ({ source: s, tags: resolveSource(s, catalog, lists) ?? [] })),
        sameSource,
      ),
    )
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(640px,90vh)] flex-col gap-0 p-0 sm:max-w-[560px]" data-testid="gacha-add-category">
        <DialogHeader className="px-4 pt-4 pb-2.5">
          <DialogTitle>{single?.title ?? tr('gacha.addDialogs.addCategory')}</DialogTitle>
          <DialogDescription>{single?.description ?? tr('gacha.addDialogs.addTo', { v0: p.name })}</DialogDescription>
        </DialogHeader>
        <div className="px-4 pb-2.5">
          <Seg
            value={tab}
            onChange={setTab}
            options={{ ...(Object.fromEntries(LISTS.map((l) => [l.id, tr('gacha.addDialogs.builtIn', { v0: l.id.toUpperCase() })])) as Record<BuiltinListId, string>), mine: tr('gacha.addDialogs.myLists') }}
            testId="gacha-add-category-list"
          />
        </div>
        <div className="min-h-[280px] flex-1 overflow-auto border-y border-line p-1.5" data-testid="gacha-add-category-tree">
          {!catalog && <span className="block px-2 py-1.5 text-[12px] text-ink-3">{tr('gacha.addDialogs.loading')}</span>}
          {catalog && tab === 'mine' && !lists.length && <span className="block px-2 py-1.5 text-[12px] text-ink-2">{tr('gacha.addDialogs.noCustomListsCreateOneInTheEncyclopedia')}</span>}
          {catalog &&
            rows.map(({ node, src, key, branch, header }) => {
              if (header)
                return (
                  <span key={key} className="block px-2 pt-2 pb-1 text-[11px] font-medium text-ink-2">
                    {src.kind === 'list' ? treeLabel(node.title) : node.title}
                  </span>
                )
              const done = added(src)
              const on = done || isPending(src)
              titles.current.set(keyOf(src), src.kind === 'list' ? treeLabel(node.title) : node.title)
              return (
                <div
                  key={key}
                  className={cn('flex h-[30px] items-center gap-1.5 rounded-md pr-2.5 text-[13px]', isPending(src) && 'bg-surface-2')}
                  style={{ paddingLeft: 8 + (node.depth - 1) * 20 }}
                >
                  <button
                    type="button"
                    className="grid w-3 place-items-center text-ink-2"
                    onClick={() => branch && setOpened((o) => (o.has(key) ? new Set([...o].filter((x) => x !== key)) : new Set([...o, key])))}
                    tabIndex={branch ? 0 : -1}
                    aria-label={branch ? (opened.has(key) ? tr('gacha.addDialogs.collapse') : tr('gacha.addDialogs.expand')) : undefined}
                  >
                    {branch && <Icon icon={opened.has(key) ? ArrowDown01Icon : ArrowRight01Icon} size={14} />}
                  </button>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left disabled:cursor-default"
                    onClick={() => toggle(src)}
                    disabled={done}
                    role="checkbox"
                    aria-checked={on}
                    data-testid="gacha-add-category-node"
                    data-path={src.kind === 'list' ? src.path : src.kind === 'mylist' ? src.node : ''}
                  >
                    <Box on={on} done={done} />
                    <span className={cn('truncate', done ? 'text-ink-3' : 'text-ink-1')}>{src.kind === 'list' ? treeLabel(node.title) : node.title}</span>
                    {done && <span className="text-[11px] text-ink-2">{tr('gacha.addDialogs.added')}</span>}
                    {isCurrent(src) && <span className="text-[11px] text-ink-2">{tr('gacha.addDialogs.current')}</span>}
                    <span className="ml-auto text-[11px] text-ink-2 tabular-nums">{fmt(size(src))}</span>
                  </button>
                </div>
              )
            })}
        </div>
        <DialogFooter className="flex-row items-center px-4 py-2.5 sm:justify-start">
          <span className="text-[12px] text-ink-2" data-testid="gacha-add-category-summary">
            {single ? (pending.length ? tr('gacha.addDialogs.tags', { v0: fmt(total), count: total }) : tr('gacha.addDialogs.selectACategory')) : pending.length ? tr('gacha.addDialogs.selectedCategoriesTags', { v0: pending.length, v1: fmt(total) }) : tr('gacha.addDialogs.selectCategories')}
          </span>
          <span className="flex-1" />
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tr('gacha.addDialogs.cancel')}
          </Button>
          <Button onClick={confirm} disabled={!pending.length} data-testid="gacha-add-category-ok">
            {single?.action ?? tr('gacha.addDialogs.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
