export type Site = 'cn' | 'ai';
export declare const SITE_ORIGINS: Record<Site, string>;
export declare const SITE_API_BASE_URLS: Record<Site, string>;
export declare function parseUrl(value: string | undefined): URL | undefined;
/** An official API address: https, on the default port of a SoMark host. */
export declare function isOfficialApiUrl(value: string | undefined): boolean;
export declare function isLoopbackUrl(value: string | undefined): boolean;
/** Same scheme, host and port. The path may differ. */
export declare function sameOrigin(left: string | undefined, right: string | undefined): boolean;
export declare function siteForUrl(value: string | undefined): Site;
export declare function defaultSite(): Site;
export declare function normalizeSite(value: string): Site | undefined;
/**
 * The authorization origin for a site. SOMARK_AUTH_ORIGIN overrides it for integration tests:
 * https on any host, plain http only on loopback.
 */
export declare function resolveAuthOrigin(site: Site): string;
/** The approval page must belong to the origin this login started from. https, except on loopback. */
export declare function isTrustedVerificationUri(uri: string, origin: string): boolean;
//# sourceMappingURL=sites.d.ts.map