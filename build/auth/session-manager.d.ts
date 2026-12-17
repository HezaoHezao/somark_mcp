import type { AuthApp } from './app.js';
import type { SessionDraft } from './browser-auth.js';
import { type PostJson } from './request.js';
import { SessionStore, type Session } from './session.js';
import { type Site } from './sites.js';
import { StateFile } from './state.js';
export interface SessionManagerDeps {
    openStore?: (app: AuthApp) => Promise<SessionStore>;
    post?: PostJson;
    dir?: string;
}
export interface LoginResult {
    session: Session;
    /** False when an earlier session was replaced but the server did not confirm its revocation. */
    previousRevoked: boolean;
}
export interface LogoutResult {
    hadSession: boolean;
    /** The server confirmed the revocation. */
    revoked: boolean;
    /** The record is gone from this machine's credential store. */
    removed: boolean;
}
export declare class SessionManager {
    readonly app: AuthApp;
    readonly state: StateFile;
    private readonly openStore;
    private readonly post;
    private readonly dir;
    constructor(app: AuthApp, deps?: SessionManagerDeps);
    /** The saved session, or undefined when there is none, it is past its 30 days, or the store cannot be read. */
    load(): Promise<Session | undefined>;
    /** Throws SessionStoreError when there is no usable credential store. Call before sending the user to the browser. */
    requireStore(site: Site): Promise<void>;
    /** Save the approved session, then revoke the one it replaces. Throws SessionStoreError when it cannot be saved. */
    complete(draft: SessionDraft, site: Site): Promise<LoginResult>;
    logout(): Promise<LogoutResult>;
    /** A token that is good for at least a few more seconds. */
    accessToken(session: Session): Promise<string>;
    /** The API rejected this token. Renew it, unless a concurrent request already did. */
    recover(session: Session, rejected: string): Promise<void>;
    expiredMessage(): string;
    private savedSite;
    private current;
    private refresh;
    /** Login, refresh and logout all rewrite the stored session, so only one of them runs at a time. */
    private locked;
    private revoke;
    private forget;
    private fallbackZh;
    private disabledMessage;
    /** Reasons after which the backend will never renew this session again. */
    private terminalMessage;
}
//# sourceMappingURL=session-manager.d.ts.map