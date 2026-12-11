/** The theme setting the window follows: a forced theme wins, anything unknown is "system". */
export function themeMode(theme: string, forced: string | null): 'system' | 'light' | 'dark' {
  if (forced === 'light' || forced === 'dark') return forced
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

export function isDarkTheme(theme: string, forced: string | null) {
  if (forced) return forced === 'dark'
  if (theme === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches
  return theme === 'dark'
}
