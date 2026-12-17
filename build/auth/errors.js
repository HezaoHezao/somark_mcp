/** Authorization errors. Messages are safe to show: they never contain tokens or the device code. */
export class BrowserAuthError extends Error {
    constructor(message) {
        super(message);
        this.name = 'BrowserAuthError';
    }
}
export class SessionStoreError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SessionStoreError';
    }
}
/** The session can no longer be renewed. The user has to log in again. */
export class SessionExpiredError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SessionExpiredError';
    }
}
/** The authorization service could not be reached. The local session is kept. */
export class AuthUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AuthUnavailableError';
    }
}
//# sourceMappingURL=errors.js.map