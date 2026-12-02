import { expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { t } from '@/i18n'
import { CHARACTER_REF_DEFAULT } from '@/lib/nai-refs'
import { createDocStore } from './doc'
import { putRefImage } from './ref-images'
import { replaceReference } from './refs'
import { blankDoc } from './sample'

vi.mock('./ref-images', () => ({ putRefImage: vi.fn() }))
vi.mock('sonner', () => ({ toast: vi.fn() }))
const image = (image: string) => ({ image, height: 64, width: 64 })
const blob = new Blob()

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
