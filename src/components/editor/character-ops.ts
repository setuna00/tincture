import { t as tr } from '@/i18n'
import { characterLabel } from '@/lib/character-label'
import { confirmDelete } from '@/store/confirm'
import { useActions, useDocStore } from '@/store/context'
import { useUi } from '@/store/ui'
import type { GenderValue } from '@/lib/gender'
import type { Character } from '@/types'
import { docUndoToast } from '@/components/undo-toast'

export function useCharacterOps() {
  const actions = useActions()
  const store = useDocStore()
  return {
    add: ({ gender, genderExtra }: GenderValue) => {
      const id = actions.addCharacter(gender, genderExtra)
      if (!id) return
      useUi.getState().selectCharacter(id)
      useUi.getState().flash(id)
    },
    remove: async (c: Character) => {
      const name = characterLabel(store.getState().doc, c)
      const tags = [...c.prompt, ...c.uc].reduce((n, s) => n + s.chips.length, 0)
      const body = tr('editor.characterOps.alsoDeletePositiveAndNegativeBlocks', { v0: c.prompt.length, v1: c.uc.length })
      if (tags && !(await confirmDelete({ title: tr('editor.characterOps.deleteCharacter', { v0: name }), body, action: tr('editor.characterOps.deleteCharacter2') }))) return
      if (useUi.getState().focusCharacterId === c.id) useUi.getState().selectCharacter(null)
      actions.removeCharacter(c.id)
      docUndoToast(store, tr('editor.characterOps.deletedCharacter', { v0: name }))
    },
  }
}
