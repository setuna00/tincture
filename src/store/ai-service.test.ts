import { expect, it, vi } from 'vitest'
import { listAiModels } from '@/lib/ai-api'
import { removeServiceWithUndo, useAi } from './ai'

vi.mock('@/lib/ai-api', () => ({ listAiModels: vi.fn() }))

it('checks a restored service again and ignores the request started before removal', async () => {
  let finish!: (result: { models: string[] }) => void
  vi.mocked(listAiModels).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    .mockResolvedValueOnce({ models: ['restored'] })
  const service = { id: 'first', preset: 'custom' as const, key: 'test', url: '', model: '' }
  const next = { ...service, id: 'second' }
  useAi.setState({ services: [service, next], current: service.id })
  const pending = useAi.getState().check(service.id)
  expect(useAi.getState().conn.first?.state).toBe('checking')
  const undo = removeServiceWithUndo(service.id)
  expect(useAi.getState().conn.first).toBeUndefined()
  await undo()
  finish({ models: ['stale'] })
  await pending
  expect(useAi.getState()).toMatchObject({ services: [service, next], current: next.id, conn: { first: { state: 'done', models: ['restored'] } } })
})
