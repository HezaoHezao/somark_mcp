/**
 * Credential behavior of the built server, against a local stand-in for the SoMark backend.
 * Usage: pnpm build && pnpm test:auth
 */
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as zlib from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const SERVER = path.join(here, '..', 'build', 'index.js')
const PRELOAD = pathToFileURL(path.join(here, 'support', 'register.mjs')).href
const PDF = path.join(here, 'test.pdf')

let home
let backend
let clients

beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'somark-mcp-'))
    clients = []
    backend = await startBackend()
})

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    await new Promise((resolve) => backend.server.close(resolve))
    fs.rmSync(home, { recursive: true, force: true })
})

/** Records every request, and refuses the bodies the real backend refuses. */
async function startBackend() {
    const state = {
        requests: [],
        approved: true,
        rejectTokenOnce: false,
        refreshReason: undefined,
        parseReplies: [],
        issued: 0,
        sessionId: 7,
        rejectDeviceId: false,
    }
    const reply = (res, status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(body))
    }
    const ok = (res, data) => reply(res, 200, { code: 0, message: 'ok', data })
    const refuse = (res, status, reason) => reply(res, status, { code: status, message: reason, data: { reason } })
    const tokens = () => {
        state.issued += 1
        return {
            status: 'approved',
            access_token: `access-token-${state.issued}`,
            refresh_token: `refresh-token-${state.issued}`,
            expires_in: 900,
            session_expires_at: '2099-01-01T00:00:00',
            session_id: state.sessionId,
            account_label: 'me@test',
            project: { id: 'prj_1', name: 'Project One' },
            base_url: `${state.url}/api/v1`,
        }
    }
    state.server = http.createServer(async (req, res) => {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const raw = Buffer.concat(chunks)
        const type = req.headers['content-type'] ?? ''
        const form = type.startsWith('multipart/') ? await new Response(raw, { headers: { 'Content-Type': type } }).formData() : undefined
        const body = form ? Object.fromEntries(form) : JSON.parse(raw.toString() || '{}')
        const bearer = req.headers.authorization?.replace('Bearer ', '')
        state.requests.push({ path: req.url, body, bearer, idempotencyKey: req.headers['idempotency-key'] })

        switch (req.url) {
            case '/api/v2/integration_auth/requests':
                // A backend from before device_id refuses the extra field.
                if (state.rejectDeviceId && body.device_id) return refuse(res, 400, 'bad_request')
                return ok(res, {
                    request_id: 'r1',
                    verification_uri: `${state.url}/authorize?code=ABCD`,
                    verification_code: 'ABCD-EFGH',
                    device_code: 'secret-device-code',
                    expires_in: 600,
                    interval: 1,
                })
            case '/api/v2/integration_auth/token':
                return ok(res, state.approved ? tokens() : { status: 'pending' })
            case '/api/v2/integration_auth/refresh':
                return state.refreshReason ? refuse(res, 401, state.refreshReason) : ok(res, tokens())
            case '/api/v2/integration_auth/revoke':
                return ok(res, {})
        }
        if (bearer && body.api_key) return refuse(res, 400, 'multiple_credentials')
        if (bearer && state.rejectTokenOnce) {
            state.rejectTokenOnce = false
            return refuse(res, 401, 'invalid_token')
        }
        const next = state.parseReplies.shift()
        if (next) return next.raw ? reply(res, 200, next.raw) : ok(res, next)
        ok(res, {
            task_id: 't1',
            status: 'SUCCESS',
            metadata: { page_num: 1 },
            result: { file_name: 'test.pdf', outputs: { markdown: '# Parsed' } },
        })
    })
    await new Promise((resolve) => state.server.listen(0, '127.0.0.1', resolve))
    state.url = `http://127.0.0.1:${state.server.address().port}`
    state.parses = () => state.requests.filter((request) => request.path.startsWith('/api/v1/'))
    return state
}

/** Refresh tokens the server was asked to revoke, in order. */
function revokes() {
    return backend.requests.filter((request) => request.path.endsWith('/revoke')).map((request) => request.body.refresh_token)
}

async function connect(env = {}) {
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('SOMARK_')))
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--import', PRELOAD, SERVER],
        env: {
            ...inherited,
            HOME: home,
            USERPROFILE: home,
            FAKE_KEYRING: path.join(home, 'keyring.json'),
            SOMARK_AUTH_ORIGIN: backend.url,
            SOMARK_LANG: 'en',
            ...env,
        },
        stderr: 'pipe',
    })
    const client = new Client({ name: 'test', version: '1.0.0' })
    let stderr = ''
    transport.stderr?.on('data', (chunk) => (stderr += chunk))
    await client.connect(transport)
    clients.push(client)
    const call = async (name, args = {}) => {
        const result = await client.callTool({ name, arguments: args })
        return { text: result.content[0].text, isError: Boolean(result.isError) }
    }
    return {
        client,
        call,
        stderr: () => stderr,
        parse: () => call('extract_document', { file_path: PDF, output_formats: ['markdown'] }),
        login: async () => {
            await call('login', { open_browser: false })
            return call('auth_status', { wait_seconds: 10 })
        },
    }
}

const keyring = () => JSON.parse(fs.readFileSync(path.join(home, 'keyring.json'), 'utf-8'))

test('without a credential, parsing points to the login tool', async () => {
    const { parse, call } = await connect()
    const result = await parse()
    assert.equal(result.isError, true)
    assert.match(result.text, /Not logged in to SoMark. Call the 'login' tool/)
    assert.match((await call('auth_status')).text, /^✗ Not logged in/)
    assert.deepEqual(backend.requests, [])
})

test('login returns the link at once and completes in the background', async () => {
    backend.approved = false
    const { call } = await connect()
    const started = await call('login', { open_browser: false, device_label: 'My laptop' })
    assert.ok(started.text.includes(`Link: ${backend.url}/authorize?code=ABCD`))
    assert.ok(started.text.includes('Code: ABCD-EFGH'))
    const { device_id: deviceId, ...rest } = backend.requests[0].body
    assert.deepEqual(rest, {
        client_id: 'somark-mcp',
        authorization_mode: 'project',
        device_label: 'My laptop',
    })
    assert.match(deviceId, /^[\w-]{16,64}$/)
    assert.match((await call('auth_status')).text, /waiting for the user to approve/)
    // Asking again returns the same request instead of starting another.
    await call('login', { open_browser: false })
    assert.equal(backend.requests.filter((request) => request.path.endsWith('/requests')).length, 1)

    backend.approved = true
    const status = await call('auth_status', { wait_seconds: 10 })
    assert.match(status.text, /✓ Logged in to SoMark. Account: me@test/)
    assert.match(status.text, /project Project One \(prj_1\)/)
})

test('a session is sent as Bearer only and survives a restart', async () => {
    await (await connect()).login()
    const { parse } = await connect()
    const result = await parse()
    assert.equal(result.isError, false, result.text)
    assert.match(result.text, /# Parsed/)
    const [request] = backend.parses()
    assert.equal(request.path, '/api/v1/parse/sync')
    assert.equal(request.bearer, 'access-token-1')
    assert.equal(request.body.api_key, undefined)
    assert.match(request.idempotencyKey, /^[\w-]{16,64}$/)
})

test('tokens stay in the credential store', async () => {
    const { login, parse, call, stderr } = await connect()
    const status = await login()
    const parsed = await parse()
    assert.ok(keyring()['somark-mcp/cn:somark-mcp'].includes('access-token-1'))
    const files = fs.readdirSync(path.join(home, '.somark')).map((name) => fs.readFileSync(path.join(home, '.somark', name), 'utf-8'))
    const visible = [...files, status.text, parsed.text, (await call('auth_status')).text, stderr()].join('\n')
    for (const secret of ['access-token', 'refresh-token', 'secret-device-code']) {
        assert.equal(visible.includes(secret), false, secret)
    }
})

test('a rejected token is renewed once and the same request is sent again', async () => {
    const { login, parse } = await connect()
    await login()
    backend.rejectTokenOnce = true
    const result = await parse()
    assert.equal(result.isError, false, result.text)
    const [first, second] = backend.parses()
    assert.equal(first.bearer, 'access-token-1')
    assert.equal(second.bearer, 'access-token-2')
    assert.equal(second.idempotencyKey, first.idempotencyKey)
})

test('a revoked session is removed and the user is sent back to login', async () => {
    const { login, parse, call } = await connect()
    await login()
    backend.rejectTokenOnce = true
    backend.refreshReason = 'session_revoked'
    const result = await parse()
    assert.equal(result.isError, true)
    assert.match(result.text, /was revoked/)
    assert.match((await call('auth_status')).text, /^✗ Not logged in/)
})

test('an API key is sent in the form only', async () => {
    const { parse } = await connect({ SOMARK_API_KEY: 'sk-from-env-123', SOMARK_API_BASE_URL: `${backend.url}/api/v1` })
    assert.equal((await parse()).isError, false)
    const [request] = backend.parses()
    assert.equal(request.body.api_key, 'sk-from-env-123')
    assert.equal(request.bearer, undefined)
})

test('the credential configured later is used', async () => {
    const env = { SOMARK_API_KEY: 'sk-from-env-123' }
    const { login, parse, call } = await connect(env)
    const status = await login()
    assert.match(status.text, /This command will use: application authorization/)
    assert.match(status.text, /sk-f\.\.\.-123/)
    await parse()
    assert.equal(backend.parses()[0].bearer, 'access-token-1')

    const set = await call('set_api_key', { api_key: 'sk-set-by-user' })
    assert.match(set.text, /browser login of this machine was revoked/)
    assert.deepEqual(revokes(), ['refresh-token-1'])
    const after = (await call('auth_status')).text
    assert.match(after, /API key: sk-s\.\.\.user/)
    assert.doesNotMatch(after, /application authorization/)
})

test('logging in again on this device keeps one authorization', async () => {
    const first = await connect()
    await first.login()
    const deviceId = backend.requests[0].body.device_id
    // The backend replaced the authorization in place: same session id, new tokens.
    await (await connect()).login()
    const sent = backend.requests.filter((request) => request.path.endsWith('/requests'))
    assert.equal(sent.length, 2)
    assert.equal(sent[1].body.device_id, deviceId)
    assert.deepEqual(revokes(), [])
})

test('a new session on this device revokes the one it replaces', async () => {
    await (await connect()).login()
    backend.sessionId = 8
    await (await connect()).login()
    assert.deepEqual(revokes(), ['refresh-token-1'])
})

test('a backend without device_id still lets the user log in', async () => {
    backend.rejectDeviceId = true
    const status = await (await connect()).login()
    assert.match(status.text, /✓ Logged in to SoMark/)
    const sent = backend.requests.filter((request) => request.path.endsWith('/requests')).map((request) => 'device_id' in request.body)
    assert.deepEqual(sent, [true, false])
})

test('a session is never sent to another host', async () => {
    const other = await startBackend()
    try {
        await (await connect()).login()
        // Another host is a private deployment, as in SoMark MCP 1.0. It never gets the login.
        const { parse, call } = await connect({ SOMARK_API_BASE_URL: `${other.url}/api/v1` })
        assert.match((await call('auth_status')).text, /private deployment at .* without an API key/)
        await parse()
        const [request] = other.parses()
        assert.equal(request.bearer, undefined)
        assert.equal(request.body.api_key, undefined)
    } finally {
        await new Promise((resolve) => other.server.close(resolve))
    }
})

test('login to the other site freezes SOMARK_API_BASE_URL', async () => {
    const { call } = await connect({ SOMARK_API_BASE_URL: 'https://somark.cn/api/v1' })
    const result = await call('login', { region: 'ai', open_browser: false })
    assert.equal(result.isError, false)
    assert.match(result.text, /SOMARK_API_BASE_URL/)
    assert.match(result.text, /Code: ABCD-EFGH/)
})

test('login fails before the browser when there is no credential store', async () => {
    const { call } = await connect({ FAKE_KEYRING_BROKEN: '1' })
    const result = await call('login', { open_browser: false })
    assert.equal(result.isError, true)
    assert.match(result.text, /credential store is unavailable.*SOMARK_API_KEY/)
    assert.deepEqual(backend.requests, [])
})

test('logout revokes the session and deletes it', async () => {
    const { login, call, parse } = await connect()
    await login()
    assert.match((await call('logout')).text, /✓ Logged out/)
    assert.deepEqual(backend.requests.at(-1).body, { client_id: 'somark-mcp', refresh_token: 'refresh-token-1' })
    assert.deepEqual(keyring(), {})
    assert.equal((await parse()).isError, true)
})

test('an unfinished task is followed, and an API error without data is reported', async () => {
    const { parse } = await connect({ SOMARK_API_KEY: 'sk-from-env-123', SOMARK_API_BASE_URL: `${backend.url}/api/v1` })
    backend.parseReplies.push({ task_id: 't1', status: 'PROCESSING' })
    assert.match((await parse()).text, /# Parsed/)
    assert.equal(backend.parses()[1].path, '/api/v1/parse/async_check')
    assert.equal(backend.parses()[1].body.task_id, 't1')

    backend.parseReplies.push({ raw: { code: 1107, message: 'bad key', data: null } })
    assert.match((await parse()).text, /API error \(code \d+\): bad key/)
})

test('the shared authorization code matches somark-js', { skip: !fs.existsSync(path.join(here, '../../somark-js/src/auth')) }, () => {
    const mine = path.join(here, '../src/auth')
    const theirs = path.join(here, '../../somark-js/src/auth')
    assert.deepEqual(fs.readdirSync(mine), fs.readdirSync(theirs))
    for (const name of fs.readdirSync(mine)) {
        const read = (dir) => fs.readFileSync(path.join(dir, name), 'utf-8').replaceAll('\r\n', '\n')
        assert.equal(read(mine), read(theirs), name)
    }
})

test('get_usage sends one credential with the filters, and refuses a backwards range', async () => {
    const { client } = await connect({ SOMARK_API_KEY: 'sk-usage-0123456789', SOMARK_API_BASE_URL: `${backend.url}/api/v1` })
    backend.parseReplies.push({ remaining_paid_pages: 5, usage: { total_pages: 3, projects: [] } })
    const result = await client.callTool({ name: 'get_usage', arguments: { project_id: 'prj_1', start_date: '2026-11-11' } })
    assert.match(result.content[0].text, /"remaining_paid_pages": 5/)
    const [request] = backend.parses()
    assert.equal(request.path, '/api/v1/usage')
    assert.deepEqual(request.body, { api_key: 'sk-usage-0123456789', project_id: 'prj_1', start_date: '2026-11-11' })
    const refused = await client.callTool({ name: 'get_usage', arguments: { start_date: '2026-12-10', end_date: '2026-11-11' } })
    assert.equal(refused.isError, true)
    assert.equal(backend.parses().length, 1)
})

// ---------------------------------------------------------------- tiers

const KEY = 'sk-official-0123456789'
const PRIVATE_KEY = 'pk-private-0123456789'

function plainPdf(pages) {
    const kids = Array.from({ length: pages }, (_, index) => `${3 + index} 0 R`).join(' ')
    const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages} >>\nendobj\n`,
        ...Array.from({ length: pages }, (_, index) => `${3 + index} 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n`),
    ]
    return Buffer.from(`%PDF-1.4\n${objects.join('')}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1')
}

/** The page tree inside an object stream, as most current PDF writers store it. */
function compressedPdf(pages) {
    const kids = Array.from({ length: pages }, (_, index) => `${3 + index} 0 R`).join(' ')
    const inner = [`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`, ...Array(pages).fill('<< /Type /Page /Parent 2 0 R >>')]
    const offsets = []
    let body = ''
    for (const each of inner) {
        offsets.push(body.length)
        body += `${each} `
    }
    const header = offsets.map((offset, index) => `${2 + index} ${offset}`).join(' ') + ' '
    const data = zlib.deflateSync(Buffer.from(header + body, 'latin1'))
    return Buffer.concat([
        Buffer.from(
            '%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
                `9 0 obj\n<< /Type /ObjStm /N ${inner.length} /First ${header.length} /Length ${data.length} /Filter /FlateDecode >>\nstream\n`,
            'latin1',
        ),
        data,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ])
}

const OXR = 'https://free-oxr.somark.cn/api/v1'

/** Another stand-in backend, on its own port: a private deployment, not the official API that SOMARK_AUTH_ORIGIN names. */
async function withPrivateBackends(count, body) {
    const others = await Promise.all(Array.from({ length: count }, () => startBackend()))
    try {
        await body(...others)
    } finally {
        await Promise.all(others.map((other) => new Promise((resolve) => other.server.close(resolve))))
    }
}

test('the free tier sends no credential, even with a login and a key', async () => {
    await (await connect()).login()
    const { parse, call } = await connect({ SOMARK_API_BASE_URL: OXR, SOMARK_API_KEY: KEY, FAKE_OXR: backend.url })
    assert.match((await call('auth_status')).text, /^✓ Ready: the free SoMark tier \(oxr\) at https:\/\/free-oxr\.somark\.cn\/api\/v1, set by SOMARK_API_BASE_URL/)
    const result = await parse()
    assert.equal(result.isError, false, result.text)
    const [request] = backend.parses()
    assert.equal(request.path, '/api/v1/parse/sync')
    assert.equal(request.bearer, undefined)
    assert.equal(request.body.api_key, undefined)
})

test('the free tier refuses files over its limits before uploading, and has no usage', async () => {
    const { call } = await connect({ SOMARK_API_BASE_URL: OXR, FAKE_OXR: backend.url })
    const big = path.join(home, 'big.png')
    fs.writeFileSync(big, Buffer.alloc(10 * 1024 * 1024 + 1))
    const long = path.join(home, 'long.pdf')
    fs.writeFileSync(long, compressedPdf(21))
    for (const file of [big, long]) {
        const result = await call('extract_document', { file_path: file })
        assert.equal(result.isError, true)
        assert.match(result.text, /The free tier takes .* was not uploaded/)
    }
    const usage = await call('get_usage')
    assert.equal(usage.isError, true)
    assert.match(usage.text, /no usage query/)
    assert.deepEqual(backend.requests, [])
})

test('a private deployment gets SOMARK_API_KEY, never the login', async () => {
    await withPrivateBackends(1, async (own) => {
        await (await connect()).login()
        const { parse, call } = await connect({ SOMARK_API_BASE_URL: `${own.url}/api/v1/`, SOMARK_API_KEY: PRIVATE_KEY })
        assert.match(
            (await call('auth_status')).text,
            /^✓ Ready: the private deployment at http:\/\/127\.0\.0\.1:\d+\/api\/v1, set by SOMARK_API_BASE_URL, with the API key pk-p\.\.\.6789\.$/,
        )
        const result = await parse()
        assert.equal(result.isError, false, result.text)
        const [request] = own.parses()
        assert.equal(request.bearer, undefined)
        assert.equal(request.body.api_key, PRIVATE_KEY)
    })
})

test('use_mode to another address does not carry SOMARK_API_KEY', async () => {
    await withPrivateBackends(2, async (own, elsewhere) => {
        const { call, parse } = await connect({ SOMARK_API_BASE_URL: `${own.url}/api/v1`, SOMARK_API_KEY: PRIVATE_KEY })
        const switched = await call('use_mode', { mode: 'private', base_url: `${elsewhere.url}/api/v1` })
        assert.match(switched.text, /without an API key\.\nSOMARK_API_KEY belongs to SOMARK_API_BASE_URL and is not sent to this address/)
        assert.equal((await parse()).isError, false)
        assert.equal(elsewhere.parses()[0].body.api_key, undefined)

        // Choosing the original address again does not bring the frozen key back.
        assert.match((await call('use_mode', { mode: 'private', base_url: `${own.url}/api/v1/` })).text, /without an API key/)
        await parse()
        assert.equal(own.parses()[0].body.api_key, undefined)
    })
})

test('the private tier needs an address', async () => {
    const { call } = await connect({ SOMARK_API_KEY: KEY })
    const refused = await call('use_mode', { mode: 'private' })
    assert.equal(refused.isError, true)
    assert.match(refused.text, /needs an address/)
    assert.deepEqual(backend.requests, [])
})

test('use_mode switches until a restart, and logging in switches back', async () => {
    await withPrivateBackends(1, async (own) => {
        const { call, parse } = await connect({ SOMARK_API_KEY: KEY, FAKE_OXR: backend.url })
        // The free tier of the site the user is on: SOMARK_LANG=en here, so somark.ai.
        assert.match((await call('use_mode', { mode: 'oxr' })).text, /^Switched to oxr[\s\S]*at https:\/\/free-oxr\.somark\.ai\/api\/v1, chosen with use_mode/)
        await parse()
        assert.equal(backend.parses()[0].body.api_key, undefined)

        for (const args of [
            { mode: 'private' },
            { mode: 'private', base_url: 'https://somark.cn/api/v1' },
            // The address the login is for (SOMARK_AUTH_ORIGIN here) is the official API, not a private deployment.
            { mode: 'private', base_url: `${backend.url}/api/v1` },
            { mode: 'oxr', base_url: `${own.url}/api/v1` },
        ]) {
            assert.equal((await call('use_mode', args)).isError, true, JSON.stringify(args))
        }
        // SOMARK_API_KEY belongs to the official API here: an address chosen in the chat does not get it.
        assert.match((await call('use_mode', { mode: 'private', base_url: `${own.url}/api/v1` })).text, /private deployment at .* without an API key/)
        await parse()
        assert.equal(own.parses()[0].body.api_key, undefined)

        await call('login', { open_browser: false })
        await call('auth_status', { wait_seconds: 10 })
        assert.equal((await parse()).isError, false)
        assert.equal(backend.parses()[1].bearer, 'access-token-1')

        const restarted = await connect({ SOMARK_API_KEY: KEY })
        assert.match((await restarted.call('auth_status')).text, /^✓ Logged in to SoMark/)
    })
})

test('use_mode auto leaves the free tier and drops a key that was already set', async () => {
    const { call } = await connect({ SOMARK_API_BASE_URL: OXR, SOMARK_API_KEY: KEY })
    const switched = await call('use_mode', { mode: 'api' })
    assert.equal(switched.isError, false)
    assert.match(switched.text, /previous login was cleared/)
    assert.match((await call('auth_status')).text, /Not logged in/)
    assert.doesNotMatch((await call('auth_status')).text, /sk-o/)
})

test('SOMARK_API_KEY stays with SOMARK_API_BASE_URL, as in SoMark MCP 1.0', async () => {
    const outside = { SOMARK_AUTH_ORIGIN: 'https://auth.invalid', SOMARK_API_BASE_URL: `${backend.url}/api/v1`, SOMARK_API_KEY: KEY }
    const { call, parse } = await connect(outside)
    assert.match((await call('auth_status')).text, /^✓ Ready: the private deployment at .*, set by SOMARK_API_BASE_URL, with the API key sk-o\.\.\.6789/)
    await parse()
    assert.equal(backend.parses()[0].body.api_key, KEY)

    // Switching to the official API freezes that key. It is not sent again.
    const switched = await call('use_mode', { mode: 'api' })
    assert.equal(switched.isError, false)
    assert.match(switched.text, /previous login was cleared/)
    assert.equal(backend.parses().length, 1)
    assert.match((await call('auth_status')).text, /Not logged in/)
})

test('the free tier of somark.ai is the free tier too', async () => {
    const { call, parse } = await connect({ SOMARK_API_BASE_URL: 'https://free-oxr.somark.ai/api/v1', SOMARK_API_KEY: KEY, FAKE_OXR: backend.url })
    assert.match((await call('auth_status')).text, /^✓ Ready: the free SoMark tier \(oxr\) at https:\/\/free-oxr\.somark\.ai\/api\/v1, set by SOMARK_API_BASE_URL/)
    assert.equal((await parse()).isError, false)
    assert.equal(backend.parses()[0].body.api_key, undefined)
})

test('a switch drops the address and the key in effect together', async () => {
    const { call } = await connect({ FAKE_OXR: backend.url })
    await call('set_api_key', { api_key: 'sk-set-by-user' })
    assert.match((await call('auth_status')).text, /API key: sk-s\.\.\.user/)
    await call('use_mode', { mode: 'oxr' })
    // Back at the official API, the key set before the switch is gone with it.
    const switched = await call('use_mode', { mode: 'api' })
    assert.equal(switched.isError, false)
    assert.match(switched.text, /previous login was cleared/)
    assert.match((await call('auth_status')).text, /Not logged in/)
    assert.doesNotMatch((await call('auth_status')).text, /sk-s/)
})

test('logout goes back to the MCP client configuration', async () => {
    await withPrivateBackends(1, async (own) => {
        const { call } = await connect({ SOMARK_API_BASE_URL: `${own.url}/api/v1`, SOMARK_API_KEY: PRIVATE_KEY, FAKE_OXR: backend.url })
        await call('use_mode', { mode: 'oxr' })
        const out = (await call('logout')).text
        assert.match(out, /chosen while this server runs were dropped/)
        assert.match(out, /SOMARK_API_KEY, SOMARK_API_BASE_URL stay ignored/)
        assert.doesNotMatch(out, /will be used by later requests/)
        assert.match((await call('auth_status')).text, /Not logged in/)
        assert.doesNotMatch((await call('auth_status')).text, /pk-p/)
    })
})

test('set_api_key next to a private deployment sends the key there, as in SoMark MCP 1.0', async () => {
    await withPrivateBackends(1, async (own) => {
        await (await connect()).login()
        const { call, parse } = await connect({ SOMARK_API_BASE_URL: `${own.url}/api/v1` })
        const set = await call('set_api_key', { api_key: PRIVATE_KEY })
        assert.match(set.text, /for the private deployment at/)
        assert.doesNotMatch(set.text, /revoked/)
        assert.match((await call('auth_status')).text, /private deployment at .* with the API key pk-p\.\.\.6789/)
        assert.equal((await parse()).isError, false)
        assert.equal(own.parses()[0].body.api_key, PRIVATE_KEY)
        // The official login is left alone.
        assert.deepEqual(revokes(), [])
    })
})

test('an invalid SOMARK_API_BASE_URL stops the server at start', async () => {
    await assert.rejects(connect({ SOMARK_API_BASE_URL: 'ftp://somark.invalid/api/v1' }))
})

test('PDF pages are counted in plain and compressed page trees', async () => {
    const { pdfPageCount } = await import(pathToFileURL(path.join(here, '..', 'build', 'tiers.js')).href)
    for (const pages of [1, 20, 21, 300]) {
        assert.equal(pdfPageCount(plainPdf(pages)), pages)
        assert.equal(pdfPageCount(compressedPdf(pages)), pages)
    }
    assert.equal(pdfPageCount(fs.readFileSync(PDF)), 1)
    assert.equal(pdfPageCount(Buffer.from('%PDF-1.7\n')), undefined)
})
