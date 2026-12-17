const TIMEOUT_MS = 30000;
/**
 * POST JSON to the authorization service. Never throws.
 * Redirects are refused: these bodies carry the device code or the refresh token.
 */
export const postJson = async (url, body, signal) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, TIMEOUT_MS);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted)
        abort();
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(body),
            redirect: 'error',
            signal: controller.signal,
        });
        const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
        const payload = await response.json().catch(() => ({}));
        return { status: response.status, payload, retryAfter: retryAfter > 0 ? retryAfter : 0 };
    }
    catch {
        return { status: 0, payload: {}, retryAfter: 0 };
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
};
export function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
/** `data` of a successful response, or undefined when the body is not the agreed shape. */
export function dataOf(payload) {
    const body = asRecord(payload);
    if (!body || (body.code !== 0 && body.code !== undefined && body.code !== null))
        return undefined;
    return asRecord(body.data);
}
/** The stable reason code the backend puts in `data.reason`. */
export function reasonOf(payload) {
    const reason = asRecord(asRecord(payload)?.data)?.reason;
    return typeof reason === 'string' ? reason : '';
}
export function messageOf(payload) {
    const message = asRecord(payload)?.message;
    return typeof message === 'string' ? message : '';
}
//# sourceMappingURL=request.js.map