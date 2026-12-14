/** Browser approval for a project session. The device code stays in this process's memory. */
import type { AuthApp } from './app.js';
import { type PostJson } from './request.js';
export interface SessionDraft {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    sessionExpiresAt: string;
    sessionId: number;
    accountLabel: string;
    projectId: string;
    projectName: string;
    baseUrl: string;
}
/** A started authorization, waiting for the user to approve it in the browser. */
export declare class PendingAuthorization {
    #private;
    readonly app: AuthApp;
    readonly origin: string;
    readonly verificationUri: string;
    readonly verificationCode: string;
    readonly interval: number;
    /** Epoch milliseconds. */
    readonly expiresAt: number;
    constructor(app: AuthApp, origin: string, verificationUri: string, verificationCode: string, interval: number, 
    /** Epoch milliseconds. */
    expiresAt: number, deviceCode: string);
    tokenRequest(): Record<string, string>;
}
export declare function startAuthorization(opts: {
    app: AuthApp;
    origin: string;
    deviceLabel?: string;
    deviceId?: string;
    post?: PostJson;
}): Promise<PendingAuthorization>;
export type Sleep = (seconds: number, signal?: AbortSignal) => Promise<void>;
/** Poll until the user approves, cancels, or the request expires. Returns a project session, never an API key. */
export declare function waitForApproval(pending: PendingAuthorization, opts?: {
    post?: PostJson;
    sleep?: Sleep;
    signal?: AbortSignal;
}): Promise<SessionDraft>;
//# sourceMappingURL=browser-auth.d.ts.map