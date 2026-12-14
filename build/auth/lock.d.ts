/** Run `action` while holding the lock file. The file never contains a token. */
export declare function withLock<T>(file: string, action: () => Promise<T>, waitMs?: number): Promise<T>;
//# sourceMappingURL=lock.d.ts.map