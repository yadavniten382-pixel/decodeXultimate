export function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message
  if (
    typeof error === 'object'
    && error !== null
    && 'message' in error
    && typeof error.message === 'string'
    && error.message
  ) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : ''
    return code && !error.message.includes(code) ? `${error.message} (${code})` : error.message
  }
  return fallback
}
