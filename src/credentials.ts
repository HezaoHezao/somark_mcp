/** Which credential and which API address a request uses. */
import { createHash } from 'crypto'
import type { AuthApp } from './auth/app.js'
import { chooseCredential, type ApiKey, type Credentials } from './auth/credential-choice.js'
import { SessionManager } from './auth/session-manager.js'
import { nowSeconds } from './auth/session.js'
import { sameOrigin, SITE_API_BASE_URLS } from './auth/sites.js'
import type { Session } from './auth/session.js'
import { route, stripSlashes, tierOf, type Route } from './tiers.js'

export const APP: AuthApp = {
    service: 'somark-mcp',
    clientId: process.env.SOMARK_CLIENT_ID?.trim() || 'somark-mcp',
    displayName: { zh: 'SoMark MCP', en: 'SoMark MCP' },
    loginAgain: { zh: '请重新调用 login 工具登录', en: 'Call the login tool to log in again.' },
    useApiKey: {
        zh: '请在 MCP 客户端配置里设置 SOMARK_API_KEY',
        en: 'Set SOMARK_API_KEY in the MCP client configuration instead.',
    },
}

export const sessions = new SessionManager(APP)

/**
 * SOMARK_API_BASE_URL, validated, or undefined when it is not set.
 * - Mainland China: https://somark.cn/api/v1
 * - Outside mainland China: https://somark.ai/api/v1
 */
const HOLD_NAMES = ['SOMARK_API_KEY', 'SOMARK_API_BASE_URL'] as const

function digest(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** Ignore the current values until the user changes them. A tier or site switch calls this. */
export function holdEnv(): void {
    sessions.state.update(state => {
        const hold: Record<string, string> = {}
        for (const name of HOLD_NAMES) {
            const raw = process.env[name] ?? ''
            if (raw.trim()) hold[name] = digest(raw)
        }
        state.envHold = Object.keys(hold).length ? hold : undefined
    })
}

/** The variable's value, or undefined when a switch froze this exact value. Unsetting it lifts the freeze. */
export function envOpen(name: string): string | undefined {
    const raw = process.env[name] ?? ''
    const text = raw.trim()
    const known = sessions.state.read().envHold?.[name]
    if (known === undefined) return text || undefined
    if (text && known === digest(raw)) return undefined
    sessions.state.update(state => {
        if (!state.envHold) return
        delete state.envHold[name]
        if (Object.keys(state.envHold).length === 0) delete state.envHold
    })
    return text || undefined
}

export function heldEnvNames(): string[] {
    return HOLD_NAMES.filter(name => (process.env[name] ?? '').trim() !== '' && envOpen(name) === undefined)
}

export function configuredBaseUrl(): string | undefined {
    const raw = envOpen('SOMARK_API_BASE_URL')
    if (!raw) {
        return undefined
    }
    // Normalize: remove trailing slash
    const normalized = raw.replace(/\/+$/, '')
    let url: URL
    try {
        url = new URL(normalized)
    } catch {
        throw new Error(`Invalid SOMARK_API_BASE_URL: "${raw}". Must be a valid HTTP/HTTPS URL (e.g., https://somark.cn/api/v1)`)
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error(`SOMARK_API_BASE_URL must use http or https protocol, got: ${url.protocol}`)
    }
    return normalized
}

/**
 * One address and one key, as in SoMark MCP 1.0: SOMARK_API_BASE_URL and SOMARK_API_KEY in the MCP client configuration.
 * use_mode, login and set_api_key replace both until a restart, and logout goes back to the configuration.
 * A replacement drops the old address and key together, so a key only ever goes to the address it came with.
 */
export interface Pair {
    baseUrl?: string
    key?: ApiKey
}

/** Written by use_mode, login or set_api_key. Gone when this process exits. */
let written: Pair | undefined

/** SOMARK_API_BASE_URL and SOMARK_API_KEY. */
export function configuredPair(): Pair {
    const value = envOpen('SOMARK_API_KEY')
    return {
        baseUrl: configuredBaseUrl(),
        key: value ? { value, source: 'env', at: sessions.state.seenAt('env', value, nowSeconds()) } : undefined,
    }
}

/** The address and key in effect. */
export function currentPair(): Pair {
    return written ?? configuredPair()
}

/** Where the address in effect comes from. */
export function pairSource(): 'use_mode' | 'SOMARK_API_BASE_URL' {
    return written ? 'use_mode' : 'SOMARK_API_BASE_URL'
}

/** Replace the address and the key until a restart. Without a key, none is sent. */
export function writePair(baseUrl?: string, key?: string): void {
    written = {
        baseUrl: baseUrl ? stripSlashes(baseUrl) || undefined : undefined,
        key: key ? { value: key, source: 'memory', at: nowSeconds() } : undefined,
    }
}

/** Back to SOMARK_API_BASE_URL and SOMARK_API_KEY. */
export function useConfiguredPair(): void {
    written = undefined
}

/** The official API: the configured address and key when they are the official API's, else neither. */
export function switchToOfficial(session?: Session): void {
    if (tierOf(configuredBaseUrl(), session) === 'auto') {
        useConfiguredPair()
    } else {
        writePair()
    }
}

export interface ServerCredentials extends Credentials {
    /** The address in effect is on another host than the one the session is for, so the session is not used. */
    blockedBy?: string
}

/** The address in effect when it is the official API's. Undefined when there is none, or it is the free tier or a private deployment. */
export function officialBaseUrl(session?: Session): string | undefined {
    const { baseUrl } = currentPair()
    return baseUrl && tierOf(baseUrl, session) === 'auto' ? baseUrl : undefined
}

/** The key in effect when it came with the official API. A key set next to the free tier or a private deployment never goes there. */
export function officialApiKey(session?: Session): ApiKey | undefined {
    const { baseUrl, key } = currentPair()
    return tierOf(baseUrl, session) === 'auto' ? key : undefined
}

export async function gatherCredentials(): Promise<ServerCredentials> {
    const session = await sessions.load()
    const key = officialApiKey(session)
    const chosen = chooseCredential(session, key)
    const target = officialBaseUrl(session)
    if (chosen.use !== 'session' || !session || !target || sameOrigin(target, session.baseUrl)) {
        return chosen
    }
    return { ...chosen, use: key ? 'api_key' : 'none', blockedBy: target }
}

/** The tier of the next request: the official API, the free tier or a private deployment. */
export async function currentRoute(): Promise<Route> {
    const { baseUrl, key } = currentPair()
    // Only an address outside SoMark needs the session: it may be the one the login is for.
    return route({ baseUrl, key: key?.value, session: baseUrl ? await sessions.load() : undefined })
}

export function apiBaseUrl({ use, session }: Credentials): string {
    const configured = officialBaseUrl(session)
    if (configured) {
        return configured
    }
    return use === 'session' && session ? session.baseUrl : SITE_API_BASE_URLS.cn
}
