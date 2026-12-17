const ENV_ORDER = ['LC_ALL', 'LC_MESSAGES', 'LANGUAGE', 'LANG'];
function isChineseTag(tag) {
    return tag.trim().toLowerCase().startsWith('zh');
}
function envTag(env) {
    for (const name of ENV_ORDER) {
        let value = (env[name] ?? '').trim();
        if (name === 'LANGUAGE')
            value = value.split(':')[0].trim();
        const upper = value.toUpperCase();
        if (!value || upper === 'C' || upper === 'POSIX' || upper.startsWith('C.'))
            continue;
        return value;
    }
    return undefined;
}
/** ICU falls back to en-US when a Linux process has no locale, so only trust it where the OS always reports one. */
function systemTag() {
    if (process.platform !== 'win32' && process.platform !== 'darwin')
        return undefined;
    try {
        return Intl.DateTimeFormat().resolvedOptions().locale;
    }
    catch {
        return undefined;
    }
}
/** `zh` or `en`. SOMARK_LANG forces it. An unknown locale counts as Chinese, like the Python CLI. */
export function detectLanguage(env = process.env, system = systemTag) {
    const forced = (env.SOMARK_LANG ?? '').trim();
    const tag = forced || envTag(env) || system();
    if (!tag)
        return 'zh';
    return isChineseTag(tag) ? 'zh' : 'en';
}
export function isEnglish() {
    return detectLanguage() === 'en';
}
export function tr(zh, en) {
    return isEnglish() ? en : zh;
}
export function text(value) {
    return tr(value.zh, value.en);
}
//# sourceMappingURL=locale.js.map