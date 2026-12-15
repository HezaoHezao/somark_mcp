import type { Session } from './auth/session.js';
export type Tier = 'auto' | 'oxr' | 'private';
export declare const OXR_BASE_URL = "https://free-oxr.somark.cn/api/v1";
export declare const OXR_MAX_BYTES: number;
export declare const OXR_MAX_PAGES = 20;
export declare const OXR_EXTENSIONS: string[];
export declare const OXR_LIMITS = "up to 10 MB and 20 pages per file; PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP only";
export declare function parseTier(value: string): Tier | undefined;
/** SOMARK_MODE, validated. Undefined when it is not set. */
export declare function configuredTier(): Tier | undefined;
export declare function chooseTier(tier: Tier, privateUrl?: string): void;
/** The tier in effect, and what set it. */
export declare function activeTier(): {
    tier: Tier;
    source: 'use_mode' | 'SOMARK_MODE' | 'default';
};
export declare function isOxrUrl(value: string): boolean;
/** Why this address cannot be a private deployment. Undefined when it can. */
export declare function privateUrlProblem(value: string): string | undefined;
/** The address chosen with use_mode, else SOMARK_PRIVATE_BASE_URL. */
export declare function privateBaseUrl(): string | undefined;
/** Only from the environment: a key is never written anywhere. */
export declare function privateApiKey(): string | undefined;
export type Route = {
    tier: 'auto';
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
    /** SOMARK_API_BASE_URL, validated. */
    configuredBaseUrl?: string;
    session?: Session;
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
export declare function route({ configuredBaseUrl, session }: RouteInputs): Route;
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