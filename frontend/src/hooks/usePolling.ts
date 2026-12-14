import { useEffect, useRef, useState } from 'react'

type State<T> = { data: T | null; error: string | null; loading: boolean }

/**
 * Run `load` now and every `intervalMs`, and again whenever `deps` change.
 * Paused while the page is hidden (background tab, home-screen app in the background):
 * on return it loads at once if a refresh fell due meanwhile, otherwise when it does.
 */
export function usePolling<T>(load: () => Promise<T>, intervalMs: number, deps: unknown[] = []): State<T> {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: true })
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    let lastDone = 0

    /** Schedule the next load, unless one is already pending or running, or the page is hidden. */
    const resume = () => {
      if (cancelled || document.hidden || running || timer !== undefined) return
      timer = setTimeout(tick, Math.max(0, lastDone + intervalMs - Date.now()))
    }

    const tick = async () => {
      timer = undefined
      running = true
      try {
        const data = await loadRef.current()
        if (!cancelled) setState({ data, error: null, loading: false })
      } catch (error) {
        if (!cancelled) setState((prev) => ({ ...prev, error: String(error), loading: false }))
      }
      running = false
      lastDone = Date.now()
      resume()
    }

    const onVisibilityChange = () => {
      if (!document.hidden) return resume()
      clearTimeout(timer)
      timer = undefined
    }

    setState((prev) => ({ ...prev, loading: true }))
    document.addEventListener('visibilitychange', onVisibilityChange)
    resume()
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, ...deps])

  return state
}

/** A value remembered in localStorage, falling back silently if storage is unavailable. */
export function useStoredState<T extends string>(key: string, initial: T, allowed: readonly T[]) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key) as T | null
      return stored && allowed.includes(stored) ? stored : initial
    } catch {
      return initial
    }
  })
  const update = (next: T) => {
    setValue(next)
    try {
      localStorage.setItem(key, next)
    } catch {
      // storage unavailable: keep the value for this session only
    }
  }
  return [value, update] as const
}
