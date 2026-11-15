import { useEffect, useState } from 'react'
export type ConnectionStatus = 'online' | 'offline' | 'reconnecting'

async function checkInternet() {
  const url = import.meta.env.VITE_SUPABASE_URL?.trim()
  const key = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)?.trim()
  if (!url || !key) return false
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/health`, {
      headers: { apikey: key },
      cache: 'no-store',
      signal: controller.signal,
    })
    return response.status < 500
  } catch {
    return false
  } finally {
    window.clearTimeout(timeout)
  }
}

export function useOfflineStatus() {
  const [status, setStatus] = useState<ConnectionStatus>(
    () => typeof navigator !== 'undefined' && navigator.onLine ? 'reconnecting' : 'offline',
  )

  useEffect(() => {
    let active = true
    let checkId = 0
    const verify = async () => {
      if (!navigator.onLine) {
        setStatus('offline')
        return
      }
      setStatus('reconnecting')
      const id = ++checkId
      const connected = await checkInternet()
      if (active && id === checkId) setStatus(connected ? 'online' : 'offline')
    }
    const handleOffline = () => {
      checkId += 1
      setStatus('offline')
    }
    const handleOnline = () => { void verify() }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    const interval = window.setInterval(() => { void verify() }, 30_000)
    void verify()
    return () => {
      active = false
      checkId += 1
      window.clearInterval(interval)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  return status
}
