/** A project session. Its tokens live only in the system credential store. */
import type { AuthApp } from './app.js';
import type { SessionDraft } from './browser-auth.js';
export interface Session {
    site: string;
    clientId: string;
    sessionId: number;
    accountLabel: string;
    projectId: string;
    projectName: string;
    baseUrl: string;
    accessToken: string;
    refreshToken: string;
    /** All times are epoch seconds. */
    accessExpiresAt: number;
    sessionExpiresAt: number;
    configuredAt: number;
}
export declare function nowSeconds(): number;
/** The backend sends UTC without a zone suffix. An unreadable value falls back to the 30-day limit. */
export declare function sessionExpiry(value: string, now?: number): number;
export declare function sessionFromDraft(draft: SessionDraft, site: string, clientId: string): Session;
export declare function dumpSession(session: Session): string;
export declare function loadSession(raw: string): Session | undefined;
/** The part of a credential store this module uses. `undefined`/`null` means there is no entry. */
export interface KeyringBackend {
    getPassword(service: string, user: string): string | null | undefined;
    setPassword(service: string, user: string, password: string): void;
    deletePassword(service: string, user: string): void;
}
/** Every credential-store failure surfaces as SessionStoreError. Nothing falls back to a plaintext file. */
export declare class SessionStore {
    private readonly service;
    private readonly backend;
    constructor(service: string, backend: KeyringBackend);
    static open(app: AuthApp): Promise<SessionStore>;
    save(session: Session): void;
    load(site: string, clientId: string): Session | undefined;
    delete(site: string, clientId: string): void;
    private guard;
}
//# sourceMappingURL=session.d.ts.map