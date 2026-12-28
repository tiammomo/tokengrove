// A hidden iframe inherits its tab's visibility state. Its own intersection
// with the top-level viewport also accounts for collapsed or replaced panes,
// including embedded tools served from a different loopback port.
export function observeVisibility(callback: (visible: boolean) => void): () => void {
  let previous: boolean | undefined
  let inView = window === window.top || typeof IntersectionObserver === 'undefined'
  let observer: IntersectionObserver | undefined
  let disposed = false
  const update = () => {
    const visible = inView && !document.hidden
    if (disposed || previous === visible) return
    previous = visible
    callback(visible)
  }
  document.addEventListener('visibilitychange', update)
  if (inView) {
    update()
  } else {
    observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1)
      if (!entry) return
      inView = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0
      update()
    }, { threshold: [0, Number.EPSILON] })
    observer.observe(document.documentElement)
  }
  return () => {
    disposed = true
    document.removeEventListener('visibilitychange', update)
    observer?.disconnect()
  }
}
