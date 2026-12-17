/**
 * Where requests go, like `somark use` in the SoMark CLI. There is one address and one key (credentials.ts),
 * and the address decides the tier:
 * - none, or an official SoMark address: auto, the official API with the login or the key;
 * - the free tier's address: oxr, no credential, at most 10 MB and 20 pages per file;
 * - any other address: private, a private deployment, with the key when there is one.
 * The login never goes to oxr or a private deployment.
 */
import * as fs from 'fs'
import * as path from 'path'
import { constants, inflateSync } from 'zlib'
import { isOfficialApiUrl, parseUrl, sameOrigin, type Site } from './auth/sites.js'
import type { Session } from './auth/session.js'

export type Tier = 'auto' | 'oxr' | 'private'

/** The free tier of each site: somark.ai serves it outside mainland China. */
export const OXR_BASE_URLS: Record<Site, string> = {
    cn: 'https://free-oxr.somark.cn/api/v1',
    ai: 'https://free-oxr.somark.ai/api/v1',
}
export const OXR_MAX_BYTES = 10 * 1024 * 1024
export const OXR_MAX_PAGES = 20
export const OXR_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.webp']
export const OXR_LIMITS = 'up to 10 MB and 20 pages per file; PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP only'

export function stripSlashes(value: string): string {
    return value.trim().replace(/\/+$/, '')
}

export function isOxrUrl(value: string): boolean {
    return Object.values(OXR_BASE_URLS).includes(stripSlashes(value))
}

/** Why this address cannot be a private deployment. Undefined when it can. */
export function privateUrlProblem(value: string): string | undefined {
    const url = parseUrl(value)
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
        return `A private deployment address must start with http:// or https://: ${value}`
    }
    if (isOfficialApiUrl(`https://${url.hostname}`) || isOxrUrl(value)) {
        return `${value} is an official SoMark address, not a private deployment. Use api for the official API, oxr for the free tier.`
    }
    return undefined
}

/** An address of the official API: a SoMark host, the one the login is for, or SOMARK_AUTH_ORIGIN's (a test deployment). */
export function isOfficialTarget(url: string, session?: Session): boolean {
    const authOrigin = (process.env.SOMARK_AUTH_ORIGIN ?? '').trim()
    return isOfficialApiUrl(url) || sameOrigin(url, session?.baseUrl) || (!!authOrigin && sameOrigin(url, authOrigin))
}

/** The tier an address stands for. No address is the official API. */
export function tierOf(url: string | undefined, session?: Session): Tier {
    if (!url) return 'auto'
    if (isOxrUrl(url)) return 'oxr'
    return isOfficialTarget(url, session) ? 'auto' : 'private'
}

export type Route =
    /** The official API. baseUrl is the address when there is one. */
    | { tier: 'auto'; baseUrl?: string }
    | { tier: 'oxr'; baseUrl: string }
    | { tier: 'private'; baseUrl: string; key?: string }
    | { tier: 'private'; problem: string }

export interface RouteInputs {
    /** The address in effect. */
    baseUrl?: string
    /** The key that came with it. */
    key?: string
    session?: Session
}

/** The tier of the next request, and for a private deployment its address and key. */
export function route({ baseUrl, key, session }: RouteInputs): Route {
    const url = baseUrl ? stripSlashes(baseUrl) || undefined : undefined
    const tier = tierOf(url, session)
    if (!url || tier === 'auto') {
        return { tier: 'auto', baseUrl: url }
    }
    if (tier === 'oxr') {
        return { tier, baseUrl: url }
    }
    const problem = privateUrlProblem(url)
    return problem ? { tier, problem } : { tier, baseUrl: url, key }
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
