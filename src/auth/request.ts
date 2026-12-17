export interface Reply {
  /** HTTP status. 0 means the request never got an answer. */
  status: number
  payload: unknown
  /** Seconds from the Retry-After header, 0 when absent. */
  retryAfter: number
}

export type PostJson = (url: string, body: Record<string, string>, signal?: AbortSignal) => Promise<Reply>

const TIMEOUT_MS = 30_000

/**
 * POST JSON to the authorization service. Never throws.
 * Redirects are refused: these bodies carry the device code or the refresh token.
 */
export const postJson: PostJson = async (url, body, signal) => {
  const controller = new AbortController()
  const abort = (): void => controller.abort()
  const timer = setTimeout(abort, TIMEOUT_MS)
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    })
    const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
    const payload: unknown = await response.json().catch(() => ({}))
    return { status: response.status, payload, retryAfter: retryAfter > 0 ? retryAfter : 0 }
  } catch {
    return { status: 0, payload: {}, retryAfter: 0 }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** `data` of a successful response, or undefined when the body is not the agreed shape. */
export function dataOf(payload: unknown): Record<string, unknown> | undefined {
  const body = asRecord(payload)
  if (!body || (body.code !== 0 && body.code !== undefined && body.code !== null)) return undefined
  return asRecord(body.data)
}

/** The stable reason code the backend puts in `data.reason`. */
export function reasonOf(payload: unknown): string {
  const reason = asRecord(asRecord(payload)?.data)?.reason
  return typeof reason === 'string' ? reason : ''
}

export function messageOf(payload: unknown): string {
  const message = asRecord(payload)?.message
  return typeof message === 'string' ? message : ''
}
