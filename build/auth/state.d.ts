export interface SeenKey {
    hash: string;
    at: number;
}
export interface State {
    /** client_id -> site */
    sessions?: Record<string, string>;
    /** source (env, file) -> first time this key value was seen there */
    seenKeys?: Record<string, SeenKey>;
    deviceLabel?: string;
    /**
     * A random id made on the first login, with nothing about the machine in it. The server uses it to tell
     * that this application logs in again on the same device, and then replaces the earlier authorization.
     */
    deviceId?: string;
    /** Environment variable name -> hash of the value frozen by a tier or site switch. */
    envHold?: Record<string, string>;
}
export declare function stateDir(): string;
export declare class StateFile {
    private readonly file;
    constructor(service: string, dir?: string);
    read(): State;
    update(change: (state: State) => void): void;
    /** This device's id, made and saved the first time. Undefined when it cannot be saved: an id that changes every time is no use. */
    deviceId(): string | undefined;
    /** When this key value was first seen in this place. A changed value counts as newly configured. */
    seenAt(source: string, key: string, now: number): number;
    /** The user configured this key just now, even if the same value was there before. */
    markKey(source: string, key: string, now: number): void;
}
//# sourceMappingURL=state.d.ts.map