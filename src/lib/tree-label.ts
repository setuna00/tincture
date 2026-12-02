import names from '@/assets/tags/tree-en.json'
import { currentLang } from '@/i18n'

/** Translate built-in display names only; stored paths and user names stay intact. */
export function treeLabel(name: string): string {
  return currentLang() === 'en' ? (names as Record<string, string>)[name] ?? name : name
}
