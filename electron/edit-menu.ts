import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron'
import { TEXT, type Lang } from './language.ts'

type Params = Pick<ContextMenuParams, 'isEditable'> & { editFlags: Pick<ContextMenuParams['editFlags'], 'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'> }

export function editMenuTemplate({ isEditable, editFlags: f }: Params, lang: Lang = 'zh'): MenuItemConstructorOptions[] | null {
  if (!isEditable) return null
  return [
    { role: 'cut', label: TEXT[lang].cut, enabled: f.canCut },
    { role: 'copy', label: TEXT[lang].copy, enabled: f.canCopy },
    { role: 'paste', label: TEXT[lang].paste, enabled: f.canPaste },
    { type: 'separator' },
    { role: 'selectAll', label: TEXT[lang].selectAll, enabled: f.canSelectAll },
  ]
}
