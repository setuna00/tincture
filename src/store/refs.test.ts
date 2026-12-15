import { expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { t } from '@/i18n'
import { CHARACTER_REF_DEFAULT } from '@/lib/nai-refs'
import { createDocStore } from './doc'
import { putRefImage } from './ref-images'
import { importVibeFiles } from './ref-files'
import { addReference, replaceReference } from './refs'
import { blankDoc } from './sample'

vi.mock('./ref-images', () => ({ putRefImage: vi.fn() }))
vi.mock('sonner', () => ({ toast: vi.fn() }))
const image = (image: string) => ({ image, height: 64, width: 64 })
const blob = new Blob()

function lastUndo() {
  const action = vi.mocked(toast).mock.lastCall?.[1]?.action
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Missing undo action')
  return () => action.onClick({} as Parameters<typeof action.onClick>[0])
}

const files = () => ['a.jpg', 'b.jpg'].map((name) => new File(['test'], name, { type: 'image/jpeg' }))

it('merges a slow batch with current Vibes and respects a later model choice', async () => {
  const store = createDocStore(blankDoc())
  const { updateSettings } = store.getState()
  const original = { ...image('old'), strength: 0.5, enabled: true, informationExtracted: 1 }
  updateSettings({ vibes: [original] })
  const manual = { ...original, image: 'b', strength: 0.9 }
  vi.mocked(putRefImage).mockImplementationOnce(async () => {
    updateSettings({ model: 'v4-full', vibes: [manual] })
    return image('a')
  }).mockResolvedValueOnce(image('b'))
  await importVibeFiles(store, files())
  const result = store.getState().doc.settings
  expect(result.model).toBe('v4-full')
  expect(result.vibes).toEqual([manual, expect.objectContaining({ image: 'a' })])
  store.temporal.getState().undo()
  expect(store.getState().doc.settings.vibes).toEqual([manual])
})

it('merges overlapping batches in completion order and deduplicates the shared image', async () => {
  const store = createDocStore(blankDoc())
  let resume!: () => void
  const paused = new Promise<void>((resolve) => { resume = resolve })
  vi.mocked(putRefImage).mockImplementationOnce(async () => { await paused; return image('a') })
    .mockResolvedValueOnce(image('b')).mockResolvedValueOnce(image('c')).mockResolvedValueOnce(image('b'))
  const first = importVibeFiles(store, files())
  await importVibeFiles(store, files())
  resume()
  await first
  expect(store.getState().doc.settings.vibes?.map((v) => v.image)).toEqual(['b', 'c', 'a'])
})

it('undoing a model switch removes only the untouched entries from that batch', async () => {
  const store = createDocStore(blankDoc())
  vi.mocked(putRefImage).mockResolvedValueOnce(image('a')).mockResolvedValueOnce(image('b')).mockResolvedValueOnce(image('c'))
  await importVibeFiles(store, files())
  const undo = lastUndo()
  const [a, b] = store.getState().doc.settings.vibes!
  store.getState().updateSettings({ vibes: [a, { ...b, strength: 0.21 }] })
  await addReference(store, 'vibe', blob)
  undo()
  expect(store.getState().doc.settings).toMatchObject({
    model: 'v45-full', vibes: [{ image: 'b', strength: 0.21 }, { image: 'c' }],
  })
})

it('keeps a later identical precise reference on undo', async () => {
  const store = createDocStore(blankDoc())
  vi.mocked(putRefImage).mockResolvedValueOnce(image('same')).mockResolvedValueOnce(image('same'))
  await addReference(store, 'character', blob)
  const undo = lastUndo()
  await addReference(store, 'character', blob)
  const second = store.getState().doc.settings.characterRefs![1]
  undo()
  expect(store.getState().doc.settings.characterRefs).toHaveLength(1)
  expect(store.getState().doc.settings.characterRefs![0]).toBe(second)
})

it.each([true, false])('restores the previous model without losing a later title edit (%s)', async (rename) => {
  const store = createDocStore(blankDoc())
  const before = store.getState().doc
  vi.mocked(putRefImage).mockResolvedValueOnce(image('a'))
  await addReference(store, 'vibe', blob)
  const undo = lastUndo()
  if (rename) store.getState().setTitle('later')
  undo()
  expect(store.getState().doc.settings).toEqual(before.settings)
  expect(store.getState().doc.meta.title).toBe(rename ? 'later' : before.meta.title)
})

it.each(['shift', 'removed', 'duplicate'])('resolves a pending Vibe replacement after %s', async (change) => {
  const store = createDocStore(blankDoc())
  const [a, target] = ['a', 'b'].map((id) => ({ ...image(id), strength: 0.5, enabled: true, informationExtracted: 1 }))
  const { updateSettings } = store.getState()
  updateSettings({ vibes: [a, target] })
  vi.mocked(putRefImage).mockResolvedValueOnce(image(change === 'duplicate' ? 'a' : 'new'))
  const pending = replaceReference(store, 'vibe', target, blob)
  if (change === 'shift') updateSettings({ vibes: [{ ...target, strength: 0.9 }] })
  if (change === 'removed') updateSettings({ vibes: [a] })
  await pending
  const expected = change === 'shift' ? [{ ...target, image: 'new', strength: 0.9 }] : change === 'removed' ? [a] : [a, target]
  expect(store.getState().doc.settings.vibes).toEqual(expected)
  if (change === 'duplicate') expect(toast).toHaveBeenCalledWith(t('gen.refs.alreadyVibe'))
})

it('does not replace a remaining identical precise reference when the target was removed', async () => {
  const store = createDocStore(blankDoc())
  const a = { ...image('same'), ...CHARACTER_REF_DEFAULT }
  const target = { ...a, strength: 0.5 }
  store.getState().updateSettings({ characterRefs: [a, target] })
  vi.mocked(putRefImage).mockResolvedValueOnce(image('new'))
  const pending = replaceReference(store, 'character', target, blob)
  store.getState().updateSettings({ characterRefs: [a] })
  await pending
  expect(store.getState().doc.settings.characterRefs).toEqual([a])
})
