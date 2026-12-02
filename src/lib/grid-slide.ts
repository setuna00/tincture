const holds = new WeakMap<HTMLElement, number>()

export function pauseGridSlide(grid: HTMLElement | null) {
  if (!grid) return () => {}
  holds.set(grid, (holds.get(grid) ?? 0) + 1)
  grid.style.transition = 'none'
  return () => requestAnimationFrame(() => requestAnimationFrame(() => {
    // Paint the new width first. Another drag or chat open may still own the grid.
    const remaining = (holds.get(grid) ?? 1) - 1
    if (remaining) holds.set(grid, remaining)
    else {
      holds.delete(grid)
      grid.style.transition = ''
    }
  }))
}
