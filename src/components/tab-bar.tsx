import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useStore } from 'zustand'
import { MouseSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { toast } from 'sonner'
import { Add01Icon, ArrowDown01Icon, Cancel01Icon, GitForkIcon, PencilEdit02Icon } from '@hugeicons/core-free-icons'
import { useAfterMenu } from '@/components/after-menu'
import { useDraftField } from '@/components/draft-field'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Sortable, SortableContent, SortableItem } from '@/components/ui/sortable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Tip } from '@/components/tip'
import { cn } from '@/lib/utils'
import { requestCloseAllTabs, requestCloseTab } from '@/store/save-close'
import { getDocStore, useTabs, useTabUnsaved } from '@/store/tabs'

const COMPRESSED_WIDTH = 120

// activate() blurs the focused field first, so a half-edited section text box commits before its tab unmounts.
const activateTab = (id: string) => useTabs.getState().activate(id)

export function TabBar() {
  useTranslation()
  const order = useTabs((s) => s.order)
  const activeId = useTabs((s) => s.activeId)
  const starts = useTabs((s) => s.starts)
  const { newTab, reorder } = useTabs.getState()
  const scroller = useRef<HTMLDivElement>(null)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }))

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    scroller.current?.querySelector(`[data-tab-id="${activeId}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, order.length])

  const [tabW, setTabW] = useState(200)
  const [heldWidth, setHeldWidth] = useState<number | null>(null)
  const width = Math.min(tabW, heldWidth ?? Infinity)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const check = () => {
      const row = el.parentElement!
      const rs = getComputedStyle(row)
      const ss = getComputedStyle(el)
      const others = [...row.children].reduce((w, c) => c === el ? w : w + (c as HTMLElement).offsetWidth, 0)
      const room = row.clientWidth - parseFloat(rs.paddingLeft) - parseFloat(rs.paddingRight) - others
        - parseFloat(ss.paddingLeft) - parseFloat(ss.paddingRight)
      const gaps = parseFloat(ss.columnGap) * Math.max(0, order.length - 1)
      setTabW(Math.min(200, Math.max(96, Math.floor((room - gaps) / Math.max(1, order.length)))))
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el.parentElement!)
    return () => ro.disconnect()
  }, [order.length])

  return (
    <div
      className="app-drag col-span-2 col-start-1 row-start-1 flex h-9 min-w-0 items-end bg-shell pr-[max(0.375rem,var(--wco-w))] pl-[max(0.375rem,var(--wco-lx))] shadow-[inset_0_-1px_0_var(--line)]"
      data-testid="tab-row"
      data-compressed={width < COMPRESSED_WIDTH ? '' : undefined}
      onPointerLeave={() => setHeldWidth(null)}
      onMouseDownCapture={(e) => {
        const el = e.target as HTMLElement
        if (el.closest('.tab-item') && (e.button === 1 || (e.button === 0 && el.closest('.tab-close')))) {
          setHeldWidth(width)
        }
      }}
    >
      <Sortable value={order} onValueChange={reorder} orientation="horizontal" sensors={sensors} flatCursor>
        <SortableContent ref={scroller} style={{ '--tab-w': `${width}px` } as CSSProperties} className="flex min-w-0 items-end gap-0 self-stretch overflow-x-auto pr-2 pl-1 [scrollbar-width:none]" data-testid="tab-bar" role="tablist">
          {order.map((id) => (
            <SortableItem key={id} value={id} asHandle className="tab-item flex shrink-0" data-tab-id={id}>
              {starts.includes(id) ? <StartTabButton id={id} active={id === activeId} /> : <TabButton id={id} active={id === activeId} />}
            </SortableItem>
          ))}
        </SortableContent>
      </Sortable>
      <div className="flex shrink-0 items-center self-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="size-7 rounded-full text-ink-2 hover:bg-(--tab-hover)" onClick={() => newTab()} aria-label={tr('shell.newTab')} data-testid="new-tab">
              <Icon icon={Add01Icon} size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{tr('shell.newTabHint')}</TooltipContent>
        </Tooltip>
      </div>
      <AllTabsMenu />
    </div>
  )
}

function AllTabsMenu() {
  useTranslation()
  const order = useTabs((s) => s.order)
  const activeId = useTabs((s) => s.activeId)
  const starts = useTabs((s) => s.starts)
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="ml-auto shrink-0 self-center text-ink-2 data-[state=open]:bg-surface-2 data-[state=open]:text-ink-1" aria-label={tr('shell.allTabs')} data-testid="all-tabs">
              <Icon icon={ArrowDown01Icon} size={16} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{tr('shell.allTabs')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>{tr('shell.openTabCount', { v0: order.length })}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={activeId} onValueChange={activateTab}>
          {order.map((id) => (
            <DropdownMenuRadioItem key={id} value={id} className="text-[13px]" data-testid="all-tabs-item">
              <span className="truncate">{starts.includes(id) ? tr('shell.newTab') : <DocTitle id={id} />}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={order.length === 1 && starts.includes(order[0])} onSelect={() => void requestCloseAllTabs()} data-testid="all-tabs-close-all">
          <Icon size={14} icon={Cancel01Icon} />
          {tr('shell.closeAll')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DocTitle({ id }: { id: string }) {
  return <>{useStore(getDocStore(id), (s) => s.doc.meta.title)}</>
}

const TAB_CLASS =
  'tab-face group relative isolate mb-0 flex h-9 w-full min-w-0 cursor-default items-center gap-1.5 pr-3 pl-3 text-[12px] text-ink-2 transition-colors duration-(--dur) hover:text-ink-1 data-[active]:font-medium data-[active]:text-ink-1'

function CloseButton({ id, unsaved = false }: { id: string; unsaved?: boolean }) {
  useTranslation()
  return (
    <button
      type="button"
      className="tab-close ml-auto grid size-[18px] shrink-0 place-items-center rounded-full transition-[background-color,color] duration-(--dur-fast) hover:bg-line-strong hover:text-ink-1"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => void requestCloseTab(id)}
      aria-label={tr('shell.closeTab')}
      data-unsaved={unsaved ? '' : undefined}
      data-testid="close-tab"
    >
      <Icon icon={Cancel01Icon} size={14} className={cn('col-start-1 row-start-1 transition-opacity duration-(--dur-fast)', unsaved && 'opacity-0 group-hover:opacity-100')} />
      <span
        className={cn('col-start-1 row-start-1 size-[7px] rounded-full bg-ink-3/60 transition-opacity duration-(--dur-fast)', unsaved ? 'group-hover:opacity-0' : 'opacity-0')}
        data-testid="tab-unsaved-dot"
      />
    </button>
  )
}

function StartTabButton({ id, active }: { id: string; active: boolean }) {
  useTranslation()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="tab"
          aria-selected={active}
          data-testid="tab"
          data-active={active ? '' : undefined}
          className={TAB_CLASS}
          onMouseDown={(e) => (e.button === 1 ? (e.preventDefault(), void requestCloseTab(id)) : e.button === 0 && activateTab(id))}
        >
          <span className="truncate" data-testid="tab-title">{tr('shell.newTab')}</span>
          <CloseButton id={id} />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40" onCloseAutoFocus={(e) => e.preventDefault()} data-testid="tab-menu">
        <ContextMenuItem onSelect={() => void requestCloseTab(id)} data-testid="tab-menu-close">
          <Icon size={14} icon={Cancel01Icon} />
          {tr('shell.close')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function TabButton({ id, active }: { id: string; active: boolean }) {
  useTranslation()
  const store = getDocStore(id)
  const title = useStore(store, (s) => s.doc.meta.title)
  const forkedFrom = useStore(store, (s) => s.doc.meta.forkedFrom)
  const parentTitle = useTabs((s) => {
    if (!forkedFrom) return null
    const open = s.order.find((t) => !s.starts.includes(t) && getDocStore(t).getState().doc.meta.docId === forkedFrom.docId)
    return open ? getDocStore(open).getState().doc.meta.title : (forkedFrom.title ?? null)
  })
  const [renaming, setRenaming] = useState(false)
  const menu = useAfterMenu({ refocus: false })
  const unsaved = useTabUnsaved(id)

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Tip label={forkedFrom ? tr('shell.forkedFrom', { v0: title, v1: parentTitle ?? tr('shell.closedTab') }) : title}>
          <div
            role="tab"
            aria-selected={active}
            data-testid="tab"
            data-active={active ? '' : undefined}
            data-unsaved={unsaved ? '' : undefined}
            className={TAB_CLASS}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                void requestCloseTab(id)
              } else if (e.button === 0) activateTab(id)
            }}
            onDoubleClick={() => setRenaming(true)}
          >
            {forkedFrom && <Icon icon={GitForkIcon} size={14} className="shrink-0 text-ink-2" />}
            {renaming ? (
              <RenameInput value={title} onDone={(v) => (setRenaming(false), v && store.getState().setTitle(v))} />
            ) : (
              <span className="truncate" data-testid="tab-title">
                {title}
              </span>
            )}
            <CloseButton id={id} unsaved={unsaved} />
          </div>
        </Tip>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40" onCloseAutoFocus={menu.onCloseAutoFocus} data-testid="tab-menu">
        <ContextMenuItem onSelect={() => menu.later(() => setRenaming(true))} data-testid="tab-menu-rename">
          <Icon size={14} icon={PencilEdit02Icon} />
          {tr('common.rename')}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => {
            useTabs.getState().forkTab(id)
            toast(tr('shell.tabForked'), { id: 'fork-tab' })
          }}
          data-testid="tab-menu-fork"
        >
          <Icon size={14} icon={GitForkIcon} />
          fork
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void requestCloseTab(id)} data-testid="tab-menu-close">
          <Icon size={14} icon={Cancel01Icon} />
          {tr('shell.close')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const field = useDraftField({ value, onCommit: (t) => onDone(t || null), onCancel: () => onDone(null) })
  return (
    <input
      autoFocus
      className="w-0 min-w-0 flex-1 rounded-sm bg-surface-2 px-1 text-ink-1 outline-none"
      {...field.props}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        field.props.onKeyDown(e)
      }}
      data-testid="tab-rename"
    />
  )
}
