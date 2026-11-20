import { useState } from 'react'
import { AlertTriangle, Check, ChevronDown, RefreshCw, RotateCw, WifiOff } from 'lucide-react'
import { useSync } from '../../hooks/useSync'
import type { SyncQueueEntry } from '../../lib/db/database'

function recordLabel(entry: SyncQueueEntry) {
  const record = entry.record
  for (const key of ['full_name', 'description', 'message', 'receipt_number']) {
    if (typeof record[key] === 'string') return record[key] as string
  }
  return `${entry.storeName.replaceAll('_', ' ')} ${record.id.slice(0, 8)}`
}

function formatSyncTime(value: string | null) {
  if (!value) return 'Not synced yet'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not synced yet' : date.toLocaleString()
}

export function SyncStatusControl({ userId }: { userId: string | undefined }) {
  const { state, conflicts, syncNow, retryFailed, resolveConflict } = useSync(userId)
  const [actionError, setActionError] = useState<string | null>(null)
  if (!state) return null
  const perform = async (action: () => Promise<unknown>) => {
    setActionError(null)
    try {
      await action()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The synchronization action failed.')
    }
  }

  const label = state.phase === 'offline' ? 'Offline'
    : state.phase === 'syncing' ? 'Syncing'
      : state.conflicts > 0 ? 'Conflict Needs Attention'
        : state.failed > 0 || state.phase === 'failed' ? 'Sync Failed'
          : state.pending > 0 ? 'Pending Changes'
            : 'Synced'
  const Icon = state.phase === 'offline' ? WifiOff
    : state.conflicts > 0 || state.failed > 0 ? AlertTriangle
      : state.phase === 'synced' ? Check : RefreshCw

  return (
    <details className={`sync-control sync-control--${state.phase}`}>
      <summary aria-label={`Synchronization status: ${label}`}>
        <span className="sync-control__status" role="status">
          <Icon aria-hidden="true" size={14} />
          <span>{label}</span>
          {(state.pending + state.failed + state.conflicts) > 0 && (
            <span className="sync-control__count">{state.pending + state.failed + state.conflicts}</span>
          )}
        </span>
        <ChevronDown aria-hidden="true" className="sync-control__chevron" size={13} />
      </summary>
      <section aria-label="Synchronization details" className="sync-control__panel">
        <strong>Data synchronization</strong>
        <p>Last successful sync: {formatSyncTime(state.lastSuccessfulSync)}</p>
        <dl>
          <div><dt>Pending</dt><dd>{state.pending}</dd></div>
          <div><dt>Failed</dt><dd>{state.failed}</dd></div>
          <div><dt>Conflicts</dt><dd>{state.conflicts}</dd></div>
        </dl>
        {(actionError || state.error) && <p className="sync-control__error">{actionError ?? state.error}</p>}
        <div className="sync-control__actions">
          <button disabled={state.phase === 'syncing' || state.phase === 'offline'} onClick={() => void perform(syncNow)} type="button">
            <RefreshCw aria-hidden="true" size={14} /> Sync Now
          </button>
          {state.failed > 0 && (
            <button disabled={state.phase === 'syncing' || state.phase === 'offline'} onClick={() => void perform(retryFailed)} type="button">
              <RotateCw aria-hidden="true" size={14} /> Retry Failed
            </button>
          )}
        </div>
        {conflicts.length > 0 && (
          <div className="sync-control__conflicts">
            <strong>Review conflicts</strong>
            {conflicts.map((entry) => {
              const serverDeleted = entry.record.conflict_record?.__deleted === true
              return (
                <article className="sync-control__conflict" key={`${entry.storeName}:${entry.record.id}`}>
                  <span>{recordLabel(entry)}</span>
                  <p>{entry.record.last_sync_error}</p>
                  <div className="sync-control__actions">
                    {!serverDeleted && (
                      <button onClick={() => void perform(() => resolveConflict(entry, 'local'))} type="button">Keep device version</button>
                    )}
                    <button onClick={() => void perform(() => resolveConflict(entry, 'server'))} type="button">
                      {serverDeleted ? 'Accept server deletion' : 'Use server version'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </details>
  )
}
