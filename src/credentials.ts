/** Which credential and which API address a request uses. */
import type { AuthApp } from './auth/app.js'
import { chooseCredential, type ApiKey, type Credentials } from './auth/credential-choice.js'
import { SessionManager } from './auth/session-manager.js'
import { nowSeconds } from './auth/session.js'
import { sameOrigin, SITE_API_BASE_URLS } from './auth/sites.js'
import { route, type Route } from './tiers.js'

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
export function configuredBaseUrl(): string | undefined {
    const raw = (process.env.SOMARK_API_BASE_URL || '').trim()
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

// Set through the set_api_key tool. Gone when this process exits.
let memoryKey: ApiKey | undefined

export function setApiKey(value: string): void {
    memoryKey = { value, source: 'memory', at: nowSeconds() }
}

export function configuredApiKey(): ApiKey | undefined {
    if (memoryKey) {
        return memoryKey
    }
    const value = process.env.SOMARK_API_KEY?.trim()
    return value ? { value, source: 'env', at: sessions.state.seenAt('env', value, nowSeconds()) } : undefined
}

export interface ServerCredentials extends Credentials {
    /** SOMARK_API_BASE_URL points to another host than the one the session is for, so the session is not used. */
    blockedBy?: string
}

export async function gatherCredentials(): Promise<ServerCredentials> {
    const key = configuredApiKey()
    const session = await sessions.load()
    const chosen = chooseCredential(session, key)
    const target = configuredBaseUrl()
    if (chosen.use !== 'session' || !session || !target || sameOrigin(target, session.baseUrl)) {
        return chosen
    }
    return { ...chosen, use: key ? 'api_key' : 'none', blockedBy: target }
}

/** The tier of the next request: the official API, the free tier or a private deployment. */
export async function currentRoute(): Promise<Route> {
    const configured = configuredBaseUrl()
    return route({
        configuredBaseUrl: configured,
        // Only an address outside SoMark needs the session: it may be the one the login is for.
        session: configured ? await sessions.load() : undefined,
    })
}

export function apiBaseUrl({ use, session }: Credentials): string {
    const configured = configuredBaseUrl()
    if (configured) {
        return configured
    }
    return use === 'session' && session ? session.baseUrl : SITE_API_BASE_URLS.cn
}
