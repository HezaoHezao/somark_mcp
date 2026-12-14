import { BrowserAuthError } from './errors.js';
import { detectLanguage } from './locale.js';
export const SITE_ORIGINS = {
    cn: 'https://somark.cn',
    ai: 'https://somark.ai',
};
export const SITE_API_BASE_URLS = {
    cn: 'https://somark.cn/api/v1',
    ai: 'https://somark.ai/api/v1',
};
const OFFICIAL_HOSTS = new Set([
    'somark.cn',
    'www.somark.cn',
    'somark.ai',
    'www.somark.ai',
    'somark.tech',
    'www.somark.tech',
]);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
export function parseUrl(value) {
    try {
        const url = new URL(String(value ?? '').trim());
        // Credentials in a URL have no place here and make the host hard to read.
        return url.username || url.password ? undefined : url;
    }
    catch {
        return undefined;
    }
}
/** An official API address: https, on the default port of a SoMark host. */
export function isOfficialApiUrl(value) {
    const url = parseUrl(value);
    return url !== undefined && url.protocol === 'https:' && url.port === '' && OFFICIAL_HOSTS.has(url.hostname);
}
export function isLoopbackUrl(value) {
    const url = parseUrl(value);
    return url !== undefined && (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK_HOSTS.has(url.hostname);
}
/** Same scheme, host and port. The path may differ. */
export function sameOrigin(left, right) {
    const a = parseUrl(left);
    const b = parseUrl(right);
    return a !== undefined && b !== undefined && a.origin === b.origin;
}
export function siteForUrl(value) {
    const host = parseUrl(value)?.hostname ?? '';
    return host === 'somark.ai' || host.endsWith('.somark.ai') ? 'ai' : 'cn';
}
export function defaultSite() {
    return detectLanguage() === 'en' ? 'ai' : 'cn';
}
export function normalizeSite(value) {
    const choice = value.trim().toLowerCase();
    if (choice === 'cn' || choice === 'china')
        return 'cn';
    if (choice === 'ai' || choice === 'global')
        return 'ai';
    return undefined;
}
/**
 * The authorization origin for a site. SOMARK_AUTH_ORIGIN overrides it for integration tests:
 * https on any host, plain http only on loopback.
 */
export function resolveAuthOrigin(site) {
    const override = (process.env.SOMARK_AUTH_ORIGIN ?? '').trim();
    if (!override)
        return SITE_ORIGINS[site];
    const url = parseUrl(override);
    const allowed = url !== undefined &&
        (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)));
    if (!url || !allowed) {
        throw new BrowserAuthError('SOMARK_AUTH_ORIGIN must be https, or http on a loopback host');
    }
    return url.origin;
}
/** The approval page must belong to the origin this login started from. https, except on loopback. */
export function isTrustedVerificationUri(uri, origin) {
    const target = parseUrl(uri);
    const source = parseUrl(origin);
    if (!target || !source || target.hostname !== source.hostname)
        return false;
    if (target.protocol === 'https:')
        return true;
    return target.protocol === 'http:' && source.protocol === 'http:' && LOOPBACK_HOSTS.has(target.hostname);
}
//# sourceMappingURL=sites.js.map