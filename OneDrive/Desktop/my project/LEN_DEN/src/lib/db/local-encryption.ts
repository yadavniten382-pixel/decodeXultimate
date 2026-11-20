import { gcm } from '@noble/ciphers/aes.js'

type KeyMaterial = Uint8Array
type EncryptedPayload = {
  iv: string
  ciphertext: string
}
type StoredEnvelope = {
  id: string
  user_id: string
  sync_status: string
  updated_at: string
  encrypted_payload: EncryptedPayload
}

const keys = new Map<string, KeyMaterial>()

function encodeBase64(value: Uint8Array) {
  let binary = ''
  for (const byte of value) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decodeBase64(value: string) {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function additionalData(userId: string, recordId: string) {
  return new TextEncoder().encode(`${userId}:${recordId}`)
}

export async function deriveLocalPinKey(pin: string, salt: Uint8Array) {
  const saltBuffer = new ArrayBuffer(salt.byteLength)
  new Uint8Array(saltBuffer).set(salt)
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBuffer, iterations: 600_000, hash: 'SHA-256' },
    material,
    256,
  )
  return new Uint8Array(bits)
}

export function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length))
}

export function toBase64(value: Uint8Array) {
  return encodeBase64(value)
}

export function fromBase64(value: string) {
  return decodeBase64(value)
}

export function encryptLocalText(value: string, key: KeyMaterial, userId: string, recordId: string): EncryptedPayload {
  const iv = randomBytes(12)
  const ciphertext = gcm(key, iv, additionalData(userId, recordId)).encrypt(new TextEncoder().encode(value))
  return { iv: encodeBase64(iv), ciphertext: encodeBase64(ciphertext) }
}

export function decryptLocalText(payload: EncryptedPayload, key: KeyMaterial, userId: string, recordId: string) {
  const plaintext = gcm(key, decodeBase64(payload.iv), additionalData(userId, recordId))
    .decrypt(decodeBase64(payload.ciphertext))
  return new TextDecoder().decode(plaintext)
}

export function setLocalEncryptionKey(userId: string, key: KeyMaterial) {
  clearLocalEncryptionKey(userId)
  keys.set(userId, key.slice())
}

export function clearLocalEncryptionKey(userId: string) {
  keys.get(userId)?.fill(0)
  keys.delete(userId)
}

export function clearAllLocalEncryptionKeys() {
  for (const userId of keys.keys()) clearLocalEncryptionKey(userId)
}

export function getLocalEncryptionKey(userId: string) {
  return keys.get(userId)
}

export function hasLocalEncryptionKey(userId: string) {
  return keys.has(userId)
}

export function encryptLocalRecord<T extends { id: string; user_id: string; sync_status: string; updated_at: string }>(
  record: T,
  key: KeyMaterial,
): StoredEnvelope {
  const { id, user_id: userId, sync_status: syncStatus, updated_at: updatedAt, ...privateFields } = record
  return {
    id,
    user_id: userId,
    sync_status: syncStatus,
    updated_at: updatedAt,
    encrypted_payload: encryptLocalText(JSON.stringify(privateFields), key, userId, id),
  }
}

export function decryptLocalRecord<T extends { id: string; user_id: string; sync_status: string; updated_at: string }>(
  record: T | StoredEnvelope,
): T {
  if (!('encrypted_payload' in record)) return record as T
  const key = getLocalEncryptionKey(record.user_id)
  if (!key) throw new Error('This account’s local data is locked. Unlock it with your local PIN.')
  const privateFields = JSON.parse(
    decryptLocalText(record.encrypted_payload, key, record.user_id, record.id),
  ) as Record<string, unknown>
  return {
    ...privateFields,
    id: record.id,
    user_id: record.user_id,
    sync_status: record.sync_status,
    updated_at: record.updated_at,
  } as T
}
