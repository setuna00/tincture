export function recInsertionIndex(chips: ReadonlyArray<{ id: string }>, anchor: string, remembered?: string): number | undefined {
  if (remembered) {
    const at = chips.findIndex((c) => c.id === remembered)
    if (at >= 0) return at + 1
  }
  const at = chips.findIndex((c) => c.id === anchor)
  return at >= 0 ? at + 1 : undefined
}
