import { DATABASE_NAME, DATABASE_VERSION, STORE_NAMES, type LocalMetadata, type LocalRecord, type StoreName, type SyncStatus } from './schema'
import {
  decryptLocalRecord,
  encryptLocalRecord,
  getLocalEncryptionKey,
} from './local-encryption'

let databasePromise: Promise<IDBDatabase> | null = null
let activeDatabase: IDBDatabase | null = null

function notifyLocalChange(userId: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('len-den-local-change', { detail: { userId } }))
  }
}

function openDatabase() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser does not support local offline storage.'))
  }
  if (databasePromise) return databasePromise

  databasePromise = new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    } catch (error) {
      databasePromise = null
      reject(storageError(error))
      return
    }

    request.onupgradeneeded = (event) => {
      const database = request.result
      for (const name of STORE_NAMES) {
        const store = database.objectStoreNames.contains(name)
          ? request.transaction?.objectStore(name)
          : database.createObjectStore(name, { keyPath: 'id' })
        if (!store) continue
        if (!store.indexNames.contains('user_id')) store.createIndex('user_id', 'user_id')
        if (!store.indexNames.contains('user_sync_status')) store.createIndex('user_sync_status', ['user_id', 'sync_status'])
        if (!store.indexNames.contains('updated_at')) store.createIndex('updated_at', 'updated_at')
        if (!store.indexNames.contains('sync_status')) store.createIndex('sync_status', 'sync_status')
        if (name === 'transactions') {
          if (!store.indexNames.contains('person_id')) store.createIndex('person_id', 'person_id')
          if (!store.indexNames.contains('transaction_type')) store.createIndex('transaction_type', 'transaction_type')
        }
        if (name === 'payments' && !store.indexNames.contains('transaction_id')) {
          store.createIndex('transaction_id', 'transaction_id')
        }
        if (name === 'reminders') {
          if (!store.indexNames.contains('scheduled_at')) store.createIndex('scheduled_at', 'scheduled_at')
          if (!store.indexNames.contains('status')) store.createIndex('status', 'status')
        }
        if (name === 'people' && !store.indexNames.contains('full_name')) store.createIndex('full_name', 'full_name')
        if (event.oldVersion < 3) {
          const cursorRequest = store.openCursor()
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result
            if (!cursor) return
            const record = cursor.value as Record<string, unknown>
            const syncStatus = record.sync_status === 'synced' ? 'synced' : record.sync_status === 'failed' ? 'failed' : 'pending'
            const localMetaKeys = new Set([
              'local_id', 'server_id', 'sync_status', 'deleted_at', 'last_sync_attempt_at',
              'synced_at', 'retry_count', 'last_sync_error', 'server_updated_at', 'sync_base', 'conflict_record',
            ])
            const syncBase = syncStatus === 'synced'
              ? Object.fromEntries(Object.entries(record).filter(([key]) => !localMetaKeys.has(key)))
              : null
            cursor.update({
              ...record,
              local_id: typeof record.local_id === 'string' ? record.local_id : String(record.id),
              server_id: typeof record.server_id === 'string' ? record.server_id : syncStatus === 'synced' ? String(record.id) : null,
              sync_status: syncStatus,
              deleted_at: typeof record.deleted_at === 'string' ? record.deleted_at : null,
              last_sync_attempt_at: typeof record.last_sync_attempt_at === 'string' ? record.last_sync_attempt_at : null,
              synced_at: typeof record.synced_at === 'string' ? record.synced_at : null,
              retry_count: typeof record.retry_count === 'number' ? record.retry_count : 0,
              last_sync_error: typeof record.last_sync_error === 'string' ? record.last_sync_error : null,
              server_updated_at: typeof record.server_updated_at === 'string' ? record.server_updated_at : null,
              sync_base: record.sync_base && typeof record.sync_base === 'object' ? record.sync_base : syncBase,
              conflict_record: record.conflict_record && typeof record.conflict_record === 'object' ? record.conflict_record : null,
            })
            cursor.continue()
          }
        }
      }
    }

    request.onblocked = () => {
      databasePromise = null
      reject(new Error('Local database upgrade is blocked by another open LEN_DEN tab. Close other tabs and retry.'))
    }
    request.onerror = () => {
      databasePromise = null
      reject(storageError(request.error))
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        if (activeDatabase === database) {
          activeDatabase = null
          databasePromise = null
        }
      }
      database.onclose = () => {
        if (activeDatabase === database) {
          activeDatabase = null
          databasePromise = null
        }
      }
      activeDatabase = database
      databasePromise = Promise.resolve(database)
      resolve(database)
    }
  })
  return databasePromise
}

function storageError(error: unknown) {
  if (error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
    return new Error('Browser storage is full. Free device storage before saving more offline data.')
  }
  return new Error(error instanceof Error ? `Local database error: ${error.message}` : 'Could not open local offline storage.')
}

function abortWithError(transaction: IDBTransaction, reject: (error: unknown) => void, error: unknown) {
  reject(error)
  try {
    transaction.abort()
  } catch {
    // The transaction may already have completed; the original operation error is still reported.
  }
}

function metadata<T extends { id: string; user_id: string; created_at?: string; updated_at?: string }>(
  value: T,
  syncStatus: SyncStatus,
): LocalRecord<T> {
  const now = new Date().toISOString()
  const deletedAt = 'deleted_at' in value ? (value as T & { deleted_at?: string | null }).deleted_at ?? null : null
  const updatedAt = value.updated_at ?? now
  return {
    ...value,
    local_id: value.id,
    server_id: syncStatus === 'synced' ? value.id : null,
    sync_status: syncStatus,
    created_at: value.created_at ?? now,
    updated_at: updatedAt,
    deleted_at: deletedAt,
    last_sync_attempt_at: null,
    synced_at: syncStatus === 'synced' ? now : null,
    retry_count: 0,
    last_sync_error: null,
    server_updated_at: syncStatus === 'synced' ? updatedAt : null,
    sync_base: syncStatus === 'synced' ? { ...value } : null,
    conflict_record: null,
  }
}

function storedRecord<T extends LocalRecord<{ id: string; user_id: string }>>(record: T) {
  const key = getLocalEncryptionKey(record.user_id)
  return key ? encryptLocalRecord(record, key) : record
}

function decodedRecord<T extends { id: string; user_id: string }>(record: LocalRecord<T>): LocalRecord<T> {
  return decryptLocalRecord(record)
}

export async function putLocalBatch<T extends {
    storeName: StoreName
    value: { id: string; user_id: string; created_at?: string; updated_at?: string; deleted_at?: string | null }
    syncStatus?: SyncStatus
  }>(writes: T[]) {
  if (!writes.length) return
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...new Set(writes.map(({ storeName }) => storeName))], 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const saved: Array<LocalRecord<{ id: string; user_id: string }>> = []
    for (const [index, write] of writes.entries()) {
      const store = transaction.objectStore(write.storeName)
      const request = store.get(write.value.id)
      request.onsuccess = () => {
        try {
          const stored = request.result as LocalRecord<typeof write.value> | undefined
          const current = stored ? decodedRecord(stored) : undefined
          if (current && current.user_id !== write.value.user_id) {
            transaction.abort()
            reject(new Error('Refusing to overwrite a record owned by a different account.'))
            return
          }
          const next = metadata(write.value, write.syncStatus ?? 'pending')
          saved[index] = {
            ...next,
            local_id: current?.local_id ?? next.local_id,
            server_id: write.syncStatus === 'synced' ? write.value.id : current?.server_id ?? null,
            created_at: current?.created_at ?? next.created_at,
            synced_at: write.syncStatus === 'synced' ? next.synced_at : current?.synced_at ?? null,
            retry_count: write.syncStatus === 'synced' ? 0 : current?.retry_count ?? 0,
            last_sync_error: write.syncStatus === 'synced' ? null : current?.last_sync_error ?? null,
            server_updated_at: write.syncStatus === 'synced' ? next.server_updated_at : current?.server_updated_at ?? null,
            sync_base: write.syncStatus === 'synced' ? next.sync_base : current?.sync_base ?? null,
            conflict_record: write.syncStatus === 'synced' ? null : current?.conflict_record ?? null,
          }
          store.put(storedRecord(saved[index]))
        } catch (error) {
          abortWithError(transaction, reject, error)
        }
      }
      request.onerror = () => { reject(storageError(request.error)) }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error) ?? new Error('The local database transaction was aborted.'))
  })
  for (const userId of new Set(writes.map(({ value }) => value.user_id))) notifyLocalChange(userId)
}

function runTransaction<T>(database: IDBDatabase, storeName: StoreName, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    let transaction: IDBTransaction
    let request: IDBRequest<T>
    try {
      transaction = database.transaction(storeName, mode)
      request = operation(transaction.objectStore(storeName))
    } catch (error) {
      reject(storageError(error))
      return
    }
    let result: T
    request.onsuccess = () => { result = request.result }
    request.onerror = () => { reject(storageError(request.error)) }
    transaction.oncomplete = () => resolve(result)
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function putLocal<T extends { id: string; user_id: string }>(
  storeName: StoreName,
  value: T,
  syncStatus: SyncStatus = 'pending',
) {
  const database = await openDatabase()
  const record = await new Promise<LocalRecord<T>>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const read = store.get(value.id)
    let saved: LocalRecord<T>
    read.onsuccess = () => {
      try {
        const stored = read.result as LocalRecord<T> | undefined
        const current = stored ? decodedRecord(stored) : undefined
        if (current && current.user_id !== value.user_id) {
          transaction.abort()
          reject(new Error('Refusing to overwrite a record owned by a different account.'))
          return
        }
        const next = metadata(value, syncStatus)
        saved = {
          ...next,
          local_id: current?.local_id ?? next.local_id,
          server_id: syncStatus === 'synced' ? value.id : current?.server_id ?? null,
          created_at: current?.created_at ?? next.created_at,
          synced_at: syncStatus === 'synced' ? next.synced_at : current?.synced_at ?? null,
          retry_count: syncStatus === 'synced' ? 0 : current?.retry_count ?? 0,
          last_sync_error: syncStatus === 'synced' ? null : current?.last_sync_error ?? null,
          server_updated_at: syncStatus === 'synced' ? next.server_updated_at : current?.server_updated_at ?? null,
          sync_base: syncStatus === 'synced' ? next.sync_base : current?.sync_base ?? null,
          conflict_record: syncStatus === 'synced' ? null : current?.conflict_record ?? null,
        }
        store.put(storedRecord(saved))
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    read.onerror = () => reject(storageError(read.error))
    transaction.oncomplete = () => resolve(saved)
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
  notifyLocalChange(value.user_id)
  return record
}

export async function getLocal<T extends { id: string; user_id: string }>(
  storeName: StoreName,
  id: string,
  userId: string,
): Promise<LocalRecord<T> | null> {
  const database = await openDatabase()
  const stored = await runTransaction(database, storeName, 'readonly', (store) => store.get(id)) as LocalRecord<T> | undefined
  const record = stored ? decodedRecord(stored) : undefined
  return record?.user_id === userId && !record.deleted_at ? record : null
}

export async function listLocal<T extends { id: string; user_id: string }>(
  storeName: StoreName,
  userId: string,
): Promise<Array<LocalRecord<T>>> {
  const database = await openDatabase()
  const stored = await runTransaction(database, storeName, 'readonly', (store) => store.index('user_id').getAll(IDBKeyRange.only(userId))) as Array<LocalRecord<T>>
  const records = stored.map((record) => decodedRecord(record))
  return records.filter((record) => record.user_id === userId && !record.deleted_at)
}

export async function deleteLocal<T extends { id: string; user_id: string }>(
  storeName: StoreName,
  id: string,
  userId: string,
  syncStatus: SyncStatus = 'pending',
) {
  const current = await getLocal<T>(storeName, id, userId)
  if (!current) throw new Error('This record could not be found in this account’s local database.')
  const record = {
    ...current,
    deleted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    sync_status: syncStatus,
  }
  const database = await openDatabase()
  await runTransaction(database, storeName, 'readwrite', (store) => store.put(storedRecord(record)))
  notifyLocalChange(userId)
}

export async function cacheServerRecords<T extends { id: string; user_id: string }>(storeName: StoreName, userId: string, values: T[]) {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const request = store.index('user_id').getAll(IDBKeyRange.only(userId))
    request.onsuccess = () => {
      try {
        const existing = new Map((request.result as Array<LocalRecord<T>>)
          .map((record) => decodedRecord(record))
          .map((record) => [record.id, record]))
        for (const value of values) {
          if (value.user_id !== userId) {
            transaction.abort()
            reject(new Error('Refusing to cache a record owned by a different account.'))
            return
          }
          const current = existing.get(value.id)
          if (current && current.sync_status !== 'synced') {
            if (current.sync_status !== 'conflict' && current.server_id && current.sync_base) {
              if (!syncSnapshotsEqual(value, current.sync_base)) {
                current.sync_status = 'conflict'
                current.conflict_record = { ...value }
                current.last_sync_error = 'The server record changed while this local record had unsynchronized edits.'
                store.put(storedRecord(current))
              }
            }
            continue
          }
          store.put(storedRecord(metadata(value, 'synced')))
        }
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    request.onerror = () => reject(storageError(request.error))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function syncSnapshotsEqual(left: Record<string, unknown>, right: Record<string, unknown>) {
  const sharedKeys = Object.keys(left).filter((key) => key in right)
  return sharedKeys.length > 0 && sharedKeys.every((key) => stableStringify(left[key]) === stableStringify(right[key]))
}

export async function pendingLocalCount(userId: string) {
  return (await listSyncQueue(userId)).length
}

export async function hasPendingLocalChanges(userId: string, storeNames: StoreName[] = [...STORE_NAMES]) {
  const queue = await listSyncQueue(userId)
  return queue.some(({ storeName, record }) => (
    storeNames.includes(storeName) && (record.sync_status === 'pending' || record.sync_status === 'syncing')
  ))
}

export type SyncQueueEntry = {
  storeName: StoreName
  record: LocalRecord<{ id: string; user_id: string }> & Record<string, unknown>
}

export async function listSyncQueue(userId: string): Promise<SyncQueueEntry[]> {
  const database = await openDatabase()
  const entries = await Promise.all(STORE_NAMES.map(async (storeName) => {
    const records = await runTransaction(
      database,
      storeName,
      'readonly',
      (store) => store.index('user_id').getAll(IDBKeyRange.only(userId)),
    ) as Array<LocalRecord<{ id: string; user_id: string }> & Record<string, unknown>>
    return records
      .filter((record) => record.user_id === userId && record.sync_status !== 'synced')
      .map((record) => ({ storeName, record: decodedRecord(record) }))
  }))
  return entries.flat()
}

export type SyncCounts = Record<SyncStatus, number>

export async function getSyncCounts(userId: string): Promise<SyncCounts> {
  const entries = await listSyncQueue(userId)
  const counts: SyncCounts = { synced: 0, pending: 0, syncing: 0, failed: 0, conflict: 0 }
  for (const { record } of entries) counts[record.sync_status] += 1
  return counts
}

export type SyncMetadataUpdate = Partial<Pick<
  LocalMetadata,
  'sync_status' | 'server_id' | 'last_sync_attempt_at' | 'synced_at' | 'retry_count'
  | 'last_sync_error' | 'server_updated_at' | 'sync_base' | 'conflict_record'
>>

export async function updateSyncMetadata(
  storeName: StoreName,
  id: string,
  userId: string,
  update: SyncMetadataUpdate,
  expectedUpdatedAt?: string,
) {
  const database = await openDatabase()
  return new Promise<boolean>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const request = store.get(id)
    let updated = false
    request.onsuccess = () => {
      try {
        const stored = request.result as LocalRecord<{ id: string; user_id: string }> | undefined
        const current = stored ? decodedRecord(stored) : undefined
        if (!current || current.user_id !== userId || (expectedUpdatedAt && current.updated_at !== expectedUpdatedAt)) return
        store.put(storedRecord({ ...current, ...update }))
        updated = true
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    request.onerror = () => reject(storageError(request.error))
    transaction.oncomplete = () => resolve(updated)
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function confirmSyncSuccess(
  storeName: StoreName,
  id: string,
  userId: string,
  serverRecord: Record<string, unknown>,
  serverId: string,
  expectedUpdatedAt: string,
) {
  const database = await openDatabase()
  return new Promise<boolean>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const request = store.get(id)
    let updated = false
    request.onsuccess = () => {
      try {
        const stored = request.result as LocalRecord<{ id: string; user_id: string }> | undefined
        const current = stored ? decodedRecord(stored) : undefined
        if (!current || current.user_id !== userId || current.updated_at !== expectedUpdatedAt) return
        const normalizedServerRecord = { ...serverRecord, id: current.id, user_id: userId }
        const syncedAt = new Date().toISOString()
        store.put(storedRecord({
          ...current,
          ...normalizedServerRecord,
          local_id: current.local_id,
          server_id: serverId,
          sync_status: 'synced',
          synced_at: syncedAt,
          retry_count: 0,
          last_sync_error: null,
          server_updated_at: typeof serverRecord['updated_at'] === 'string' ? serverRecord['updated_at'] : null,
          sync_base: { ...normalizedServerRecord },
          conflict_record: null,
        }))
        updated = true
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    request.onerror = () => reject(storageError(request.error))
    transaction.oncomplete = () => {
      resolve(updated)
      if (updated) notifyLocalChange(userId)
    }
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function markLocalRecordDeletedFromServer(storeName: StoreName, id: string, userId: string) {
  const database = await openDatabase()
  return new Promise<boolean>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const request = store.get(id)
    let updated = false
    request.onsuccess = () => {
      try {
        const stored = request.result as LocalRecord<{ id: string; user_id: string }> | undefined
        const current = stored ? decodedRecord(stored) : undefined
        if (!current || current.user_id !== userId) return
        const now = new Date().toISOString()
        if (current.sync_status !== 'synced' && !current.deleted_at) {
          store.put(storedRecord({
            ...current,
            sync_status: 'conflict',
            conflict_record: { __deleted: true, deleted_at: now },
            last_sync_error: 'This record was deleted on another device while this device had unsynchronized edits.',
          }))
          updated = true
          return
        }
        store.put(storedRecord({
          ...current,
          deleted_at: current.deleted_at ?? now,
          sync_status: 'synced',
          server_id: current.server_id ?? id,
          synced_at: now,
          retry_count: 0,
          last_sync_error: null,
          conflict_record: null,
        }))
        updated = true
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    request.onerror = () => reject(storageError(request.error))
    transaction.oncomplete = () => resolve(updated)
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function encryptLocalData(userId: string, key: Uint8Array) {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORE_NAMES], 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }

    for (const storeName of STORE_NAMES) {
      const cursorRequest = transaction.objectStore(storeName).openCursor()
      cursorRequest.onsuccess = () => {
        try {
          const cursor = cursorRequest.result
          if (!cursor) return
          const record = cursor.value as Record<string, unknown> & {
            id?: string
            user_id?: string
            sync_status?: string
            updated_at?: string
            encrypted_payload?: unknown
          }
          if (
            record.user_id === userId
            && typeof record.id === 'string'
            && typeof record.sync_status === 'string'
            && typeof record.updated_at === 'string'
            && !record.encrypted_payload
          ) {
            cursor.update(encryptLocalRecord(
              record as LocalRecord<{ id: string; user_id: string }>,
              key,
            ))
          }
          cursor.continue()
        } catch (error) {
          abortWithError(transaction, reject, error)
        }
      }
      cursorRequest.onerror = () => {
        transaction.abort()
        reject(storageError(cursorRequest.error))
      }
    }

    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function reencryptLocalData(userId: string, key: Uint8Array) {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORE_NAMES], 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }

    for (const storeName of STORE_NAMES) {
      const cursorRequest = transaction.objectStore(storeName).openCursor()
      cursorRequest.onsuccess = () => {
        try {
          const cursor = cursorRequest.result
          if (!cursor) return
          const record = cursor.value as Record<string, unknown> & {
            id?: string
            user_id?: string
            sync_status?: string
            updated_at?: string
            encrypted_payload?: unknown
          }
          if (
            record.user_id === userId
            && typeof record.id === 'string'
            && typeof record.sync_status === 'string'
            && typeof record.updated_at === 'string'
          ) {
            const localRecord = record as LocalRecord<{ id: string; user_id: string }>
            const decrypted = record.encrypted_payload ? decodedRecord(localRecord) : localRecord
            cursor.update(encryptLocalRecord(decrypted, key))
          }
          cursor.continue()
        } catch (error) {
          abortWithError(transaction, reject, error)
        }
      }
      cursorRequest.onerror = () => {
        transaction.abort()
        reject(storageError(cursorRequest.error))
      }
    }

    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function clearLocalData(userId: string) {
  const database = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction([...STORE_NAMES], 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }

    for (const storeName of STORE_NAMES) {
      const cursorRequest = transaction.objectStore(storeName).index('user_id').openCursor(IDBKeyRange.only(userId))
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result
        if (!cursor) return
        cursor.delete()
        cursor.continue()
      }
      cursorRequest.onerror = () => {
        transaction.abort()
        reject(storageError(cursorRequest.error))
      }
    }

    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
  notifyLocalChange(userId)
}

export async function recoverInterruptedSync(userId: string) {
  const queue = await listSyncQueue(userId)
  await Promise.all(queue.filter(({ record }) => record.sync_status === 'syncing').map(({ storeName, record }) => (
    updateSyncMetadata(storeName, record.id, userId, { sync_status: 'pending' })
  )))
}

export async function resolveSyncConflict(
  storeName: StoreName,
  id: string,
  userId: string,
  choice: 'local' | 'server',
) {
  const database = await openDatabase()
  return new Promise<boolean>((resolve, reject) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(storeName, 'readwrite')
    } catch (error) {
      reject(storageError(error))
      return
    }
    const store = transaction.objectStore(storeName)
    const request = store.get(id)
    let updated = false
    request.onsuccess = () => {
      try {
      const stored = request.result as LocalRecord<{ id: string; user_id: string }> | undefined
      const current = stored ? decodedRecord(stored) : undefined
      if (!current || current.user_id !== userId || current.sync_status !== 'conflict' || !current.conflict_record) return
      const serverRecord = current.conflict_record
      if (serverRecord.__deleted === true && choice === 'local') return
      const resolved = choice === 'server'
        ? {
            ...serverRecord,
            ...(serverRecord.__deleted === true ? current : {}),
            local_id: current.local_id,
            server_id: current.server_id ?? current.id,
            sync_status: 'synced' as const,
            synced_at: new Date().toISOString(),
            retry_count: 0,
            last_sync_error: null,
            server_updated_at: typeof serverRecord.updated_at === 'string' ? serverRecord.updated_at : current.server_updated_at,
            sync_base: serverRecord.__deleted === true ? current.sync_base : { ...serverRecord },
            conflict_record: null,
            deleted_at: serverRecord.__deleted === true
              ? (typeof serverRecord.deleted_at === 'string' ? serverRecord.deleted_at : new Date().toISOString())
              : null,
          }
        : {
            ...current,
            sync_status: 'pending' as const,
            server_updated_at: typeof serverRecord.updated_at === 'string' ? serverRecord.updated_at : current.server_updated_at,
            sync_base: { ...serverRecord },
            conflict_record: null,
            retry_count: 0,
            last_sync_error: null,
          }
      store.put(storedRecord(resolved as LocalRecord<{ id: string; user_id: string }>))
      updated = true
      } catch (error) {
        abortWithError(transaction, reject, error)
      }
    }
    request.onerror = () => reject(storageError(request.error))
    transaction.oncomplete = () => resolve(updated)
    transaction.onerror = () => reject(storageError(transaction.error))
    transaction.onabort = () => reject(storageError(transaction.error))
  })
}

export async function localDatabaseAvailable() {
  const database = await openDatabase()
  return database.version === DATABASE_VERSION
}
