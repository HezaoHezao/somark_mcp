export interface Reply {
    /** HTTP status. 0 means the request never got an answer. */
    status: number;
    payload: unknown;
    /** Seconds from the Retry-After header, 0 when absent. */
    retryAfter: number;
}
export type PostJson = (url: string, body: Record<string, string>, signal?: AbortSignal) => Promise<Reply>;
/**
 * POST JSON to the authorization service. Never throws.
 * Redirects are refused: these bodies carry the device code or the refresh token.
 */
export declare const postJson: PostJson;
export declare function asRecord(value: unknown): Record<string, unknown> | undefined;
/** `data` of a successful response, or undefined when the body is not the agreed shape. */
export declare function dataOf(payload: unknown): Record<string, unknown> | undefined;
/** The stable reason code the backend puts in `data.reason`. */
export declare function reasonOf(payload: unknown): string;
export declare function messageOf(payload: unknown): string;
//# sourceMappingURL=request.d.ts.map