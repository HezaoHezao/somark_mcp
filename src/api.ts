/** Requests to the SoMark API, each carrying exactly one credential. */
import { randomUUID } from 'crypto'
import { reasonHint, requestNotice, sessionBlockedNotice } from './auth/credential-choice.js'
import { messageOf, reasonOf } from './auth/request.js'
import type { Session } from './auth/session.js'
import { APP, apiBaseUrl, currentRoute, gatherCredentials, sessions } from './credentials.js'

export interface ParseResponse {
    code: number
    message?: string
    data?: {
        task_id?: string
        status?: string
        result?: {
            file_name?: string
            imgs?: unknown
            outputs?: {
                markdown?: string
                json?: unknown
            }
        } | null
        error?: string | null
        metadata?: {
            page_num?: number
            file_type?: string
        } | null
    } | null
}

type SuccessfulParse = NonNullable<ParseResponse['data']> & { result: NonNullable<NonNullable<ParseResponse['data']>['result']> }

const MAX_RETRIES = 2
const RETRY_HTTP_STATUSES = new Set([500, 502, 503, 504])
const RUNNING_STATUSES = new Set(['waiting', 'queuing', 'processing', 'converting', 'success'])
const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 10 * 60 * 1000

/** Parse a document and wait for its result. */
export async function parseDocument(file: File, fields: Array<[string, string]>): Promise<SuccessfulParse> {
    const post = await openConnection()
    let response = await post('/parse/sync', fields, file)
    // A retried submission can reach the task its first attempt created. The API then answers with that
    // task's status instead of waiting for it.
    const deadline = Date.now() + POLL_TIMEOUT_MS
    let taskId = runningTaskId(response)
    while (taskId) {
        if (Date.now() >= deadline) {
            throw new Error(`Task ${taskId} is still running. Try again later.`)
        }
        await sleep(POLL_INTERVAL_MS)
        response = await post('/parse/async_check', [['task_id', taskId]])
        taskId = runningTaskId(response)
    }
    const { data } = response
    if (String(data?.status ?? '').toLowerCase() === 'failed') {
        throw new Error(`API error: ${data?.error || `Task ${data?.task_id ?? ''} failed`}`)
    }
    if (!data?.result) {
        throw new Error('API response is missing data.result')
    }
    return { ...data, result: data.result }
}

function runningTaskId({ data }: ParseResponse): string | undefined {
    if (!data?.task_id || data.result) {
        return undefined
    }
    return RUNNING_STATUSES.has(String(data.status ?? '').toLowerCase()) ? data.task_id : undefined
}

/** Remaining pages of the account, and the pages each project used. Filters apply to the latter only. */
export async function fetchUsage(fields: Array<[string, string]>): Promise<Record<string, unknown>> {
    if ((await currentRoute()).tier === 'oxr') {
        throw new Error('The free tier (oxr) has no usage query.')
    }
    const post = await openConnection()
    const response = await post('/usage', fields)
    return (response.data ?? {}) as Record<string, unknown>
}

type Post = (endpoint: string, fields: Array<[string, string]>, file?: File) => Promise<ParseResponse>

/** Choose the tier and the credential once, so that submitting and polling use the same ones. */
async function openConnection(): Promise<Post> {
    const way = await currentRoute()
    if (way.tier !== 'auto') {
        if ('problem' in way) {
            throw new Error(way.problem)
        }
        // The free tier takes no credential, and a private deployment only its own key.
        return poster(way.baseUrl, undefined, way.tier === 'private' ? way.key : undefined)
    }
    const credentials = await gatherCredentials()
    const { use, session, key, blockedBy } = credentials
    const notice = blockedBy && session ? sessionBlockedNotice(session, blockedBy) : requestNotice(APP, credentials)
    if (notice) {
        console.error(notice)
    }
    if (use === 'none') {
        throw new Error(
            (blockedBy ? `${notice}\n` : '') +
                "Not logged in to SoMark. Call the 'login' tool, give the user the link and the code it returns, and try again once the user has approved it in the browser.",
        )
    }
    return poster(apiBaseUrl(credentials), use === 'session' ? session : undefined, use === 'api_key' ? key?.value : undefined)
}

/** Requests that carry the session's token, else the key, else no credential. */
function poster(baseUrl: string, session: Session | undefined, key: string | undefined): Post {
    return async (endpoint, fields, file) => {
        const idempotencyKey = randomUUID()
        let recovered = false
        for (let attempt = 0; ; attempt++) {
            const token = session ? await sessions.accessToken(session) : undefined
            const form = new FormData()
            if (file) {
                form.append('file', file)
            }
            if (!token && key) {
                form.append('api_key', key)
            }
            for (const [name, value] of fields) {
                form.append(name, value)
            }
            const headers: Record<string, string> = file ? { 'Idempotency-Key': idempotencyKey } : {}
            if (token) {
                headers.Authorization = `Bearer ${token}`
            }

            let response: Response
            try {
                response = await fetch(`${baseUrl}${endpoint}`, {
                    method: 'POST',
                    headers,
                    body: form,
                    // The token and the document go only to the authorized address.
                    redirect: token ? 'manual' : 'follow',
                })
            } catch (error) {
                if (!(error instanceof TypeError)) {
                    throw error
                }
                if (attempt < MAX_RETRIES) {
                    await sleep(2 ** attempt * 1000)
                    continue
                }
                throw new Error(`fetch failed - Cannot reach SoMark API at ${baseUrl}${endpoint}. Check your network connection.`)
            }

            if (RETRY_HTTP_STATUSES.has(response.status) && attempt < MAX_RETRIES) {
                await sleep(2 ** attempt * 1000)
                continue
            }
            const body = await response.text()
            const payload = parseJson(body)
            if (token && session && response.status === 401 && reasonOf(payload) === 'invalid_token') {
                if (recovered) {
                    throw new Error(sessions.expiredMessage())
                }
                recovered = true
                await sessions.recover(session, token)
                attempt -= 1 // Resending with the renewed token is not a retry.
                continue
            }
            if (!response.ok) {
                const detail = reasonHint(reasonOf(payload)) || messageOf(payload) || body.slice(0, 500)
                throw new Error(`API request failed: ${response.status} ${response.statusText} - ${detail}`)
            }
            const result = payload as ParseResponse | undefined
            if (typeof result?.code !== 'number') {
                throw new Error('The SoMark API returned a response that is not JSON')
            }
            if (result.code !== 0) {
                throw new Error(`API error (code ${result.code}): ${result.data?.error || result.message || 'Unknown error'}`)
            }
            return result
        }
    }
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return undefined
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}
