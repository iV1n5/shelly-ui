import { useEffect, useRef, useState } from 'react'

type State<T> = { data: T | null; error: string | null; loading: boolean }

/** Run `load` now and every `intervalMs`, and again whenever `deps` change. */
export function usePolling<T>(load: () => Promise<T>, intervalMs: number, deps: unknown[] = []): State<T> {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: true })
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>

    const tick = async () => {
      try {
        const data = await loadRef.current()
        if (!cancelled) setState({ data, error: null, loading: false })
      } catch (error) {
        if (!cancelled) setState((prev) => ({ ...prev, error: String(error), loading: false }))
      }
      if (!cancelled) timer = setTimeout(tick, intervalMs)
    }

    setState((prev) => ({ ...prev, loading: true }))
    tick()
    return () => {
      cancelled = true
      clearTimeout(timer)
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
