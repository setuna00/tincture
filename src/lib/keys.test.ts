import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

const load = async (platform: string) => {
  vi.stubGlobal('navigator', { platform, language: 'zh-CN' })
  const keys = await import('./keys')
  const { t } = await import('@/i18n')
  return { ...keys, t }
}

describe('modifier labels and keys by platform', () => {
  it('Windows keeps Ctrl / Alt, Delete only, Ctrl+wheel', async () => {
    const { MOD, DELETE_KEYS, zoomWheel, t } = await load('Win32')
    expect(MOD).toBe('Ctrl')
    expect(t('shell.editorHint')).toBe('单击区块或 tag 选中 · Ctrl+K 搜索模板 · Ctrl+D fork · Ctrl+Z 撤销')
    expect(t('gen.inpaint.subtract')).toBe('\n按住 Alt 减去')
    expect(DELETE_KEYS).toEqual(['delete'])
    expect([zoomWheel({ ctrlKey: true, metaKey: false }), zoomWheel({ ctrlKey: false, metaKey: true })]).toEqual([true, false])
  })

  it('macOS shows ⌘ / ⌥, also takes Backspace and ⌘+wheel', async () => {
    const { MOD, DELETE_KEYS, zoomWheel, t } = await load('MacIntel')
    expect(MOD).toBe('⌘')
    expect(t('shell.editorHint')).toBe('单击区块或 tag 选中 · ⌘+K 搜索模板 · ⌘+D fork · ⌘+Z 撤销')
    expect(t('gen.inpaint.subtract')).toBe('\n按住 ⌥ 减去')
    expect(DELETE_KEYS).toEqual(['delete', 'backspace'])
    expect([zoomWheel({ ctrlKey: true, metaKey: false }), zoomWheel({ ctrlKey: false, metaKey: true })]).toEqual([true, true])
  })
})
