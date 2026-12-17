/** Authorization errors. Messages are safe to show: they never contain tokens or the device code. */
export declare class BrowserAuthError extends Error {
    constructor(message: string);
}
export declare class SessionStoreError extends Error {
    constructor(message: string);
}
/** The session can no longer be renewed. The user has to log in again. */
export declare class SessionExpiredError extends Error {
    constructor(message: string);
}
/** The authorization service could not be reached. The local session is kept. */
export declare class AuthUnavailableError extends Error {
    constructor(message: string);
}
//# sourceMappingURL=errors.d.ts.map