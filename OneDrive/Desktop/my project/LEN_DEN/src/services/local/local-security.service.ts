import { clearLocalData, encryptLocalData, reencryptLocalData } from '../../lib/db/database'
import {
  clearLocalEncryptionKey,
  decryptLocalText,
  deriveLocalPinKey,
  encryptLocalText,
  fromBase64,
  randomBytes,
  setLocalEncryptionKey,
  toBase64,
} from '../../lib/db/local-encryption'

const CONFIG_PREFIX = 'len-den-local-pin:'
const VERIFIER = 'LEN_DEN_LOCAL_DATA_PIN_VERIFIER'

type LocalPinConfig = {
  version: 1
  salt: string
  verifier: { iv: string; ciphertext: string }
}

function configKey(userId: string) {
  return `${CONFIG_PREFIX}${userId}`
}

function readConfig(userId: string): LocalPinConfig | null {
  const value = window.localStorage.getItem(configKey(userId))
  if (!value) return null
  const config: unknown = JSON.parse(value)
  if (
    typeof config !== 'object'
    || config === null
    || !('version' in config)
    || config.version !== 1
    || !('salt' in config)
    || typeof config.salt !== 'string'
    || !('verifier' in config)
    || typeof config.verifier !== 'object'
    || config.verifier === null
    || !('iv' in config.verifier)
    || typeof config.verifier.iv !== 'string'
    || !('ciphertext' in config.verifier)
    || typeof config.verifier.ciphertext !== 'string'
  ) {
    throw new Error('The local PIN configuration is damaged. Reset local encrypted data while online to continue.')
  }
  return config as LocalPinConfig
}

function validatePin(pin: string) {
  if (!/^\d{8,64}$/.test(pin)) {
    throw new Error('Use an 8-64 digit PIN to protect local financial data.')
  }
}

export function isLocalPinConfigured(userId: string) {
  return readConfig(userId) !== null
}

export async function enableLocalPin(userId: string, pin: string) {
  validatePin(pin)
  const salt = randomBytes(16)
  const key = await deriveLocalPinKey(pin, salt)
  const config: LocalPinConfig = {
    version: 1,
    salt: toBase64(salt),
    verifier: encryptLocalText(VERIFIER, key, userId, 'local-pin-verifier'),
  }
  window.localStorage.setItem(configKey(userId), JSON.stringify(config))
  try {
    await encryptLocalData(userId, key)
  } catch (error) {
    window.localStorage.removeItem(configKey(userId))
    throw error
  }
  setLocalEncryptionKey(userId, key)
}

export async function unlockLocalPin(userId: string, pin: string) {
  validatePin(pin)
  const config = readConfig(userId)
  if (!config) throw new Error('A local PIN has not been configured for this account.')
  const key = await deriveLocalPinKey(pin, fromBase64(config.salt))
  let verifier: string
  try {
    verifier = decryptLocalText(config.verifier, key, userId, 'local-pin-verifier')
  } catch {
    throw new Error('That local PIN is incorrect.')
  }
  if (verifier !== VERIFIER) throw new Error('That local PIN is incorrect.')
  await encryptLocalData(userId, key)
  setLocalEncryptionKey(userId, key)
}

export async function changeLocalPin(userId: string, currentPin: string, newPin: string) {
  validatePin(currentPin)
  validatePin(newPin)
  const config = readConfig(userId)
  if (!config) throw new Error('A local PIN has not been configured for this account.')

  const currentKey = await deriveLocalPinKey(currentPin, fromBase64(config.salt))
  let verifier: string
  try {
    verifier = decryptLocalText(config.verifier, currentKey, userId, 'local-pin-verifier')
  } catch {
    throw new Error('The current local PIN is incorrect.')
  }
  if (verifier !== VERIFIER) throw new Error('The current local PIN is incorrect.')

  const salt = randomBytes(16)
  const newKey = await deriveLocalPinKey(newPin, salt)
  const nextConfig: LocalPinConfig = {
    version: 1,
    salt: toBase64(salt),
    verifier: encryptLocalText(VERIFIER, newKey, userId, 'local-pin-verifier'),
  }

  setLocalEncryptionKey(userId, currentKey)
  window.localStorage.setItem(configKey(userId), JSON.stringify(nextConfig))
  try {
    await reencryptLocalData(userId, newKey)
  } catch (error) {
    window.localStorage.setItem(configKey(userId), JSON.stringify(config))
    throw error
  }
  setLocalEncryptionKey(userId, newKey)
}

export async function resetLocalPinAndData(userId: string) {
  await clearLocalData(userId)
  window.localStorage.removeItem(configKey(userId))
  clearLocalEncryptionKey(userId)
}

export function lockLocalData(userId: string) {
  clearLocalEncryptionKey(userId)
}
