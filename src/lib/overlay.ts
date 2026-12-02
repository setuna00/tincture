export const OVERLAY_SELECTOR = '[role=dialog], [role=menu], [role=alertdialog]'

export const overlayOpen = () => !!document.querySelector(OVERLAY_SELECTOR)
export const artistOverlayOpen = () => !!document.querySelector('[data-slot=dialog-content], [role=menu], [role=alertdialog]')
