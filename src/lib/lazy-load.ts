/** Share one attempt and keep its result only after a successful load. */
export function lazyLoad<T>(load: () => Promise<T>) {
  let cached: Promise<T> | undefined
  return () => cached ??= Promise.resolve().then(load).catch((error) => {
    cached = undefined
    throw error
  })
}
