import { useCallback, useEffect, useState } from 'react'
import { listSyncQueue, type SyncQueueEntry } from '../lib/db/database'
import {
  readSyncState,
  resolveSyncRecordConflict,
  retryFailedSync,
  stopSync,
  syncUser,
  type SyncViewState,
} from '../services/sync/sync.service'

const EMPTY_STATE: Omit<SyncViewState, 'userId'> = {
  phase: 'idle',
  pending: 0,
  failed: 0,
  conflicts: 0,
  lastSuccessfulSync: null,
  error: null,
}

export function useSync(userId: string | undefined) {
  const [state, setState] = useState<SyncViewState | null>(null)
  const [conflicts, setConflicts] = useState<SyncQueueEntry[]>([])

  const refresh = useCallback(async () => {
    if (!userId) return
    const [nextState, queue] = await Promise.all([readSyncState(userId), listSyncQueue(userId)])
    setState(nextState)
    setConflicts(queue.filter(({ record }) => record.sync_status === 'conflict'))
  }, [userId])

  useEffect(() => {
    if (!userId) {
      setState(null)
      setConflicts([])
      return
    }

    let active = true
    const update = () => {
      void refresh().catch((error: unknown) => {
        if (active) {
          setState({
            userId,
            ...EMPTY_STATE,
            phase: 'failed',
            error: error instanceof Error ? error.message : 'Could not load synchronization status.',
          })
        }
      })
    }
    const sync = (reconcile: boolean) => {
      void syncUser(userId, reconcile).then(() => {
        if (active) update()
      }).catch((error: unknown) => {
        if (!active) return
        setState((current) => ({
          ...(current ?? { userId, ...EMPTY_STATE }),
          phase: 'failed',
          error: error instanceof Error ? error.message : 'Synchronization failed.',
        }))
      })
    }
    const onLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string }>).detail
      if (detail?.userId === userId) sync(false)
    }
    const onOnline = () => sync(true)
    const onOffline = () => {
      setState((current) => ({
        ...(current?.userId === userId ? current : { userId, ...EMPTY_STATE }),
        phase: 'offline',
      }))
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible') sync(true)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') sync(true)
    }
    const onSyncState = (event: Event) => {
      const nextState = (event as CustomEvent<SyncViewState>).detail
      if (nextState?.userId === userId && active) {
        setState(nextState)
        void listSyncQueue(userId).then((queue) => {
          if (active) setConflicts(queue.filter(({ record }) => record.sync_status === 'conflict'))
        }).catch((error: unknown) => {
          console.error('LEN_DEN could not refresh synchronization conflict details.', error)
        })
      }
    }

    window.addEventListener('len-den-local-change', onLocalChange)
    window.addEventListener('len-den-sync-state', onSyncState)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    update()
    sync(true)

    return () => {
      active = false
      window.removeEventListener('len-den-local-change', onLocalChange)
      window.removeEventListener('len-den-sync-state', onSyncState)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stopSync(userId)
    }
  }, [refresh, userId])

  const syncNow = useCallback(() => userId ? syncUser(userId, true) : Promise.resolve(), [userId])
  const retryFailed = useCallback(() => userId ? retryFailedSync(userId) : Promise.resolve(), [userId])
  const resolveConflict = useCallback((
    entry: SyncQueueEntry,
    choice: 'local' | 'server',
  ) => userId
    ? resolveSyncRecordConflict(userId, entry.storeName, entry.record.id, choice)
    : Promise.resolve(false), [userId])

  return {
    state: state?.userId === userId ? state : userId ? { userId, ...EMPTY_STATE } : null,
    conflicts,
    syncNow,
    retryFailed,
    resolveConflict,
  }
}
