import { currentLang, t as tr } from '@/i18n'
import { emptyDoc } from '@/lib/empty-doc'
import { parsePrompt, toChip } from '@/lib/nai'
import type { Character, Doc, Gender, Section, SectionColor } from '@/types'
import type { CharacterTemplate, SectionTemplate } from './library'
import { defaultSettings, makeSection } from './doc'
import { newDocSettings } from './prefs'
import { newId } from '@/lib/nai'
import { defaultRule } from '@/lib/random-block'

const sec = (name: string, color: SectionColor, prompt: string) => makeSection(name, parsePrompt(prompt).map(toChip), color)

export const EXAMPLE_WORK = '葬送的芙莉莲'

const character = (name: string, gender: Gender, color: SectionColor, look: string, note: string, work = EXAMPLE_WORK): Character => ({
  id: newId('ch'),
  name: currentLang() === 'en' ? (SAMPLE_TAG_NAMES[name] ?? name) : name,
  gender,
  color,
  note,
  ...(work ? { work: currentLang() === 'en' ? (SAMPLE_TAG_NAMES[work] ?? work) : work } : {}),
  prompt: [sec(tr('editor.sample.appearance'), color, look)],
  uc: [],
  enabled: true,
  center: { x: 0.5, y: 0.5 },
})

// Original Danbooru names are data, not translations of localized display names.
const SAMPLE_TAG_NAMES: Record<string, string> = {
  芙莉莲: 'frieren', 菲伦: 'fern (sousou no frieren)', 修塔尔克: 'stark (sousou no frieren)', 辛美尔: 'himmel (sousou no frieren)',
  葬送的芙莉莲: 'sousou no frieren', 后藤一里: 'gotoh hitori', 伊地知虹夏: 'ijichi nijika',
  '孤独摇滚！': 'bocchi the rock!', 孤独摇滚: 'bocchi the rock',
}

export function exampleCharacters(): Record<'芙莉莲' | '菲伦' | '修塔尔克' | '辛美尔', Character> {
  return {
    芙莉莲: character(
      '芙莉莲',
      'female',
      'lime',
      'frieren, elf, pointy ears, white hair, bangs, twintails, 1.15::green eyes::, earrings, white capelet, hair blowing, mutual#hug',
      tr('editor.sample.anElfMageOverAThousandYears'),
    ),
    菲伦: character(
      '菲伦',
      'female',
      'violet',
      'fern (sousou no frieren), purple hair, long hair, princess cut, purple eyes, black coat, smiling, mutual#hug',
      tr('editor.sample.frierenSApprenticeAddANegativeBlock'),
    ),
    修塔尔克: character(
      '修塔尔克',
      'male',
      'orange',
      'stark (sousou no frieren), red hair, short hair, red eyes, muscular male, black shirt, holding axe',
      tr('editor.sample.aWarriorWithShortRedHairInclude'),
    ),
    辛美尔: character('辛美尔', 'male', 'sky', 'himmel (sousou no frieren), blue hair, short hair, blue eyes, white cape, sword', tr('editor.sample.aHeroWithShortBlueHairAnd')),
  }
}

export function libraryOnlyCharacters(): Character[] {
  return [
    character('后藤一里', 'female', 'pink', 'gotoh hitori, pink hair, long hair, cube hair ornament, blue eyes, pink jacket, track jacket', tr('editor.sample.anIntrovertedGuitaristWithAPinkTrack'), '孤独摇滚！'),
    character(
      '伊地知虹夏',
      'female',
      'amber',
      'ijichi nijika, blonde hair, side ponytail, red eyes, star hair ornament',
      tr('editor.sample.exampleTheWorkNameDiffersFromThe'),
      '孤独摇滚',
    ),
    character(tr('editor.sample.foxEaredShrineMaiden'), 'female', 'rose', 'fox ears, fox tail, white hair, long hair, yellow eyes, miko, red hakama, hair ribbon', tr('editor.sample.anOriginalCharacterWithNoAssociatedWork'), ''),
  ]
}

export interface ExampleLinks {
  section: (name: string) => SectionTemplate | undefined
  character: (name: string) => CharacterTemplate | undefined
}

export function sampleDoc(link?: ExampleLinks): Doc {
  const ex = exampleCharacters()
  ex.菲伦.uc.push(sec(tr('editor.sample.preventColorBleed'), 'violet', 'white hair, pointy ears'))
  const doc: Doc = {
    base: {
      prompt: [
        sec(tr('editor.sample.subject'), 'sky', '2girls, 1boy, multiple girls, looking at viewer, smile, cowboy shot'),
        sec(tr('editor.sample.scene'), 'teal', 'outdoors, 1.2::cherry blossoms, petals::, blue sky, cloud, day, depth of field, 0.8::light particles::'),
        sec(tr('editor.sample.artist'), 'rose', '1.1::artist:mika pikazo::, artist:ciloranko, 0.7::artist:kantoku::, year 2024'),
        sec(tr('parameters.quality'), 'amber', 'very aesthetic, masterpiece, high complexity, absurdres'),
      ],
      uc: [
        sec(tr('editor.sample.generalNegative'), 'slate', 'lowres, bad anatomy, bad hands, missing fingers, extra digits, jpeg artifacts, signature, watermark, username, blurry'),
        sec(tr('editor.sample.excludedStyles'), 'violet', '-1::monochrome::, sketch, 3d'),
      ],
    },
    characters: [ex.芙莉莲, ex.菲伦, ex.修塔尔克],
    settings: newDocSettings(),
    meta: { title: tr('editor.sample.mentorAndApprenticeUnderCherryBlossoms'), createdAt: Date.now() },
  }
  const scene = doc.base.prompt[1]
  scene.chips.find((c) => c.text === 'cloud')!.disabled = true
  if (link) {
    const tie = (s: Section, name: string, edited = false) => {
      const t = link.section(name)
      if (!t) return
      s.templateId = t.id
      if (t.note) s.note = t.note
      if (edited) s.templateEdited = true
    }
    tie(scene, tr('editor.sample.sunnyCherryBlossoms'))
    tie(doc.base.uc[0], tr('editor.sample.generalNegative'), true)
    const tieChar = (c: Character, edited = false) => {
      const t = link.character(c.name)
      if (!t) return
      c.templateId = t.id
      if (edited) c.templateEdited = true
    }
    tieChar(ex.芙莉莲)
    tieChar(ex.菲伦, true)
    tieChar(ex.修塔尔克)
  }
  return doc
}

export function blankDoc(title = tr('common.untitled')): Doc {
  const doc = emptyDoc(title, newDocSettings())
  doc.base = {
    prompt: [makeSection(tr('editor.sample.subject'), [], 'sky'), makeSection(tr('editor.sample.style'), [], 'rose'), makeSection(tr('parameters.quality'), [], 'amber')],
    uc: [makeSection(tr('storage.negative'), [], 'slate')],
  }
  return doc
}

export function introDoc(): Doc {
  const frieren = character('芙莉莲', 'female', 'lime',
    'frieren, elf, pointy ears, white hair, bangs, twintails, 1.15::green eyes::, earrings, white capelet, hair blowing, mutual#hug',
    tr('editor.sample.characterBoxesCorrespondToNaiCharacterPrompts'))
  const fern = character('菲伦', 'female', 'violet',
    'fern (sousou no frieren), purple hair, long hair, hime cut, purple eyes, black coat, smile, mutual#hug',
    tr('editor.sample.eachCharacterCanHaveASeparateNegative'))
  for (const section of [...frieren.prompt, ...fern.prompt]) section.note = tr('editor.sample.appearanceTagsApplyOnlyToTheCurrent')
  fern.uc = [{
    ...sec(tr('editor.sample.preventColorBleed'), 'violet', 'white hair, pointy ears'),
    note: tr('editor.sample.negativePromptForTheCurrentCharacterOnly'),
  }]

  const scene = sec(tr('editor.sample.scene'), 'teal', 'outdoors, 1.2::cherry blossoms, petals::, blue sky')
  scene.chips.push(
    { ...toChip({ type: 'tag', text: 'cloud', weight: 1 }), disabled: true },
    ...parsePrompt('day, depth of field, 0.8::light particles::').map(toChip),
  )
  const negativeNote = tr('editor.sample.negativePromptsUseTheSameSyntaxAs')
  return {
    base: {
      prompt: [
        { ...sec(tr('editor.sample.subject'), 'sky', '2girls, multiple girls, looking at viewer, smile, cowboy shot'), note: tr('editor.sample.clickATagToSelectScrollTo') },
        { ...scene, note: tr('editor.sample.numbersBeforeTagsAreWeights12') },
        {
          ...sec(tr('editor.sample.randomArtists'), 'rose', '1.1::artist:mika pikazo::, artist:ciloranko, 0.7::artist:kantoku::'),
          random: defaultRule('artist'),
          note: tr('editor.sample.clickTheBlockHeaderSRerollButton'),
        },
        { ...sec(tr('parameters.quality'), 'amber', 'best quality, high complexity, absurdres'), note: tr('editor.sample.clickGenerateInImageGenerationWithoutAn') },
        { ...sec(tr('editor.sample.lighting'), 'amber', 'sunlight, dappled sunlight'), muted: true, note: tr('editor.sample.turnOffTheBlockHeaderSSwitch') },
      ],
      uc: [
        { ...sec(tr('editor.sample.generalNegative'), 'slate', 'bad anatomy, bad hands, extra digits, signature, watermark, username, blurry'), note: negativeNote },
        { ...sec(tr('editor.sample.excludedStyles'), 'violet', '-1::monochrome::, sketch, 3d'), note: negativeNote },
      ],
    },
    characters: [frieren, fern],
    settings: defaultSettings(),
    meta: { title: tr('editor.sample.mentorAndApprenticeUnderCherryBlossoms'), createdAt: Date.now() },
  }
}

export function exampleDocTemplates(): { title: string; doc: Doc }[] {
  const doc = (title: string, prompt: Section[], uc: Section[], characters: Doc['characters'] = []) => ({
    title,
    doc: { base: { prompt, uc }, characters, settings: defaultSettings(), meta: { title, createdAt: 0 } } as Doc,
  })
  const muted = (s: Section) => ((s.muted = true), s)
  return [
    { title: tr('editor.sample.mentorAndApprenticeUnderCherryBlossoms'), doc: { ...sampleDoc(), settings: defaultSettings(), meta: { title: tr('editor.sample.mentorAndApprenticeUnderCherryBlossoms'), createdAt: 0 } } },
    doc(
      tr('editor.sample.soloFullBodyWhiteBackground'),
      [
        sec(tr('editor.sample.subject'), 'sky', '1girl, solo, standing, full body, looking at viewer, white background, simple background'),
        sec(tr('editor.sample.style'), 'rose', 'artist:ciloranko, year 2024'),
        sec(tr('parameters.quality'), 'amber', 'very aesthetic, masterpiece'),
      ],
      [sec(tr('storage.negative'), 'slate', 'lowres, bad anatomy, bad hands')],
    ),
    doc(
      tr('editor.sample.rainyCityNight'),
      [
        sec(tr('editor.sample.subject'), 'sky', '1girl, walking, hood up, hands in pockets, from side'),
        sec(tr('editor.sample.scene'), 'indigo', 'night, city, rain, neon lights, reflection, wet ground'),
        muted(sec(tr('editor.sample.lighting'), 'amber', 'rim lighting, backlighting')),
        sec(tr('editor.sample.style'), 'rose', '0.8::artist:mika pikazo::, artist:wlop'),
      ],
      [sec(tr('storage.negative'), 'slate', 'lowres, blurry, jpeg artifacts')],
    ),
    doc(
      tr('editor.sample.catEaredMaidCaf'),
      [sec(tr('editor.sample.scene'), 'orange', 'indoors, cafe, table, cup, window, day'), sec(tr('parameters.quality'), 'amber', 'very aesthetic, masterpiece')],
      [sec(tr('storage.negative'), 'slate', 'lowres, bad hands')],
      [{ id: newId('ch'), name: tr('editor.sample.maid'), gender: 'female', color: 'pink', prompt: [sec(tr('editor.sample.appearance'), 'pink', 'cat ears, maid, apron, frills, black hair, smile, holding tray')], uc: [], enabled: true, center: { x: 0.5, y: 0.5 } }],
    ),
  ]
}
