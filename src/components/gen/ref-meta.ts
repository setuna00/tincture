import { t as tr } from '@/i18n'
import { Image02Icon, PaintBoardIcon, UserSquareIcon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import type { RefKind } from '@/store/refs'

export const REF_META: Record<RefKind, { icon: IconSvgElement; name: string; add: string; desc: string }> = {
  base: { icon: Image02Icon, get name() { return tr('editor.refImages.refMeta.base.name') }, get add() { return tr('editor.refImages.refMeta.base.add') }, get desc() { return tr('editor.refImages.refMeta.base.desc') } },
  vibe: { icon: PaintBoardIcon, name: 'Vibe Transfer', get add() { return tr('editor.refImages.refMeta.vibe.add') }, get desc() { return tr('editor.refImages.refMeta.vibe.desc') } },
  character: { icon: UserSquareIcon, get name() { return tr('editor.refImages.refMeta.character.name') }, get add() { return tr('editor.refImages.refMeta.character.add') }, get desc() { return tr('editor.refImages.refMeta.character.desc') } },
}

export const REF_KINDS: RefKind[] = ['base', 'vibe', 'character']

export const switchHint = (from: string, to: string) => (from === to ? null : tr('gen.refs.switchModel', { v0: to.split(' ')[0] }))
