import type { Page } from '@/components/app-rail'

const hashPath = () => location.hash.replace(/^#\/?/, '')

export function readPage(pages: ReadonlyArray<{ id: Page }>): Page {
  const raw = hashPath()
  const id = raw === 'search' ? 'discover' : raw
  return pages.find((page) => page.id === id)?.id ?? 'editor'
}

export function goToPage(page: Page) {
  location.hash = page === 'editor' ? '/' : `/${page}`
}

export function goToEditorIfNeeded() {
  if (hashPath()) goToPage('editor')
}
