import { describe, expect, it } from 'vitest'
import type { CharacterTemplate } from '@/store/library'
import { exampleCharacters } from '@/store/sample'
import type { Character, Section } from '@/types'
import { saveDefaults, saveDisabledFor, saveMode } from './char-save'
import { characterFromTemplate, templateFromCharacter } from './char-template'
import { parsePrompt, toChip } from './nai'

const ex = exampleCharacters()
const tpl = (c: Character, id: string, name = c.name): CharacterTemplate => ({ ...templateFromCharacter(c, name), id, createdAt: 0 })
const FRIEREN = tpl(ex.芙莉莲, 't-frieren')
const FERN = tpl(ex.菲伦, 't-fern')
const LIB = [FRIEREN, FERN]
const extra = (id: string, text: string): Section => ({ id, name: '防串色', color: 'violet', muted: false, chips: parsePrompt(text).map(toChip) })

describe('保存为角色模板：打开时的默认值', () => {
  it('没关联模板：角色名（撞了加序号）+ 全勾', () => {
    const c = { ...ex.辛美尔 }
    expect(saveDefaults(c, '辛美尔', LIB)).toEqual({ name: '辛美尔', picked: [c.prompt[0].id] })
    expect(saveDefaults(c, '芙莉莲', LIB).name).toBe('芙莉莲 2')
  })
  it('来自模板、基础没改，只另加了区块：「X 2」+ 全勾（另存变体）', () => {
    const c = characterFromTemplate(FERN)
    c.uc = [extra('s-guard', 'white hair, pointy ears')]
    expect(saveDefaults(c, '菲伦', LIB)).toEqual({ name: '菲伦 2', picked: [c.prompt[0].id, 's-guard'] })
  })
  it('基础改过：原模板名（= 覆盖）+ 只勾模板来的区块', () => {
    const c = { ...characterFromTemplate(FERN), templateEdited: true }
    c.uc = [extra('s-guard', 'white hair')]
    expect(saveDefaults(c, '菲伦', LIB)).toEqual({ name: '菲伦', picked: [c.prompt[0].id] })
  })
})

describe('保存为角色模板：名字决定新存还是覆盖', () => {
  const c = { ...characterFromTemplate(FERN), templateEdited: true }
  c.uc = [extra('s-guard', 'white hair')]
  const base = new Set([c.prompt[0].id])
  it('新名字 = 新存；原模板名 = 覆盖；别的模板名 = 不让存；空名字、一块没勾 = 置灰', () => {
    expect(saveMode(c, '菲伦 同框', base, LIB).kind).toBe('new')
    expect(saveMode(c, '菲伦', new Set([...base, 's-guard']), LIB)).toMatchObject({ kind: 'overwrite', template: { id: 't-fern' } })
    expect(saveMode(c, ' 芙莉莲 ', base, LIB)).toMatchObject({ kind: 'clash', template: { id: 't-frieren' } })
    expect(saveMode(c, '  ', base, LIB).kind).toBe('empty')
    expect(saveMode(c, '菲伦 2', new Set(), LIB).kind).toBe('empty')
  })
  it('覆盖时勾的内容和原模板一样 = 置灰「与模板相同」', () => {
    expect(saveMode(c, '菲伦', base, LIB).kind).toBe('same')
  })
  it('菜单 / 面板入口：来自模板、没改、没另加区块时置灰', () => {
    const clean = characterFromTemplate(FRIEREN)
    expect(saveDisabledFor(clean, LIB)?.id).toBe('t-frieren')
    expect(saveDisabledFor({ ...clean, prompt: [...clean.prompt, extra('s-x', 'smile')] }, LIB)).toBeNull()
    expect(saveDisabledFor({ ...clean, templateEdited: true }, LIB)).toBeNull()
    expect(saveDisabledFor(ex.辛美尔, LIB)).toBeNull()
  })
})
