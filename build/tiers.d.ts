import { type Site } from './auth/sites.js';
import type { Session } from './auth/session.js';
export type Tier = 'auto' | 'oxr' | 'private';
/** The free tier of each site: somark.ai serves it outside mainland China. */
export declare const OXR_BASE_URLS: Record<Site, string>;
export declare const OXR_MAX_BYTES: number;
export declare const OXR_MAX_PAGES = 20;
export declare const OXR_EXTENSIONS: string[];
export declare const OXR_LIMITS = "up to 10 MB and 20 pages per file; PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP only";
export declare function stripSlashes(value: string): string;
export declare function isOxrUrl(value: string): boolean;
/** Why this address cannot be a private deployment. Undefined when it can. */
export declare function privateUrlProblem(value: string): string | undefined;
/** An address of the official API: a SoMark host, the one the login is for, or SOMARK_AUTH_ORIGIN's (a test deployment). */
export declare function isOfficialTarget(url: string, session?: Session): boolean;
/** The tier an address stands for. No address is the official API. */
export declare function tierOf(url: string | undefined, session?: Session): Tier;
export type Route = 
/** The official API. baseUrl is the address when there is one. */
{
    tier: 'auto';
    baseUrl?: string;
} | {
    tier: 'oxr';
    baseUrl: string;
} | {
    tier: 'private';
    baseUrl: string;
    key?: string;
} | {
    tier: 'private';
    problem: string;
};
export interface RouteInputs {
    /** The address in effect. */
    baseUrl?: string;
    /** The key that came with it. */
    key?: string;
    session?: Session;
}
/** The tier of the next request, and for a private deployment its address and key. */
export declare function route({ baseUrl, key, session }: RouteInputs): Route;
/** Why the free tier does not take this file, or undefined when it does. The tier would not parse all of it. */
export declare function oxrRefusal(filePath: string): string | undefined;
/**
 * Pages of a PDF, read without a PDF library. Undefined when it cannot be told.
 *
 * The root of the page tree, an object of /Type /Pages, holds the total in /Count. It is a plain object,
 * or one of the objects compressed into an object stream (/Type /ObjStm).
 */
export declare function pdfPageCount(data: Buffer): number | undefined;
//# sourceMappingURL=tiers.d.ts.map