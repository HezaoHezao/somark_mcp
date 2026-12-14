import type { Text } from './app.js';
type Env = Record<string, string | undefined>;
/** `zh` or `en`. SOMARK_LANG forces it. An unknown locale counts as Chinese, like the Python CLI. */
export declare function detectLanguage(env?: Env, system?: () => string | undefined): 'zh' | 'en';
export declare function isEnglish(): boolean;
export declare function tr(zh: string, en: string): string;
export declare function text(value: Text): string;
export {};
//# sourceMappingURL=locale.d.ts.map