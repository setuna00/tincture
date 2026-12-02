import { i18n, t as tr } from '@/i18n'
export let TEXT_HINT = tr('shell.textHint')
// Preserve the shared string export for pages localized in later batches.
i18n.on('languageChanged', () => { TEXT_HINT = tr('shell.textHint') })

export function subscribePanelFocus(update: () => void) {
  const events = ['pointerover', 'pointerout', 'focusin', 'focusout']
  for (const event of events) document.addEventListener(event, update, true)
  window.addEventListener('resize', update)
  return () => {
    for (const event of events) document.removeEventListener(event, update, true)
    window.removeEventListener('resize', update)
  }
}
