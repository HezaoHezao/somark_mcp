/**
 * Where requests go, like `somark use` in the SoMark CLI:
 * - auto: the official API, with the login or SOMARK_API_KEY. The default.
 * - oxr: the free tier. No credential; at most 10 MB and 20 pages per file.
 * - private: a private deployment, with the key in SOMARK_PRIVATE_API_KEY if it needs one.
 * The login and the official key never go to the free tier or a private deployment, with one exception
 * that keeps old setups working: see route().
 */
import * as fs from 'fs'
import * as path from 'path'
import { constants, inflateSync } from 'zlib'
import { isOfficialApiUrl, parseUrl, sameOrigin } from './auth/sites.js'
import type { Session } from './auth/session.js'

export type Tier = 'auto' | 'oxr' | 'private'

export const OXR_BASE_URL = 'https://free-oxr.somark.cn/api/v1'
export const OXR_MAX_BYTES = 10 * 1024 * 1024
export const OXR_MAX_PAGES = 20
export const OXR_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.webp']
export const OXR_LIMITS = 'up to 10 MB and 20 pages per file; PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP only'

/** Set by the use_mode tool. Gone when this process exits. */
let chosen: { tier: Tier; privateUrl?: string } | undefined

export function parseTier(value: string): Tier | undefined {
    const tier = value.trim().toLowerCase()
    if (tier === 'api') return 'auto'
    return tier === 'auto' || tier === 'oxr' || tier === 'private' ? tier : undefined
}

/** SOMARK_MODE, validated. Undefined when it is not set. */
export function configuredTier(): Tier | undefined {
    const raw = (process.env.SOMARK_MODE ?? '').trim()
    if (!raw) return undefined
    const tier = parseTier(raw)
    if (!tier) {
        throw new Error(`Invalid SOMARK_MODE: "${raw}". Use auto, oxr or private.`)
    }
    return tier
}

export function chooseTier(tier: Tier, privateUrl?: string): void {
    chosen = { tier, privateUrl: privateUrl?.trim().replace(/\/+$/, '') || undefined }
}

/** The tier in effect, and what set it. */
export function activeTier(): { tier: Tier; source: 'use_mode' | 'SOMARK_MODE' | 'default' } {
    if (chosen) return { tier: chosen.tier, source: 'use_mode' }
    const configured = configuredTier()
    return configured ? { tier: configured, source: 'SOMARK_MODE' } : { tier: 'auto', source: 'default' }
}

export function isOxrUrl(value: string): boolean {
    return value.trim().replace(/\/+$/, '') === OXR_BASE_URL
}

/** Why this address cannot be a private deployment. Undefined when it can. */
export function privateUrlProblem(value: string): string | undefined {
    const url = parseUrl(value)
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
        return `A private deployment address must start with http:// or https://: ${value}`
    }
    if (isOfficialApiUrl(`https://${url.hostname}`) || isOxrUrl(value)) {
        return `${value} is an official SoMark address, not a private deployment. Use auto for the official API, oxr for the free tier.`
    }
    return undefined
}

/** The address chosen with use_mode, else SOMARK_PRIVATE_BASE_URL. */
export function privateBaseUrl(): string | undefined {
    const value = chosen?.privateUrl || (process.env.SOMARK_PRIVATE_BASE_URL ?? '').trim()
    return value ? value.replace(/\/+$/, '') : undefined
}

/** Only from the environment: a key is never written anywhere. */
export function privateApiKey(): string | undefined {
    return (process.env.SOMARK_PRIVATE_API_KEY ?? '').trim() || undefined
}

export type Route =
    | { tier: 'auto' }
    | { tier: 'oxr'; baseUrl: string }
    | { tier: 'private'; baseUrl: string; key?: string }
    | { tier: 'private'; problem: string }

export interface RouteInputs {
    /** SOMARK_API_BASE_URL, validated. */
    configuredBaseUrl?: string
    session?: Session
}

/**
 * The tier of the next request. On auto, SOMARK_API_BASE_URL can decide by itself:
 * - the free tier's address is oxr;
 * - an address outside SoMark is a private deployment when it is the private tier's own address and
 *   SOMARK_PRIVATE_API_KEY is set: that key goes only to that address;
 * - otherwise, until a tier is chosen, it works as before the tiers: SOMARK_API_KEY goes there, the login
 *   does not. Once a tier is chosen, neither goes there.
 * A private deployment without a key has to be chosen: SOMARK_MODE=private or use_mode.
 */
export function route({ configuredBaseUrl, session }: RouteInputs): Route {
    const { tier, source } = activeTier()
    if (tier === 'oxr') return { tier, baseUrl: OXR_BASE_URL }
    if (tier === 'private') {
        const url = privateBaseUrl()
        if (!url) {
            return {
                tier,
                problem:
                    'The private tier is chosen, but it has no address. Set SOMARK_PRIVATE_BASE_URL in the MCP client configuration, ' +
                    "or call use_mode with mode 'private' and the address the user gives.",
            }
        }
        const problem = privateUrlProblem(url)
        return problem ? { tier, problem } : { tier, baseUrl: url, key: privateApiKey() }
    }
    const target = configuredBaseUrl
    if (!target) return { tier: 'auto' }
    if (isOxrUrl(target)) return { tier: 'oxr', baseUrl: OXR_BASE_URL }
    const authOrigin = (process.env.SOMARK_AUTH_ORIGIN ?? '').trim()
    const official = isOfficialApiUrl(target) || sameOrigin(target, session?.baseUrl) || (!!authOrigin && sameOrigin(target, authOrigin))
    if (official) return { tier: 'auto' }
    const own = privateBaseUrl()
    const key = own && sameOrigin(target, own) ? privateApiKey() : undefined
    if (key) return { tier: 'private', baseUrl: target, key }
    if (source === 'default') return { tier: 'auto' }
    return {
        tier: 'private',
        problem:
            `SOMARK_API_BASE_URL (${target}) is not an official SoMark address, so neither the login nor SOMARK_API_KEY is sent there. ` +
            'For a private deployment set SOMARK_MODE=private and SOMARK_PRIVATE_BASE_URL, with SOMARK_PRIVATE_API_KEY if it needs a key.',
    }
}

/** Why the free tier does not take this file, or undefined when it does. The tier would not parse all of it. */
export function oxrRefusal(filePath: string): string | undefined {
    const login = "To parse it, log in with the 'login' tool and use the official API."
    const extension = path.extname(filePath).toLowerCase()
    if (!OXR_EXTENSIONS.includes(extension)) {
        return `The free tier does not take ${extension || 'files without an extension'}; only PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP. ${login}`
    }
    const size = fs.statSync(filePath).size
    if (size > OXR_MAX_BYTES) {
        return `The free tier takes files up to 10 MB; this one is ${(size / 1024 / 1024).toFixed(2)} MB and was not uploaded. ${login}`
    }
    if (extension !== '.pdf') return undefined
    const pages = pdfPageCount(fs.readFileSync(filePath))
    if (pages === undefined) {
        return `The free tier takes up to 20 pages per file, and the page count of this PDF could not be read. It was not uploaded. ${login}`
    }
    if (pages > OXR_MAX_PAGES) {
        return `The free tier takes up to 20 pages per file; this PDF has ${pages}. It was not uploaded. ${login}`
    }
    return undefined
}

/**
 * Pages of a PDF, read without a PDF library. Undefined when it cannot be told.
 *
 * The root of the page tree, an object of /Type /Pages, holds the total in /Count. It is a plain object,
 * or one of the objects compressed into an object stream (/Type /ObjStm).
 */
export function pdfPageCount(data: Buffer): number | undefined {
    const text = data.toString('latin1')
    const totals: number[] = []
    const count = (chunk: string): void => {
        if (!/\/Type\s*\/Pages\b/.test(chunk)) return
        const found = /\/Count\s+(\d+)/.exec(chunk)
        if (found) totals.push(Number(found[1]))
    }
    for (const [, body] of text.matchAll(/\d+\s+\d+\s+obj\b([\s\S]*?)\bendobj/g)) {
        const at = body.indexOf('stream')
        const head = at < 0 ? body : body.slice(0, at)
        if (at < 0 || !/\/Type\s*\/ObjStm\b/.test(head)) {
            count(body)
            continue
        }
        const first = /\/First\s+(\d+)/.exec(head)
        if (!first) continue
        let plain: string
        try {
            const packed = Buffer.from(body.slice(at + 'stream'.length).replace(/^[\r\n]+/, ''), 'latin1')
            plain = inflateSync(packed, { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1')
        } catch {
            continue
        }
        const start = Number(first[1])
        const offsets = plain.slice(0, start).trim().split(/\s+/).filter((_, index) => index % 2 === 1).map(Number)
        if (offsets.some((offset) => !Number.isInteger(offset))) continue
        offsets.forEach((offset, index) => {
            const end = index + 1 < offsets.length ? offsets[index + 1] : plain.length - start
            count(plain.slice(start + offset, start + end))
        })
    }
    return totals.length ? Math.max(...totals) : undefined
}
