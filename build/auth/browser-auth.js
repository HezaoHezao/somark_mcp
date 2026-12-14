var __classPrivateFieldSet = (this && this.__classPrivateFieldSet) || function (receiver, state, value, kind, f) {
    if (kind === "m") throw new TypeError("Private method is not writable");
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a setter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot write private member to an object whose class did not declare it");
    return (kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value)), value;
};
var __classPrivateFieldGet = (this && this.__classPrivateFieldGet) || function (receiver, state, kind, f) {
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");
    return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);
};
var _PendingAuthorization_deviceCode;
import { BrowserAuthError } from './errors.js';
import { text, tr } from './locale.js';
import { asRecord, dataOf, messageOf, postJson, reasonOf } from './request.js';
import { isLoopbackUrl, isOfficialApiUrl, isTrustedVerificationUri, sameOrigin } from './sites.js';
const DEFAULT_EXPIRES_IN = 600;
const DEFAULT_INTERVAL = 5;
const DEFAULT_TOKEN_TTL = 900;
function abnormal(detail = '') {
    const base = tr('授权服务返回异常', 'The authorization service returned an unexpected response');
    return new BrowserAuthError(detail ? `${base} (${detail})` : base);
}
/** Field names only, never values. For diagnosing a response that does not match the contract. */
function shapeOf(data) {
    return `fields: ${Object.keys(data).sort().join(',')}`;
}
function str(value) {
    return typeof value === 'string' ? value : '';
}
/** A positive whole number. The fallback applies only when the field is missing. */
function positiveInt(value, fallback) {
    if (value === undefined || value === null || value === 0)
        return fallback;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
/** A started authorization, waiting for the user to approve it in the browser. */
export class PendingAuthorization {
    constructor(app, origin, verificationUri, verificationCode, interval, 
    /** Epoch milliseconds. */
    expiresAt, deviceCode) {
        this.app = app;
        this.origin = origin;
        this.verificationUri = verificationUri;
        this.verificationCode = verificationCode;
        this.interval = interval;
        this.expiresAt = expiresAt;
        /** Private, so it cannot end up in logs or JSON by accident. */
        _PendingAuthorization_deviceCode.set(this, void 0);
        __classPrivateFieldSet(this, _PendingAuthorization_deviceCode, deviceCode, "f");
    }
    tokenRequest() {
        return { client_id: this.app.clientId, device_code: __classPrivateFieldGet(this, _PendingAuthorization_deviceCode, "f") };
    }
}
_PendingAuthorization_deviceCode = new WeakMap();
export async function startAuthorization(opts) {
    const post = opts.post ?? postJson;
    // The backend accepts exactly these four fields; any other field is a 400.
    const body = { client_id: opts.app.clientId, authorization_mode: 'project' };
    if (opts.deviceLabel)
        body.device_label = opts.deviceLabel;
    if (opts.deviceId)
        body.device_id = opts.deviceId;
    const url = `${opts.origin}/api/v2/integration_auth/requests`;
    let { status, payload } = await post(url, body);
    if (status === 400 && body.device_id) {
        // A backend from before device_id answers 400 to the extra field. Without it the login still works;
        // only a second login on this device adds an authorization instead of replacing the first.
        const { device_id: _dropped, ...withoutDeviceId } = body;
        ({ status, payload } = await post(url, withoutDeviceId));
    }
    if (status === 0) {
        throw new BrowserAuthError(tr(`无法连接授权服务 ${opts.origin}`, `Could not reach the authorization service at ${opts.origin}`));
    }
    const created = dataOf(payload);
    if (status !== 200 || !created) {
        const detail = [status === 200 ? '' : `HTTP ${status}`, messageOf(payload).slice(0, 200)].filter(Boolean).join(': ');
        throw abnormal(detail);
    }
    const verificationUri = str(created.verification_uri);
    const verificationCode = str(created.verification_code);
    const deviceCode = str(created.device_code);
    const expiresIn = positiveInt(created.expires_in, DEFAULT_EXPIRES_IN);
    const interval = positiveInt(created.interval, DEFAULT_INTERVAL);
    if (!created.request_id || !verificationUri || !verificationCode || !deviceCode || !expiresIn || !interval) {
        throw abnormal(shapeOf(created));
    }
    if (!isTrustedVerificationUri(verificationUri, opts.origin))
        throw abnormal();
    return new PendingAuthorization(opts.app, opts.origin, verificationUri, verificationCode, interval, Date.now() + expiresIn * 1000, deviceCode);
}
function expiredMessage(app) {
    return tr(`授权已过期，${app.loginAgain.zh}`, `Authorization expired. ${app.loginAgain.en}`);
}
function stopMessage(app, status, payload) {
    const reason = reasonOf(payload);
    const again = text(app.loginAgain);
    if (status === 403 || reason === 'access_denied') {
        return tr(`授权被取消，${again}`, `Authorization was cancelled. ${again}`);
    }
    if (status === 410 || reason === 'expired_token')
        return expiredMessage(app);
    if (status === 409) {
        return tr(`授权已失效，${again}`, `Authorization is no longer valid. ${again}`);
    }
    if (status === 404) {
        return tr(`授权请求无效，${again}`, `The authorization request is invalid. ${again}`);
    }
    return undefined;
}
const sleepFor = (seconds, signal) => new Promise(resolve => {
    const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
    };
    const timer = setTimeout(done, seconds * 1000);
    signal?.addEventListener('abort', done, { once: true });
    if (signal?.aborted)
        done();
});
/** Poll until the user approves, cancels, or the request expires. Returns a project session, never an API key. */
export async function waitForApproval(pending, opts = {}) {
    const { app, origin, interval } = pending;
    const post = opts.post ?? postJson;
    const pause = opts.sleep ?? sleepFor;
    while (Date.now() < pending.expiresAt) {
        if (opts.signal?.aborted)
            break;
        const { status, payload, retryAfter } = await post(`${origin}/api/v2/integration_auth/token`, pending.tokenRequest(), opts.signal);
        if (opts.signal?.aborted)
            break;
        if (status === 429) {
            await pause(Math.max(1, retryAfter || interval), opts.signal);
            continue;
        }
        const stop = stopMessage(app, status, payload);
        if (stop)
            throw new BrowserAuthError(stop);
        if (status === 0 || status >= 500) {
            await pause(interval, opts.signal);
            continue;
        }
        if (status !== 200)
            throw abnormal(`HTTP ${status}`);
        const data = dataOf(payload);
        if (!data)
            throw messageOf(payload) ? new BrowserAuthError(messageOf(payload)) : abnormal();
        if (data.status === 'pending') {
            await pause(interval, opts.signal);
            continue;
        }
        return draftFrom(app, origin, data);
    }
    if (opts.signal?.aborted) {
        throw new BrowserAuthError(tr(`授权被取消，${app.loginAgain.zh}`, `Authorization was cancelled. ${app.loginAgain.en}`));
    }
    throw new BrowserAuthError(expiredMessage(app));
}
function draftFrom(app, origin, data) {
    const accessToken = str(data.access_token);
    const refreshToken = str(data.refresh_token);
    const baseUrl = str(data.base_url).replace(/\/+$/, '');
    const loopback = isLoopbackUrl(origin);
    if (data.api_key && !accessToken) {
        // The site still runs the old flow. An API key obtained this way is refused, not saved.
        throw new BrowserAuthError(tr(`当前站点尚未开通项目授权，${app.useApiKey.zh}`, `Project authorization is not available on this site yet. ${app.useApiKey.en}`));
    }
    // Official sites must say "approved". Only a loopback test backend may leave the field out.
    const approved = 'status' in data ? data.status === 'approved' : loopback;
    const sessionId = positiveInt(data.session_id, 0);
    const expiresIn = positiveInt(data.expires_in, DEFAULT_TOKEN_TTL);
    if (!approved || !accessToken || !refreshToken || !baseUrl || !sessionId || !expiresIn) {
        throw abnormal(shapeOf(data));
    }
    // The origin is an official site or the one SOMARK_AUTH_ORIGIN names, such as a test deployment.
    if (!isOfficialApiUrl(baseUrl) && !sameOrigin(baseUrl, origin) && !(loopback && isLoopbackUrl(baseUrl)))
        throw abnormal();
    // The documented shape nests the project. Some deployments return it flat.
    const project = asRecord(data.project) ?? { id: data.project_id, name: data.project_name };
    return {
        accessToken,
        refreshToken,
        expiresIn,
        sessionExpiresAt: str(data.session_expires_at),
        sessionId,
        accountLabel: str(data.account_label),
        projectId: String(project.id ?? ''),
        projectName: str(project.name),
        baseUrl,
    };
}
//# sourceMappingURL=browser-auth.js.map