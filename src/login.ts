/** Browser login. A tool call cannot wait for a person, so the login runs on in the background. */
import { startAuthorization, waitForApproval, type PendingAuthorization } from './auth/browser-auth.js'
import { deviceLabel } from './auth/device.js'
import { tr } from './auth/locale.js'
import { defaultSite, resolveAuthOrigin, sameOrigin, SITE_API_BASE_URLS, siteForUrl, type Site } from './auth/sites.js'
import { APP, configuredApiKey, configuredBaseUrl, sessions } from './credentials.js'

interface RunningLogin {
    site: Site
    pending: PendingAuthorization
    abort: AbortController
    done: Promise<void>
}

let running: RunningLogin | undefined
/** Why the latest login ended without a session, or what the user should know about one that succeeded. */
let outcome: string | undefined

export function runningLogin(): PendingAuthorization | undefined {
    return running?.pending
}

export function loginOutcome(): string | undefined {
    return outcome
}

/** Start a login, or return the one already waiting for approval. */
export async function beginLogin(region: Site | undefined, label: string | undefined): Promise<{ pending: PendingAuthorization; isNew: boolean }> {
    const configured = configuredBaseUrl()
    const wanted = region ?? (configured ? siteForUrl(configured) : defaultSite())
    // A session for one site is useless while SOMARK_API_BASE_URL sends every request to another.
    if (configured && !process.env.SOMARK_AUTH_ORIGIN && !sameOrigin(configured, SITE_API_BASE_URLS[wanted])) {
        throw new Error(
            `SOMARK_API_BASE_URL is set to ${configured}, so a login to ${SITE_API_BASE_URLS[wanted]} would not be used. ` +
                'Remove SOMARK_API_BASE_URL from the MCP client configuration, or change it to that address, and restart the server.',
        )
    }
    const origin = resolveAuthOrigin(wanted)
    const site = siteForUrl(origin)

    if (running && running.site === site && running.pending.expiresAt > Date.now()) {
        return { pending: running.pending, isNew: false }
    }
    await cancelLogin()
    outcome = undefined

    try {
        await sessions.requireStore(site)
    } catch {
        throw new Error(
            tr(
                `系统凭据库不可用，${APP.useApiKey.zh}`,
                `The system credential store is unavailable. ${APP.useApiKey.en}`,
            ),
        )
    }
    const pending = await startAuthorization({
        app: APP,
        origin,
        deviceLabel: deviceLabel(label, sessions.state.read().deviceLabel),
        deviceId: sessions.state.deviceId(),
    })
    const abort = new AbortController()
    const login: RunningLogin = { site, pending, abort, done: Promise.resolve() }
    login.done = finish(login)
    running = login
    return { pending, isNew: true }
}

async function finish(login: RunningLogin): Promise<void> {
    try {
        const draft = await waitForApproval(login.pending, { signal: login.abort.signal })
        // Dates any API key already here to before this login, so that the login counts as the newer configuration.
        configuredApiKey()
        const { previousRevoked } = await sessions.complete(draft, login.site)
        if (!previousRevoked) {
            outcome = tr(
                '上一条应用授权未能在服务端撤销，请到工作台撤销',
                'The previous application authorization could not be revoked on the server. Revoke it in the workbench.',
            )
        }
    } catch (error) {
        if (!login.abort.signal.aborted) {
            outcome = error instanceof Error ? error.message : String(error)
        }
    } finally {
        if (running === login) {
            running = undefined
        }
    }
}

/** Wait for the user to approve, up to the given time. */
export async function waitForLogin(seconds: number): Promise<void> {
    if (!running || seconds <= 0) {
        return
    }
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
        running.done,
        new Promise<void>((resolve) => {
            timer = setTimeout(resolve, seconds * 1000)
        }),
    ])
    clearTimeout(timer)
}

export async function cancelLogin(): Promise<void> {
    const login = running
    if (!login) {
        return
    }
    login.abort.abort()
    await login.done
}
