import { useCallback, useEffect, useState } from 'react'

/** Runs a save action: tells when it is saving and reports when saving fails. */
export function useSave() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const save = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      return true
    } catch {
      setFailed(true)
      return false
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, failed, save }
}

/** The current time, updated every minute so the due card count does not go stale. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return now
}
