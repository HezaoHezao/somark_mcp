export interface ParseResponse {
    code: number;
    message?: string;
    data?: {
        task_id?: string;
        status?: string;
        result?: {
            file_name?: string;
            imgs?: unknown;
            outputs?: {
                markdown?: string;
                json?: unknown;
            };
        } | null;
        error?: string | null;
        metadata?: {
            page_num?: number;
            file_type?: string;
        } | null;
    } | null;
}
type SuccessfulParse = NonNullable<ParseResponse['data']> & {
    result: NonNullable<NonNullable<ParseResponse['data']>['result']>;
};
/** Parse a document and wait for its result. */
export declare function parseDocument(file: File, fields: Array<[string, string]>): Promise<SuccessfulParse>;
/** Remaining pages of the account, and the pages each project used. Filters apply to the latter only. */
export declare function fetchUsage(fields: Array<[string, string]>): Promise<Record<string, unknown>>;
export {};
//# sourceMappingURL=api.d.ts.map