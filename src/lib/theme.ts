export function isDarkTheme(theme: string, forced: string | null) {
  if (forced) return forced === 'dark'
  if (theme === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches
  return theme === 'dark'
}
