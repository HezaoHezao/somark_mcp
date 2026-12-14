/** Preload for the server under test: keeps it off the real credential store and out of the real browser. */
import { register } from 'module'

register(
    'data:text/javascript,' +
        encodeURIComponent(`
            const stubs = { '@napi-rs/keyring': ${JSON.stringify(new URL('./fake-keyring.mjs', import.meta.url).href)} }
            export async function resolve(specifier, context, next) {
                return stubs[specifier] ? { url: stubs[specifier], shortCircuit: true } : next(specifier, context)
            }
        `),
)
