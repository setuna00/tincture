export function undoIfUnchanged<T>(current: T, after: T, undo: () => void, fallback?: () => void) {
  if (current === after) undo()
  else fallback?.()
}

export function captureUndo<T>(read: () => T, undo: () => void) {
  const after = read()
  return () => undoIfUnchanged(read(), after, undo)
}
