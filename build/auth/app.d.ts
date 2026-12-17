/** A message in both languages. `tr` picks one from the machine's locale. */
export interface Text {
    zh: string;
    en: string;
}
/** The application that holds a session. One registered client_id per application. */
export interface AuthApp {
    /** Credential-store service name. Every application keeps its own sessions and never shares a refresh token. */
    service: string;
    /** Public identifier registered in the site's integration_clients table. */
    clientId: string;
    displayName: Text;
    /** How to log in again: a clause in Chinese, a full sentence in English. */
    loginAgain: Text;
    /** How to fall back to an API key: a clause in Chinese, a full sentence in English. */
    useApiKey: Text;
}
//# sourceMappingURL=app.d.ts.map