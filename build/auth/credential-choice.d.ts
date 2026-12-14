/** When this machine has both a session and an API key, the one configured later is used. Never both. */
import type { AuthApp } from './app.js';
import type { Session } from './session.js';
export interface ApiKey {
    value: string;
    /** Where it came from, in both languages, for the status output. */
    source: 'option' | 'env' | 'file' | 'memory';
    /** Epoch seconds of the first time this value was seen. */
    at?: number;
}
export interface Credentials {
    use: 'session' | 'api_key' | 'none';
    session?: Session;
    key?: ApiKey;
}
export declare function chooseCredential(session: Session | undefined, key: ApiKey | undefined): Credentials;
export declare function maskKey(value: string): string;
/** One line per request, telling which credential is used when there are two. Undefined when there is nothing to say. */
export declare function requestNotice(app: AuthApp, { use, session, key }: Credentials): string | undefined;
/** Shown right after a login when an API key is still configured. */
export declare function loginNotice(app: AuthApp, session: Session, key: ApiKey): string;
/** The session token goes only to the API origin the login returned. */
export declare function sessionBlockedNotice(session: Session, target: string): string;
/** The credentials on this machine and which one a request would use. */
export declare function statusLines({ use, session, key }: Credentials): string[];
/** What the user can do about a credential the API rejected. */
export declare function reasonHint(reason: string): string | undefined;
//# sourceMappingURL=credential-choice.d.ts.map