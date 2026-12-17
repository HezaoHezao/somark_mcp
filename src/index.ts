#!/usr/bin/env node
/**
 * SoMark MCP Server
 *
 * This MCP server provides document parsing tools using SoMark API.
 * It supports PDF and image files, converting them to markdown or JSON format.
 * The user logs in through the browser (tool: login). An API key in SOMARK_API_KEY works too.
 * Set SOMARK_API_BASE_URL to pin the region (https://somark.cn/api/v1 or https://somark.ai/api/v1).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import * as fs from 'fs'
import * as path from 'path'
import { fetchUsage, parseDocument } from './api.js'
import type { PendingAuthorization } from './auth/browser-auth.js'
import { maskKey, sessionBlockedNotice, statusLines } from './auth/credential-choice.js'
import { siteForUrl, defaultSite, isOfficialApiUrl } from './auth/sites.js'
import {
    configuredBaseUrl,
    configuredPair,
    currentPair,
    currentRoute,
    gatherCredentials,
    heldEnvNames,
    holdEnv,
    officialApiKey,
    pairSource,
    sessions,
    switchToOfficial,
    useConfiguredPair,
    writePair,
} from './credentials.js'
import { beginLogin, cancelLogin, loginOutcome, runningLogin, waitForLogin } from './login.js'
import { OXR_BASE_URLS, OXR_LIMITS, oxrRefusal, privateUrlProblem, stripSlashes, tierOf } from './tiers.js'

// Server configuration
const SERVER_NAME = 'somark_mcp'
const SERVER_VERSION = '1.1.0'

// SoMark API configuration
const MAX_SYNC_FILE_SIZE_BYTES = 200 * 1024 * 1024

/**
 * Collect image URLs from legacy result.imgs and current outputs.json blocks.
 * The current API response may omit result.imgs entirely.
 */
function collectImageUrls(legacyImages: unknown, jsonOutput: unknown): string[] {
    const imageUrls = new Set<string>()

    const addUrl = (value: unknown) => {
        if (typeof value === 'string' && value.trim()) {
            imageUrls.add(value.trim())
        }
    }

    if (Array.isArray(legacyImages)) {
        legacyImages.forEach(addUrl)
    }

    const visit = (value: unknown) => {
        if (Array.isArray(value)) {
            value.forEach(visit)
            return
        }
        if (!value || typeof value !== 'object') {
            return
        }

        const record = value as Record<string, unknown>
        addUrl(record.img_url)
        Object.values(record).forEach(visit)
    }

    visit(jsonOutput)
    return [...imageUrls]
}

// Create MCP server instance
const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
        instructions:
            'SoMark MCP Server - Provides document parsing tools for converting PDF and images to markdown or JSON. ' +
            'Each parse consumes the user\'s API quota. Before calling extract_document: if the user has not explicitly specified an output target ' +
            '(file path for saving), ask them where to save the result and in what format (markdown/json), then save it after receiving the result. ' +
            'If the user explicitly asks you to summarize, answer questions, or process content without saving, proceed directly but remind them that quota will be consumed.\n\n' +
            "IMPORTANT: Before using extract_document, call auth_status. If it reports that the user is not logged in, call 'login': it opens the user's browser " +
            'and returns a link and a code. Show both to the user, ask them to check that the page shows the same code and to approve, then call auth_status with ' +
            'wait_seconds. NEVER ask the user to paste an API key or any other credential into the chat.\n\n' +
            'Requests go to one tier: the official API (auto, the default), the free tier (oxr: no login, small files) or a private deployment. ' +
            'auth_status shows which one. Call use_mode only when the user explicitly asks to switch: the tier decides where their files are uploaded.',
    },
)

// ============================================
// Tool Definitions
// ============================================

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }

function textResult(text: string): ToolResult {
    return { content: [{ type: 'text', text }] }
}

function errorResult(text: string): ToolResult {
    return { ...textResult(text), isError: true }
}

function messageOfError(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function loginSteps(pending: PendingAuthorization): string {
    const minutes = Math.max(1, Math.round((pending.expiresAt - Date.now()) / 60_000))
    return (
        `Link: ${pending.verificationUri}\n` +
        `Code: ${pending.verificationCode}\n` +
        `Expires in about ${minutes} min.\n\n` +
        'Show the link and the code to the user. They open the link, check that the page shows the same code, choose a project and approve. ' +
        'Then call auth_status with wait_seconds=30.'
    )
}

const TIER_SOURCES = {
    use_mode: 'chosen with use_mode until this server restarts',
    SOMARK_API_BASE_URL: 'set by SOMARK_API_BASE_URL',
}

/** SOMARK_API_KEY is set, but it belongs to SOMARK_API_BASE_URL and that is not where this request goes. */
const KEY_HELD_BACK =
    'SOMARK_API_KEY belongs to SOMARK_API_BASE_URL and is not sent to this address. ' +
    'To use a key here, the user sets this address and its key as SOMARK_API_BASE_URL and SOMARK_API_KEY in the MCP client configuration.'

function envKeySet(): boolean {
    return Boolean(process.env.SOMARK_API_KEY?.trim())
}

/** What the server would use for the next request, and what to do when that is nothing. */
async function describeStatus(): Promise<string> {
    const way = await currentRoute()
    if (way.tier !== 'auto') {
        const source = TIER_SOURCES[pairSource()]
        if ('problem' in way) {
            return `✗ Not ready. ${way.problem}`
        }
        if (way.tier === 'oxr') {
            return `✓ Ready: the free SoMark tier (oxr) at ${way.baseUrl}, ${source}. No login needed.\nLimits: ${OXR_LIMITS}.`
        }
        const key = way.key ? `with the API key ${maskKey(way.key)}` : 'without an API key'
        const heldBack = !way.key && envKeySet() ? `\n${KEY_HELD_BACK}` : ''
        return `✓ Ready: the private deployment at ${way.baseUrl}, ${source}, ${key}.${heldBack}`
    }
    const credentials = await gatherCredentials()
    const { use, session, blockedBy } = credentials
    const lines: string[] = []
    if (use === 'session' && session) {
        lines.push(`✓ Logged in to SoMark. Account: ${session.accountLabel}`)
    } else if (use === 'api_key') {
        lines.push('✓ An API key is configured and ready to use.')
    } else {
        lines.push("✗ Not logged in. Call the 'login' tool to let the user authorize in the browser.")
    }
    if (blockedBy && session) {
        lines.push(sessionBlockedNotice(session, blockedBy))
    }
    if (envKeySet() && !officialApiKey(session)) {
        lines.push(KEY_HELD_BACK)
    }
    lines.push(...statusLines(credentials))
    const pending = runningLogin()
    if (pending) {
        lines.push('', 'A login is waiting for the user to approve it in the browser.', loginSteps(pending))
    } else if (loginOutcome()) {
        lines.push('', `Latest login: ${loginOutcome()}`)
    }
    return lines.join('\n')
}

/**
 * Tool: login
 * Start a browser login
 */
server.registerTool(
    'login',
    {
        title: 'Log In to SoMark',
        description:
            'Log the user in to SoMark through their browser. Opens the authorization page and returns its link and a verification code right away; ' +
            'the login completes in the background once the user approves. Show both to the user, then call auth_status with wait_seconds. ' +
            'The session is kept in the system credential store, so one login lasts up to 30 days.',
        inputSchema: z.object({
            region: z
                .enum(['cn', 'ai'])
                .optional()
                .describe("SoMark site: cn (somark.cn, mainland China) or ai (somark.ai, elsewhere). Omit unless the user asks for one; the default follows SOMARK_API_BASE_URL, then the machine's language"),
            open_browser: z.boolean().optional().describe('Open the page in the default browser of the machine this server runs on. Default true'),
            device_label: z.string().optional().describe("Name for this device in the user's authorization list. Defaults to the machine's name"),
        }),
    },
    async ({ region, open_browser, device_label }) => {
        try {
            const { pending, isNew } = await beginLogin(region, device_label)
            // A login is for the official API. Like `somark login`, it switches back to it and drops any other address and key.
            switchToOfficial(await sessions.load())
            let opened = false
            if (isNew && open_browser !== false) {
                opened = await openInBrowser(pending.verificationUri)
            }
            const head = opened ? 'The authorization page was opened in the browser.' : 'Waiting for the user to open the authorization page.'
            const frozen = heldEnvNames()
            const note = frozen.length ? `\nThe previous values of ${frozen.join(', ')} are now ignored. Change or unset them to use them again.` : ''
            return textResult(`${head}\n\n${loginSteps(pending)}${note}`)
        } catch (error) {
            return errorResult(`Login failed: ${messageOfError(error)}`)
        }
    },
)

async function openInBrowser(url: string): Promise<boolean> {
    try {
        const { default: open } = await import('open')
        await open(url)
        return true
    } catch {
        return false
    }
}

/**
 * Tool: auth_status
 * Report the login state, optionally waiting for a login in progress
 */
server.registerTool(
    'auth_status',
    {
        title: 'SoMark Login Status',
        description:
            'Report whether SoMark is ready to parse documents: logged in, using an API key, or neither. Call this before extract_document. ' +
            'After login, pass wait_seconds to wait for the user to approve; call again while the login is still pending.',
        inputSchema: z.object({
            wait_seconds: z.number().min(0).max(45).optional().describe('How long to wait for a pending login to complete. Default 0'),
        }),
    },
    async ({ wait_seconds }) => {
        await waitForLogin(wait_seconds ?? 0)
        return textResult(await describeStatus())
    },
)

/**
 * Tool: logout
 * Revoke the session
 */
server.registerTool(
    'logout',
    {
        title: 'Log Out of SoMark',
        description: 'Revoke the SoMark login of this machine and delete it from the system credential store. Only when the user asks to log out.',
        inputSchema: z.object({}),
    },
    async () => {
        await cancelLogin()
        const { hadSession, revoked, removed } = await sessions.logout()
        const lines = [hadSession ? '✓ Logged out.' : 'There was no login to remove.']
        if (hadSession && !revoked) {
            lines.push('The server did not confirm the revocation. The user can revoke it in the SoMark workbench.')
        }
        if (!removed) {
            lines.push('The session could not be removed from the system credential store. This server will not use it again.')
        }
        // Logging out drops the address and key written in this conversation. A switch's freeze stays, so the old environment values do not return.
        if (pairSource() === 'use_mode') {
            useConfiguredPair()
            lines.push('The address and key chosen while this server runs were dropped.')
        }
        const frozen = heldEnvNames()
        const key = configuredPair().key
        if (key) {
            lines.push(`SOMARK_API_KEY (${maskKey(key.value)}) is set in the MCP client configuration and will be used by later requests.`)
        } else if (frozen.length) {
            lines.push(`The previous values of ${frozen.join(', ')} stay ignored. Change or unset them to use them again.`)
        }
        return textResult(lines.join('\n'))
    },
)

/**
 * Tool: check_api_key
 * Earlier name of auth_status, kept for existing prompts
 */
server.registerTool(
    'check_api_key',
    {
        title: 'Check Credentials',
        description: 'Same as auth_status without waiting. Prefer auth_status.',
        inputSchema: z.object({}),
    },
    async () => textResult(await describeStatus()),
)

/**
 * Tool: set_api_key
 * Use an API key instead of the browser login, for as long as this server runs
 */
server.registerTool(
    'set_api_key',
    {
        title: 'Set SoMark API Key',
        description:
            'Use a SoMark API key until this server restarts, in place of the key in effect. Only when the user, unprompted, provides a key and asks to use it. ' +
            'With a private deployment in effect, the key goes to that deployment. Otherwise it is for the official API and replaces the browser login, ' +
            'which it revokes first, so after a restart the user logs in again or sets SOMARK_API_KEY. ' +
            "Never ask for a key: use 'login'. For permanent use the user sets SOMARK_API_KEY in the MCP client configuration.",
        inputSchema: z.object({
            api_key: z.string().describe('The SoMark API key the user provided'),
        }),
    },
    async ({ api_key }) => {
        const key = api_key.trim()
        if (!key) {
            return errorResult('Error setting API key: API key cannot be empty')
        }
        // The key replaces the key in effect and keeps the address, as in SoMark MCP 1.0: next to a private
        // deployment it goes there. Next to the free tier, which takes no key, it is for the official API.
        const { baseUrl } = currentPair()
        const session = await sessions.load()
        const tier = tierOf(baseUrl, session)
        if (tier === 'private') {
            writePair(baseUrl, key)
            return textResult(`✓ API key set for the private deployment at ${baseUrl} until this server restarts. extract_document will use it.`)
        }
        // Switching to an API key ends the browser login first, so the workbench does not list an unused authorization.
        await cancelLogin()
        const { hadSession, revoked } = await sessions.logout()
        writePair(tier === 'auto' ? baseUrl : undefined, key)
        const lines = ['✓ API key set until this server restarts. extract_document will use it.']
        if (hadSession) {
            lines.push(
                revoked
                    ? 'The browser login of this machine was revoked.'
                    : 'The browser login was removed from this machine, but the server did not confirm the revocation. The user can revoke it in the SoMark workbench.',
            )
        }
        return textResult(lines.join('\n'))
    },
)

/**
 * Tool: use_mode
 * Choose the tier for as long as this server runs
 */
server.registerTool(
    'use_mode',
    {
        title: 'Choose the SoMark API',
        description:
            "Choose where documents are sent, until this server restarts. 'api': the official SoMark API with the login or an API key (the default). " +
            `'oxr': the free tier, no login, ${OXR_LIMITS}. 'private': the user's private deployment. ` +
            'Only when the user explicitly asks to switch: the tier decides where their files are uploaded. ' +
            'For a lasting choice the user sets SOMARK_API_BASE_URL (and SOMARK_API_KEY, if the address needs one) in the MCP client configuration. ' +
            'A switch drops the login and the key. Values already in SOMARK_API_BASE_URL and SOMARK_API_KEY are ignored until the user changes them.',
        inputSchema: z.object({
            mode: z.enum(['api', 'oxr', 'private']).describe('The tier. api is the official SoMark API'),
            base_url: z
                .string()
                .optional()
                .describe('Only for private: the API address the user gives, such as https://their-host/api/v1. Required. A previous address is not reused'),
        }),
    },
    async ({ mode, base_url }) => {
        const internal = mode === 'api' ? 'auto' : mode
        const address = base_url?.trim()
        if (address && mode !== 'private') {
            return errorResult('base_url is only for the private tier.')
        }
        const session = await sessions.load()
        const configured = configuredBaseUrl()
        const current = await currentRoute()
        if (internal === current.tier && !(mode === 'private' && address && stripSlashes(address) !== ('baseUrl' in current ? current.baseUrl : undefined))) {
            if (mode === 'api' && !session && !configuredPair().key) {
                return errorResult("Not logged in to SoMark and no API key. Call the 'login' tool.")
            }
            return textResult(`Already using ${mode}.\n\n${await describeStatus()}`)
        }
        // Switching tier or private address drops the login and the key. The old environment values stay frozen.
        if (mode === 'private') {
            const target = address ? stripSlashes(address) : undefined
            if (!target) {
                return errorResult(
                    'The private tier needs an address. Ask the user for it and pass it as base_url. The previous address and key are not reused.',
                )
            }
            const problem =
                privateUrlProblem(target) ??
                (tierOf(target, session) === 'private' ? undefined : `${target} is the address of the official API, not a private deployment. Use api.`)
            if (problem) {
                return errorResult(problem)
            }
            await cancelLogin()
            holdEnv()
            await sessions.logout()
            writePair(target)
        } else if (mode === 'oxr') {
            const official = configured && isOfficialApiUrl(configured) ? configured : undefined
            const site = official || session ? siteForUrl(official ?? session?.baseUrl) : defaultSite()
            await cancelLogin()
            holdEnv()
            await sessions.logout()
            writePair(OXR_BASE_URLS[site])
        } else {
            await cancelLogin()
            holdEnv()
            await sessions.logout()
            writePair()
        }
        const frozen = heldEnvNames()
        const note = frozen.length
            ? `\nThe previous values of ${frozen.join(', ')} are now ignored. Change or unset them to use them again.`
            : ''
        const follow = mode === 'api' ? "\nThe previous login was cleared. Call the 'login' tool." : mode === 'private' ? '\nNo API key was carried to this address. Call set_api_key if this deployment needs one.' : ''
        return textResult(`Switched to ${mode} until this server restarts.${follow}${note}\n\n${await describeStatus()}`)
    },
)

function isDate(value: string): boolean {
    const date = new Date(`${value}T00:00:00Z`)
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

/**
 * Tool: get_usage
 * Remaining pages and pages used per project
 */
server.registerTool(
    'get_usage',
    {
        title: 'SoMark Usage',
        description:
            'Remaining pages of the whole SoMark account, and the pages each project used (successful parses, by submission date). ' +
            'The result names every project of the account, so call it only when the user asks about balance or usage. ' +
            'Consumes no quota. project_id and the dates filter the used pages only.',
        inputSchema: z.object({
            project_id: z.string().optional().describe('Limit the used pages to this project'),
            start_date: z.string().optional().describe('YYYY-MM-DD. Omit to count all history'),
            end_date: z.string().optional().describe('YYYY-MM-DD. Omit to count through today'),
        }),
    },
    async ({ project_id, start_date, end_date }) => {
        const filters = { project_id: project_id?.trim(), start_date: start_date?.trim(), end_date: end_date?.trim() }
        for (const date of [filters.start_date, filters.end_date]) {
            if (date && !isDate(date)) {
                return errorResult(`Dates must be real YYYY-MM-DD dates: ${date}`)
            }
        }
        if (filters.start_date && filters.end_date && filters.start_date > filters.end_date) {
            return errorResult('The start date cannot be after the end date.')
        }
        try {
            const fields = Object.entries(filters).filter((entry): entry is [string, string] => !!entry[1])
            const data = await fetchUsage(fields)
            return textResult(
                'Remaining pages are for the whole account. Used pages count successful parses.\n\n' + JSON.stringify(data, null, 2),
            )
        } catch (error) {
            return errorResult(`Usage query failed: ${messageOfError(error)}`)
        }
    },
)

/**
 * Tool: extract_document
 * Parse PDF or image files to markdown or JSON format
 */
server.registerTool(
    'extract_document',
    {
        title: 'Extract Document',
        description:
            "Use SoMark's document parsing API to parse PDF or image files (PNG, JPG, JPEG, BMP, TIFF, JP2, DIB, PPM, PGM, PBM, GIF, HEIC, HEIF, WebP, XPM, TGA, DDS, XBM) into Markdown, JSON. " +
            'Parameters: file_path (required), output_formats (optional: json/markdown), element_formats (optional: image/formula/table/cs rendering), feature_config (optional: cross_page/title/header_footer options). ' +
            'REMINDER: Each call consumes API quota. If the user has not specified an output file, ask where to save the result before parsing.',
        inputSchema: z.object({
            file_path: z.string().describe('Absolute path to the PDF or image file to parse'),
            output_formats: z
                .array(z.enum(['json', 'markdown']))
                .refine((values) => new Set(values).size === values.length, 'duplicate values')
                .optional()
                .describe('Output formats. Allowed values: json, markdown'),
            element_formats: z
                .object({
                    image: z.enum(['url', 'base64', 'none']).optional(),
                    formula: z.enum(['latex', 'mathml', 'ascii']).optional(),
                    table: z.enum(['html', 'markdown', 'image']).optional(),
                    cs: z.literal('image').optional(),
                })
                .optional()
                .describe('Element rendering formats. Defaults: image=url, formula=latex, table=html, cs=image'),
            feature_config: z
                .object({
                    enable_text_cross_page: z.boolean().optional(),
                    enable_table_cross_page: z.boolean().optional(),
                    enable_title_level_recognition: z.boolean().optional(),
                    enable_inline_image: z.boolean().optional(),
                    enable_table_image: z.boolean().optional(),
                    enable_image_understanding: z.boolean().optional(),
                    keep_header_footer: z.boolean().optional(),
                })
                .optional()
                .describe('Extraction options'),
        }),
    },
    async ({ file_path, output_formats, element_formats, feature_config }) => {
        try {
            // Check if file exists
            if (!fs.existsSync(file_path)) {
                throw new Error(`File not found: ${file_path}`)
            }

            // Check file extension
            const ext = path.extname(file_path).toLowerCase()
            const allowedExtensions = [
                '.pdf',
                '.png',
                '.jpg',
                '.jpeg',
                '.bmp',
                '.tiff',
                '.tif',
                '.jp2',
                '.dib',
                '.ppm',
                '.pgm',
                '.pbm',
                '.gif',
                '.heic',
                '.heif',
                '.webp',
                '.xpm',
                '.tga',
                '.dds',
                '.xbm',
            ]

            if (!allowedExtensions.includes(ext)) {
                throw new Error(
                    `Unsupported file format: ${ext}. Supported formats: PDF, PNG, JPG, JPEG, BMP, TIFF, JP2, DIB, PPM, PGM, PBM, GIF, HEIC, HEIF, WebP, XPM, TGA, DDS, XBM`,
                )
            }

            const normalizedOutputFormats = output_formats && output_formats.length > 0 ? output_formats : ['json', 'markdown']

            const normalizedElementFormats = {
                image: element_formats?.image ?? 'url',
                formula: element_formats?.formula ?? 'latex',
                table: element_formats?.table ?? 'html',
                cs: element_formats?.cs ?? 'image',
            }

            const normalizedFeatureConfig = {
                enable_text_cross_page: feature_config?.enable_text_cross_page ?? false,
                enable_table_cross_page: feature_config?.enable_table_cross_page ?? false,
                enable_title_level_recognition: feature_config?.enable_title_level_recognition ?? false,
                enable_inline_image: feature_config?.enable_inline_image ?? true,
                enable_table_image: feature_config?.enable_table_image ?? true,
                enable_image_understanding: feature_config?.enable_image_understanding ?? true,
                keep_header_footer: feature_config?.keep_header_footer ?? false,
            }

            if ((await currentRoute()).tier === 'oxr') {
                const refusal = oxrRefusal(file_path)
                if (refusal) {
                    throw new Error(refusal)
                }
            }

            const fileName = path.basename(file_path)
            const fileSize = fs.statSync(file_path).size

            if (fileSize > MAX_SYNC_FILE_SIZE_BYTES) {
                throw new Error(
                    `File too large: ${fileName} is ${(fileSize / 1024 / 1024).toFixed(2)} MB. ` +
                        `The current synchronous uploader supports files up to ${(MAX_SYNC_FILE_SIZE_BYTES / 1024 / 1024).toFixed(0)} MB.`,
                )
            }

            // Read file as buffer
            const fileBuffer = fs.readFileSync(file_path)

            console.error(`Processing file: ${fileName} (${(fileSize / 1024).toFixed(2)} KB)`)

            // Determine MIME type based on extension
            const mimeTypes: Record<string, string> = {
                '.pdf': 'application/pdf',
                '.png': 'image/png',
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.bmp': 'image/bmp',
                '.tiff': 'image/tiff',
                '.tif': 'image/tiff',
                '.jp2': 'image/jp2',
                '.dib': 'image/bmp',
                '.ppm': 'image/x-portable-pixmap',
                '.pgm': 'image/x-portable-graymap',
                '.pbm': 'image/x-portable-bitmap',
                '.gif': 'image/gif',
                '.heic': 'image/heic',
                '.heif': 'image/heif',
                '.webp': 'image/webp',
                '.xpm': 'image/x-xpixmap',
                '.tga': 'image/x-tga',
                '.dds': 'image/vnd.ms-dds',
                '.xbm': 'image/x-xbitmap',
            }
            const mimeType = mimeTypes[ext] || 'application/octet-stream'

            const file = new File([fileBuffer], fileName, { type: mimeType })
            const fields: Array<[string, string]> = normalizedOutputFormats.map((format) => ['output_formats', format])
            fields.push(['element_formats', JSON.stringify(normalizedElementFormats)])
            fields.push(['feature_config', JSON.stringify(normalizedFeatureConfig)])

            console.error(`Sending request to SoMark API...`)

            const data = await parseDocument(file, fields)
            const { result } = data
            const outputs = result.outputs ?? {} // 获取解析结果

            const jsonContent = outputs.json
            const markdownContent = typeof outputs.markdown === 'string' && outputs.markdown.trim() ? outputs.markdown : ''
            const hasJsonContent =
                jsonContent !== undefined &&
                jsonContent !== null &&
                (Array.isArray(jsonContent) ? jsonContent.length > 0 : typeof jsonContent !== 'object' || Object.keys(jsonContent).length > 0)
            const imageUrls = normalizedElementFormats.image === 'url' ? collectImageUrls(result.imgs, jsonContent) : []

            const extractedOutputs: Record<string, unknown> = {}
            if (hasJsonContent) {
                extractedOutputs.json = jsonContent
            }
            if (markdownContent) {
                extractedOutputs.markdown = markdownContent
            }

            // Format response based on output format
            let responseText = `Document parsed successfully!\n\n`
            responseText += `- Task ID: ${data.task_id}\n`
            responseText += `- File: ${result.file_name || fileName}\n`

            if (data.metadata?.page_num) {
                responseText += `- Pages: ${data.metadata.page_num}\n`
            }
            if (imageUrls.length > 0) {
                responseText += `- Images: ${imageUrls.length}\n`
            }
            if (imageUrls.length > 0) {
                responseText += `- Image URLs:\n${imageUrls.map((u) => `  - ${u}`).join('\n')}\n`
            }

            if (Object.keys(extractedOutputs).length > 0) {
                responseText += `- Outputs: ${Object.keys(extractedOutputs).join(', ')}\n`
            }

            if (markdownContent) {
                responseText += `\n--- Markdown ---\n\n${markdownContent}`
            }

            if (hasJsonContent) {
                responseText += `\n\n--- JSON ---\n\n\`\`\`json\n${JSON.stringify(jsonContent, null, 2)}\n\`\`\``
            }

            return {
                content: [
                    {
                        type: 'text',
                        text: responseText,
                    },
                ],
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            console.error(`Error parsing document: ${message}`)

            // Provide more helpful error messages
            let helpfulMessage = `Error parsing document: ${message}`

            if (message.includes('fetch failed')) {
                helpfulMessage += '\n\nPossible causes:'
                helpfulMessage += '\n- Network connection issue'
                helpfulMessage += '\n- SoMark API server is unreachable'
                helpfulMessage += '\n- Firewall blocking the request'
                helpfulMessage += '\n\nPlease check:'
                helpfulMessage += '\n1. Your internet connection'
                helpfulMessage += '\n2. SOMARK_API_BASE_URL, if it is set in the MCP client configuration'
            }

            return {
                content: [
                    {
                        type: 'text',
                        text: helpfulMessage,
                    },
                ],
                isError: true,
            }
        }
    },
)

// ============================================
// Main Entry Point
// ============================================

async function main() {
    // Validate SOMARK_API_BASE_URL on startup (fail early if invalid)
    try {
        configuredBaseUrl()
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        console.error('❌ ' + message)
        process.exit(1)
    }

    // Connect using stdio transport
    const transport = new StdioServerTransport()
    await server.connect(transport)

    console.error(`SoMark MCP Server v${SERVER_VERSION} started.`)
    console.error(`Available tools:`)
    console.error(`  - login / auth_status / logout: Log in through the browser`)
    console.error(`  - set_api_key: Use an API key instead`)
    console.error(`  - extract_document: Parse PDF/images to markdown/JSON`)
    console.error(`  - get_usage: Remaining pages and usage per project`)
}

main().catch((error) => {
    console.error('Failed to start server:', error)
    process.exit(1)
})
