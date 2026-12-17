import type { AuthApp } from './auth/app.js';
import { type ApiKey, type Credentials } from './auth/credential-choice.js';
import { SessionManager } from './auth/session-manager.js';
import type { Session } from './auth/session.js';
import { type Route } from './tiers.js';
export declare const APP: AuthApp;
export declare const sessions: SessionManager;
/** Ignore the current values until the user changes them. A tier or site switch calls this. */
export declare function holdEnv(): void;
/** The variable's value, or undefined when a switch froze this exact value. Unsetting it lifts the freeze. */
export declare function envOpen(name: string): string | undefined;
export declare function heldEnvNames(): string[];
export declare function configuredBaseUrl(): string | undefined;
/**
 * One address and one key, as in SoMark MCP 1.0: SOMARK_API_BASE_URL and SOMARK_API_KEY in the MCP client configuration.
 * use_mode, login and set_api_key replace both until a restart, and logout goes back to the configuration.
 * A replacement drops the old address and key together, so a key only ever goes to the address it came with.
 */
export interface Pair {
    baseUrl?: string;
    key?: ApiKey;
}
/** SOMARK_API_BASE_URL and SOMARK_API_KEY. */
export declare function configuredPair(): Pair;
/** The address and key in effect. */
export declare function currentPair(): Pair;
/** Where the address in effect comes from. */
export declare function pairSource(): 'use_mode' | 'SOMARK_API_BASE_URL';
/** Replace the address and the key until a restart. Without a key, none is sent. */
export declare function writePair(baseUrl?: string, key?: string): void;
/** Back to SOMARK_API_BASE_URL and SOMARK_API_KEY. */
export declare function useConfiguredPair(): void;
/** The official API: the configured address and key when they are the official API's, else neither. */
export declare function switchToOfficial(session?: Session): void;
export interface ServerCredentials extends Credentials {
    /** The address in effect is on another host than the one the session is for, so the session is not used. */
    blockedBy?: string;
}
/** The address in effect when it is the official API's. Undefined when there is none, or it is the free tier or a private deployment. */
export declare function officialBaseUrl(session?: Session): string | undefined;
/** The key in effect when it came with the official API. A key set next to the free tier or a private deployment never goes there. */
export declare function officialApiKey(session?: Session): ApiKey | undefined;
export declare function gatherCredentials(): Promise<ServerCredentials>;
/** The tier of the next request: the official API, the free tier or a private deployment. */
export declare function currentRoute(): Promise<Route>;
export declare function apiBaseUrl({ use, session }: Credentials): string;
//# sourceMappingURL=credentials.d.ts.map