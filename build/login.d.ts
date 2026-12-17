/** Browser login. A tool call cannot wait for a person, so the login runs on in the background. */
import { type PendingAuthorization } from './auth/browser-auth.js';
import { type Site } from './auth/sites.js';
export declare function runningLogin(): PendingAuthorization | undefined;
export declare function loginOutcome(): string | undefined;
/** Start a login, or return the one already waiting for approval. */
export declare function beginLogin(region: Site | undefined, label: string | undefined): Promise<{
    pending: PendingAuthorization;
    isNew: boolean;
}>;
/** Wait for the user to approve, up to the given time. */
export declare function waitForLogin(seconds: number): Promise<void>;
export declare function cancelLogin(): Promise<void>;
//# sourceMappingURL=login.d.ts.map