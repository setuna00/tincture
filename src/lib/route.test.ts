import { afterEach, expect, it, vi } from 'vitest'
import { goToEditorIfNeeded, goToPage, readPage } from './route'

afterEach(() => vi.unstubAllGlobals())

it('resolves the old search alias and falls back to the editor for unavailable pages', () => {
  const pages = [{ id: 'editor' }, { id: 'discover' }] as const
  for (const [hash, expected] of [['#search', 'discover'], ['#/search', 'discover'], ['#/playground', 'editor'], ['#/', 'editor']]) {
    vi.stubGlobal('location', { hash })
    expect(readPage(pages)).toBe(expected)
    expect(location.hash).toBe(hash)
  }
})

it('writes the editor hash for any nonempty path and preserves an empty path', () => {
  for (const hash of ['', '#/', '#/editor', '#/unknown']) {
    const write = vi.fn()
    vi.stubGlobal('location', { get hash() { return hash }, set hash(value) { write(value) } })
    goToEditorIfNeeded()
    if (hash === '' || hash === '#/') expect(write).not.toHaveBeenCalled()
    else expect(write).toHaveBeenCalledWith('/')
    write.mockClear()
    goToPage('editor')
    expect(write).toHaveBeenCalledWith('/')
    goToPage('settings')
    expect(write).toHaveBeenCalledWith('/settings')
  }
})
