import { useEffect, useState } from 'react'
import { pendingLocalCount } from '../lib/db/database'

export function usePendingLocalChanges(userId: string | undefined) {
  const [pendingCount, setPendingCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) {
      setPendingCount(0)
      setError(null)
      return
    }

    let active = true
    const refresh = () => {
      pendingLocalCount(userId).then((count) => {
        if (!active) return
        setPendingCount(count)
        setError(null)
      }).catch((failure: unknown) => {
        if (!active) return
        setPendingCount(null)
        setError(failure instanceof Error ? failure.message : 'Could not inspect local offline changes.')
      })
    }
    const handleLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string }>).detail
      if (detail?.userId === userId) refresh()
    }
    window.addEventListener('len-den-local-change', handleLocalChange)
    window.addEventListener('focus', refresh)
    const interval = window.setInterval(refresh, 30_000)
    refresh()
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('len-den-local-change', handleLocalChange)
      window.removeEventListener('focus', refresh)
    }
  }, [userId])

  return { pendingCount, error }
}
