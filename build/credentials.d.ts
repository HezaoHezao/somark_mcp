/** Which credential and which API address a request uses. */
import type { AuthApp } from './auth/app.js';
import { type ApiKey, type Credentials } from './auth/credential-choice.js';
import { SessionManager } from './auth/session-manager.js';
import { type Route } from './tiers.js';
export declare const APP: AuthApp;
export declare const sessions: SessionManager;
/**
 * SOMARK_API_BASE_URL, validated, or undefined when it is not set.
 * - Mainland China: https://somark.cn/api/v1
 * - Outside mainland China: https://somark.ai/api/v1
 */
export declare function configuredBaseUrl(): string | undefined;
export declare function setApiKey(value: string): void;
export declare function configuredApiKey(): ApiKey | undefined;
export interface ServerCredentials extends Credentials {
    /** SOMARK_API_BASE_URL points to another host than the one the session is for, so the session is not used. */
    blockedBy?: string;
}
export declare function gatherCredentials(): Promise<ServerCredentials>;
/** The tier of the next request: the official API, the free tier or a private deployment. */
export declare function currentRoute(): Promise<Route>;
export declare function apiBaseUrl({ use, session }: Credentials): string;
//# sourceMappingURL=credentials.d.ts.map