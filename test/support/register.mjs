/** Preload for the server under test: keeps it off the real credential store and out of the real browser. */
import { register } from 'module'

// FAKE_OXR stands in for the free tier of both sites, whose addresses are fixed in the server.
if (process.env.FAKE_OXR) {
    const realFetch = globalThis.fetch
    globalThis.fetch = (input, init) => realFetch(String(input).replace(/^https:\/\/free-oxr\.somark\.(cn|ai)/, process.env.FAKE_OXR), init)
}

register(
    'data:text/javascript,' +
        encodeURIComponent(`
            const stubs = { '@napi-rs/keyring': ${JSON.stringify(new URL('./fake-keyring.mjs', import.meta.url).href)} }
            export async function resolve(specifier, context, next) {
                return stubs[specifier] ? { url: stubs[specifier], shortCircuit: true } : next(specifier, context)
            }
        `),
)
