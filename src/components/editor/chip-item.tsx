import { t as tr } from '@/i18n'
import { writeClipboardText } from '@/lib/clipboard'
import { useTranslation } from 'react-i18next'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AddSquareIcon,
  AlertCircleIcon,
  ArrowUpDownIcon,
  Copy01Icon,
  Delete02Icon,
  FolderExportIcon,
  HashtagIcon,
  LinkSquare02Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  ViewIcon,
  ViewOffSlashIcon,
} from '@hugeicons/core-free-icons'
import { useSelectedLock } from './random-ops'
import { MENU_WEIGHT_PRESETS } from '@/components/assistant/weight'
import { useAfterMenu } from '@/components/after-menu'
import { Icon } from '@/components/icon'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { KanbanItem } from '@/components/ui/kanban'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { chipLiteral, exportString, WEIGHT_STEP, WEIGHT_STEP_COARSE } from '@/lib/nai'
import { dupIndex } from '@/lib/nai-length'
import { lookupTag, relatedTags } from '@/lib/tagdb'
import { allBoxes, boxKey, findChip, findSection, sectionList } from '@/store/doc'
import { useActions, useDoc, useDocStore } from '@/store/context'
import { useDnd } from '@/store/dnd'
import { useUi } from '@/store/ui'
import type { Chip, Interaction, TagEntry } from '@/types'
import { boxLabel, sectionTint, sectionVars } from './labels'
import { ChipFace, WeightSeg, chipAttrs, tagStatus } from './chip-face'
import { targetsOf, useGroupOps, weighable } from './group-ops'
import { AltChip, useGuesses } from './guesses'
import { TagSuggest, useTagSuggest } from './tag-suggest'
import { replaceChipText } from './replace-chip'

function DupMark({ places }: { places?: string }) {
  useTranslation()
  const icon = <Icon icon={AlertCircleIcon} size={14} />
  return (
    <span className="chip-dup" data-on={places ? '' : undefined} aria-hidden={!places} data-testid="chip-dup">
      {places ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="grid place-items-center">{icon}</span>
          </TooltipTrigger>
          <TooltipContent side="top" data-testid="chip-dup-tip">
            {tr('editor.chipItem.duplicateOf', { places })}</TooltipContent>
        </Tooltip>
      ) : (
        icon
      )}
    </span>
  )
}

export const ChipItem = memo(function ChipItem({ chip, sectionId, locked }: { chip: Chip; sectionId: string; locked?: boolean }) {
  useTranslation()
  const actions = useActions()
  const [editW, setEditW] = useState<number | null>(null)
  const editing = editW !== null
  const ref = useRef<HTMLDivElement>(null)
  const startEdit = () => setEditW(ref.current?.getBoundingClientRect().width ?? 0)
  const menu = useAfterMenu({ refocus: false })
  const stopEdit = () => setEditW(null)
  const literal = chipLiteral(chip)
  const store = useDocStore()
  const ops = useGroupOps()
  const drop = useDnd((s) => (s.hint?.markId === chip.id ? s.hint.side : null))
  const ghost = useDnd((s) => s.ghosts.includes(chip.id))
  const selected = useUi((s) => s.selectedChipIds.includes(chip.id))
  const dup = useDoc((s) => dupIndex(s.doc).chips.get(chip.id)?.join('、'))
  // NovelAI exports Text: without weights or interaction prefixes, so do not offer those controls.
  const textBlock = chip.type === 'textrender'

  // React wheel listeners are passive; a native listener is required to prevent page scrolling.
  useEffect(() => {
    const el = ref.current
    if (!el || editing || !selected || textBlock) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // Windows reports Shift+wheel as horizontal deltaX.
      const d = e.deltaY || e.deltaX
      if (!d) return
      const step = e.shiftKey ? WEIGHT_STEP_COARSE : WEIGHT_STEP
      const ids = targetsOf(chip.id)
      actions.adjustWeight(ids.length > 1 ? weighable(store.getState().doc, ids) : ids, d < 0 ? step : -step)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [actions, store, chip.id, editing, selected, textBlock])

  const copy = async () => {
    const text = exportString([{ id: '', name: '', color: 'slate', muted: false, chips: [{ ...chip, disabled: false }] }])
    try {
      await writeClipboardText(text)
      toast.success(tr('editor.chipItem.copied', { v0: text }))
    } catch {
      toast.error(tr('common.clipboardDenied'))
    }
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={editing}>
        <KanbanItem
          value={chip.id}
          asHandle={!editing}
          asChild
          ref={ref}
          className="chip"
          {...chipAttrs(chip)}
          data-editing={editing ? '' : undefined}
          data-multiline={editing && textBlock ? '' : undefined}
          data-drop={drop ?? undefined}
          data-selected={selected ? '' : undefined}
          data-ghost={ghost ? '' : undefined}
          data-dup={dup ? '' : undefined}
          data-locked={locked ? '' : undefined}
          data-tag-chip=""
          data-testid="chip"
          style={editing ? { minWidth: editW } : undefined}
          onClick={(e) => {
            e.stopPropagation()
            const ui = useUi.getState()
            if (e.ctrlKey || e.metaKey) return ui.toggleChip(chip.id)
            if (e.shiftKey) {
              const list = findSection(store.getState().doc, sectionId)?.section.chips ?? []
              const a = list.findIndex((c) => c.id === ui.anchorChipId)
              const b = list.findIndex((c) => c.id === chip.id)
              return a < 0 ? ui.selectRange([chip.id], chip.id) : ui.selectRange(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((c) => c.id))
            }
            ui.select(chip.id, sectionId)
          }}
          onDoubleClick={(e) => {
            if (editing || e.ctrlKey || e.metaKey || e.shiftKey) return
            if ((e.target as HTMLElement).closest('.chip-w')) actions.setWeight([chip.id], 1)
            else startEdit()
          }}
          onKeyDown={(e) => {
            if (editing) return
            if (e.key === 'Delete' || e.key === 'Backspace') {
              e.stopPropagation()
              ops.remove(targetsOf(chip.id))
            }
            if (e.key === 'Enter' || e.key === 'F2') startEdit()
          }}
        >
          <div>
            <DupMark places={dup} />
            {editing ? (
              <>
                <WeightSeg weight={chip.weight} />
                <span className="chip-body">
                  {textBlock ? <TextBlockEditor chip={chip} onDone={stopEdit} /> : <ChipEditor chip={chip} sectionId={sectionId} onDone={stopEdit} />}
                </span>
              </>
            ) : (
              <ChipFace chip={chip} />
            )}
            {locked !== undefined && (
              <span className="chip-pin" data-on={locked ? '' : undefined} aria-label={locked ? tr('editor.chipItem.locked') : undefined} aria-hidden={!locked} data-testid={locked ? 'chip-pin' : undefined}>
                <Icon icon={PinIcon} size={10} />
              </span>
            )}
            <button
              type="button"
              className="chip-x"
              aria-label={tr('common.delete')}
              tabIndex={-1}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                ops.remove([chip.id])
              }}
            >
              <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
                <path d="M1 1l6 6M7 1L1 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </KanbanItem>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-52"
        onCloseAutoFocus={menu.onCloseAutoFocus}
        onEscapeKeyDown={(e) => e.stopPropagation()}
        // React portal clicks still bubble to the section; stop them from replacing the chip selection.
        onClick={(e) => e.stopPropagation()}
        data-testid="chip-menu"
      >
        <ChipMenuBody chipId={chip.id}>
        <ContextMenuLabel className="truncate text-ink-3">{literal}</ContextMenuLabel>
        <ContextMenuItem onSelect={() => menu.later(startEdit)}>
          <Icon size={14} icon={PencilEdit02Icon} />
          {tr('editor.chipItem.edit')}<ContextMenuShortcut>{tr('editor.chipItem.doubleClick')}</ContextMenuShortcut>
        </ContextMenuItem>
        {!textBlock && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Icon size={14} icon={ArrowUpDownIcon} />
              {tr('editor.chipItem.weight')}<span className="ml-auto font-mono text-[11px] text-ink-2">{chip.weight}</span>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-36">
              <ContextMenuItem onSelect={() => actions.setWeight([chip.id], 1)}>
                {tr('editor.chipItem.resetTo1')}<ContextMenuShortcut>{tr('editor.chipItem.doubleClickTheNumber')}</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
              {MENU_WEIGHT_PRESETS.map((w) => (
                <ContextMenuItem key={w} onSelect={() => actions.setWeight([chip.id], w)} className="font-mono">
                  {w}
                </ContextMenuItem>
              ))}
              <ContextMenuSeparator />
              <ContextMenuLabel className="font-normal text-ink-3">{tr('editor.chipItem.scrollWhenSelected005Shift0')}</ContextMenuLabel>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuItem onSelect={() => actions.toggleDisabled([chip.id])}>
          <Icon size={14} icon={chip.disabled ? ViewIcon : ViewOffSlashIcon} />
          {chip.disabled ? tr('editor.chipItem.enable') : tr('editor.chipItem.disableExcludeFromExport')}
        </ContextMenuItem>
        <LockMenu ids={[chip.id]} />
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Icon size={14} icon={FolderExportIcon} />
            {tr('editor.chipItem.moveTo')}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="max-h-80 w-56 overflow-y-auto">
            <MoveTargets ids={[chip.id]} />
          </ContextMenuSubContent>
        </ContextMenuSub>
        {!textBlock && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <Icon size={14} icon={HashtagIcon} />
              {tr('editor.chipItem.interactionPrefix')}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-40">
              <ContextMenuRadioGroup
                value={chip.type === 'interaction' ? (chip.interaction ?? 'mutual') : 'none'}
                onValueChange={(v) =>
                  v === 'none'
                    ? actions.updateChip(chip.id, { type: 'tag', interaction: undefined })
                    : actions.updateChip(chip.id, { type: 'interaction', interaction: v as Interaction })
                }
              >
                <ContextMenuRadioItem value="none">{tr('settings.none')}</ContextMenuRadioItem>
                <ContextMenuRadioItem value="source">
                  <span className="font-mono">source#</span>{tr('editor.chipItem.active')}</ContextMenuRadioItem>
                <ContextMenuRadioItem value="target">
                  <span className="font-mono">target#</span>{tr('editor.chipItem.passive')}</ContextMenuRadioItem>
                <ContextMenuRadioItem value="mutual">
                  <span className="font-mono">mutual#</span>{tr('editor.chipItem.mutual')}</ContextMenuRadioItem>
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={copy}>
          <Icon size={14} icon={Copy01Icon} />
          {tr('common.copy')}</ContextMenuItem>
        {(chip.type === 'tag' || chip.type === 'artist' || chip.type === 'interaction') && (
          <ContextMenuItem
            onSelect={() =>
              window.open(`https://danbooru.donmai.us/wiki_pages/${encodeURIComponent(chip.text.replace(/ /g, '_'))}`, '_blank', 'noopener')
            }
          >
            <Icon size={14} icon={LinkSquare02Icon} />
            {tr('editor.chipItem.viewWiki')}</ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={() => ops.remove([chip.id])}>
          <Icon size={14} icon={Delete02Icon} />
          {tr('common.delete')}<ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
        </ChipMenuBody>
      </ContextMenuContent>
    </ContextMenu>
  )
})

function ChipMenuBody({ chipId, children }: { chipId: string; children: React.ReactNode }) {
  useTranslation()
  const group = useUi((s) => (s.selectedChipIds.length > 1 && s.selectedChipIds.includes(chipId) ? s.selectedChipIds : null))
  return group ? <GroupMenu ids={group} /> : children
}

function GroupMenu({ ids }: { ids: string[] }) {
  useTranslation()
  const actions = useActions()
  const store = useDocStore()
  const ops = useGroupOps()
  const allOff = useDoc((s) => ids.every((id) => findChip(s.doc, id)?.chip.disabled))
  const weights = () => weighable(store.getState().doc, ids)
  return (
    <>
      <ContextMenuLabel className="text-ink-3" data-testid="chip-menu-group">
        {ids.length}{tr('editor.chipItem.tags')}</ContextMenuLabel>
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Icon size={14} icon={ArrowUpDownIcon} />
          {tr('editor.chipItem.weight')}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-40">
          <ContextMenuItem onSelect={() => actions.setWeight(weights(), 1)}>{tr('editor.chipItem.resetAllTo1')}</ContextMenuItem>
          <ContextMenuSeparator />
          {MENU_WEIGHT_PRESETS.map((w) => (
            <ContextMenuItem key={w} onSelect={() => actions.setWeight(weights(), w)} className="font-mono">
              {w}
            </ContextMenuItem>
          ))}
          <ContextMenuSeparator />
          <ContextMenuLabel className="font-normal text-ink-3">{tr('editor.chipItem.scroll005EachShift025')}</ContextMenuLabel>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem onSelect={() => actions.toggleDisabled(ids)}>
        <Icon size={14} icon={allOff ? ViewIcon : ViewOffSlashIcon} />
        {allOff ? tr('editor.chipItem.enable') : tr('editor.chipItem.disableExcludeFromExport')}
      </ContextMenuItem>
      <LockMenu ids={ids} />
      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <Icon size={14} icon={FolderExportIcon} />
          {tr('editor.chipItem.moveTo')}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-h-80 w-56 overflow-y-auto">
          <MoveTargets ids={ids} />
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem onSelect={() => ops.extract(ids)} data-testid="chip-menu-extract">
        <Icon size={14} icon={AddSquareIcon} />
        {tr('editor.chipItem.extractToNewBlock')}</ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onSelect={() => ops.remove(ids)}>
        <Icon size={14} icon={Delete02Icon} />
        {tr('editor.chipItem.delete')}{ids.length}{tr('editor.chipItem.items')}<ContextMenuShortcut>Del</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  )
}

function MoveTargets({ ids }: { ids: string[] }) {
  useTranslation()
  const doc = useDoc((s) => s.doc)
  const actions = useActions()
  return (
    <>
      {allBoxes(doc).map((box) => {
        const list = sectionList(doc, box)
        if (!list.length) return null
        return (
          <div key={boxKey(box)}>
            <ContextMenuLabel className="font-normal text-ink-3">{boxLabel(doc, box)}</ContextMenuLabel>
            {list.map((s) => (
              <ContextMenuItem key={s.id} disabled={ids.every((id) => s.chips.some((c) => c.id === id))} onSelect={() => actions.moveChips(ids, s.id)}>
                <span className="size-2 rounded-full" style={{ background: sectionTint(s.color) }} />
                {s.name}
              </ContextMenuItem>
            ))}
          </div>
        )
      })}
    </>
  )
}

function TextBlockEditor({ chip, onDone }: { chip: Chip; onDone: () => void }) {
  useTranslation()
  const actions = useActions()
  const [value, setValue] = useState(() => chipLiteral(chip))
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)
  const composing = useRef(false)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const commit = () => {
    if (done.current) return
    done.current = true
    replaceChipText(actions, chip, value, 'editor')
    onDone()
  }

  return (
    <textarea
      ref={ref}
      className="chip-edit"
      data-testid="chip-edit"
      rows={1}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onCompositionStart={() => (composing.current = true)}
      onCompositionEnd={() => (composing.current = false)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (composing.current || e.nativeEvent.isComposing) return
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          done.current = true
          onDone()
        }
      }}
    />
  )
}

function ChipEditor({ chip, sectionId, onDone }: { chip: Chip; sectionId: string; onDone: () => void }) {
  useTranslation()
  const actions = useActions()
  const initial = chipLiteral(chip)
  const [value, setValue] = useState(initial)
  const touched = value !== initial
  const s = useTagSuggest(touched ? value : '')
  const inputRef = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const composing = useRef(false)
  const negative = useDoc((st) => findSection(st.doc, sectionId)?.box.field === 'uc')
  const present = useDoc((st) => findSection(st.doc, sectionId)?.section.chips.map((c) => c.text).join('\n') ?? '')
  const sectionColor = useDoc((st) => findSection(st.doc, sectionId)?.section.color)
  const { status, base } = tagStatus(chip)
  const guesses = useGuesses(chip.text, status === 'unknown')
  const exclude = useMemo(() => present.split('\n'), [present])
  const alts = useMemo(() => {
    if (status === 'official') return relatedTags(chip.text, 8, { negative, exclude })
    if ((status === 'variant' || status === 'alias') && base) return [lookupTag(base)!, ...relatedTags(base, 7, { negative, exclude })]
    return guesses.filter((t) => !exclude.includes(t.name)).slice(0, 8)
  }, [status, base, chip.text, negative, exclude, guesses])
  const suggesting = s.searching && s.results.length > 0

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const commit = () => {
    if (done.current) return
    done.current = true
    replaceChipText(actions, chip, value, 'editor')
    onDone()
  }

  const replaceWith = (tag: TagEntry) => {
    if (done.current) return
    done.current = true
    actions.updateChip(chip.id, { text: tag.name, type: tag.category === 'artist' ? 'artist' : chip.type === 'interaction' ? 'interaction' : 'tag' })
    onDone()
  }

  const idleTitle =
    status === 'unknown' ? tr('editor.chipItem.notInTheTagLibraryPossibleMatches')
    : status === 'variant' ? tr('editor.chipItem.customVariantOfReplaceWithTheOfficial', { v0: base })
    : status === 'alias' ? tr('editor.chipItem.danbooruAliasForReplaceWithTheOfficial', { v0: base })
    : tr('editor.chipItem.replaceWithSimilarLevelsFirst')
  const idle = alts.length ? (
      <div className="flex flex-col gap-1.5 px-1.5 pt-1 pb-1.5">
        <span className="text-[11px] text-ink-2" data-testid="edit-alt-title">
          {idleTitle}{tr('editor.chipItem.weightUnchanged')}</span>
        <div className="flex flex-wrap gap-1" style={sectionColor && sectionVars(sectionColor)}>
          {alts.map((t) => (
            <AltChip key={t.name} tag={t} onPick={replaceWith} testId="edit-alt" />
          ))}
        </div>
      </div>
    ) : null

  return (
    <TagSuggest
      s={s}
      open
      isolate
      onPick={replaceWith}
      testId="chip-edit-suggest"
      contentClassName="w-88"
      idle={idle}
      hints={
        <>
          <span>{tr('settings.selectSuggestion')}</span>
          <span>{tr('settings.completeEnglish')}</span>
          <span>{tr('editor.chipItem.escCancel')}</span>
        </>
      }
    >
      <input
        ref={inputRef}
        className="chip-edit"
        data-testid="chip-edit"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onBlur={commit}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        onKeyDown={async (e) => {
          if (composing.current || e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            if (!s.searching || e.shiftKey) commit()
            else {
              const apply = (tag: TagEntry | undefined) => (tag ? replaceWith(tag) : commit())
              const r = s.enterPickLatest()
              if (r instanceof Promise) r.then(apply)
              else apply(r)
            }
          } else if (e.key === 'Tab' && suggesting) {
            e.preventDefault()
            const result = s.pickLatest()
            const tag = result instanceof Promise ? await result : result
            if (tag) replaceWith(tag)
          } else if (e.key === 'Escape') {
            done.current = true
            onDone()
          }
        }}
      />
    </TagSuggest>
  )
}

function LockMenu({ ids }: { ids: string[] }) {
  useTranslation()
  const lock = useSelectedLock(ids)
  if (!lock.visible) return null
  return (
    <ContextMenuItem onSelect={lock.toggle} data-testid="chip-menu-lock">
      <Icon icon={lock.locked ? PinOffIcon : PinIcon} size={14} />
      {lock.locked ? tr('editor.chipItem.unlock') : tr('editor.chipItem.lock')}
      <ContextMenuShortcut>L</ContextMenuShortcut>
    </ContextMenuItem>
  )
}
