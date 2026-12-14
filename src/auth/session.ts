/** A project session. Its tokens live only in the system credential store. */
import type { AuthApp } from './app.js'
import type { SessionDraft } from './browser-auth.js'
import { SessionStoreError } from './errors.js'
import { tr } from './locale.js'
import { asRecord } from './request.js'

export interface Session {
  site: string
  clientId: string
  sessionId: number
  accountLabel: string
  projectId: string
  projectName: string
  baseUrl: string
  accessToken: string
  refreshToken: string
  /** All times are epoch seconds. */
  accessExpiresAt: number
  sessionExpiresAt: number
  configuredAt: number
}

const SESSION_LIFETIME_SECONDS = 30 * 24 * 3600

export function nowSeconds(): number {
  return Date.now() / 1000
}

/** The backend sends UTC without a zone suffix. An unreadable value falls back to the 30-day limit. */
export function sessionExpiry(value: string, now = nowSeconds()): number {
  const raw = value.trim()
  if (raw) {
    const hasZone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(raw)
    const parsed = Date.parse(hasZone ? raw : `${raw}Z`)
    if (Number.isFinite(parsed)) return parsed / 1000
  }
  return now + SESSION_LIFETIME_SECONDS
}

export function sessionFromDraft(draft: SessionDraft, site: string, clientId: string): Session {
  const now = nowSeconds()
  return {
    site,
    clientId,
    sessionId: draft.sessionId,
    accountLabel: draft.accountLabel,
    projectId: draft.projectId,
    projectName: draft.projectName,
    baseUrl: draft.baseUrl,
    accessToken: draft.accessToken,
    refreshToken: draft.refreshToken,
    accessExpiresAt: now + draft.expiresIn,
    sessionExpiresAt: sessionExpiry(draft.sessionExpiresAt, now),
    configuredAt: now,
  }
}

// Compact, and without escaping non-ASCII text: Windows limits one credential to about 1280 characters.
export function dumpSession(session: Session): string {
  return JSON.stringify({
    site: session.site,
    client_id: session.clientId,
    session_id: session.sessionId,
    account_label: session.accountLabel,
    project_id: session.projectId,
    project_name: session.projectName,
    base_url: session.baseUrl,
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    access_expires_at: session.accessExpiresAt,
    session_expires_at: session.sessionExpiresAt,
    configured_at: session.configuredAt,
  })
}

export function loadSession(raw: string): Session | undefined {
  let payload: Record<string, unknown> | undefined
  try {
    payload = asRecord(JSON.parse(raw))
  } catch {
    return undefined
  }
  if (!payload) return undefined
  const text = (key: string): string | undefined =>
    typeof payload[key] === 'string' ? (payload[key] as string) : undefined
  const number = (key: string): number | undefined =>
    typeof payload[key] === 'number' && Number.isFinite(payload[key]) ? (payload[key] as number) : undefined

  const session = {
    site: text('site'),
    clientId: text('client_id'),
    sessionId: number('session_id'),
    accountLabel: text('account_label'),
    projectId: text('project_id'),
    projectName: text('project_name'),
    baseUrl: text('base_url')?.replace(/\/+$/, ''),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    accessExpiresAt: number('access_expires_at'),
    sessionExpiresAt: number('session_expires_at'),
    configuredAt: number('configured_at'),
  }
  if (Object.values(session).some(value => value === undefined)) return undefined
  if (!session.accessToken || !session.refreshToken || !session.baseUrl) return undefined
  return session as Session
}

/** The part of a credential store this module uses. `undefined`/`null` means there is no entry. */
export interface KeyringBackend {
  getPassword(service: string, user: string): string | null | undefined
  setPassword(service: string, user: string, password: string): void
  deletePassword(service: string, user: string): void
}

function unavailable(cause?: unknown): SessionStoreError {
  const base = tr('系统凭据库不可用', 'The system credential store is unavailable')
  const detail = cause instanceof Error ? cause.message.trim() : ''
  return new SessionStoreError(detail ? `${base}: ${detail}` : base)
}

/** Windows Credential Manager, macOS Keychain or Linux Secret Service. Loaded only when a session is needed. */
async function openSystemKeyring(): Promise<KeyringBackend> {
  let Entry: typeof import('@napi-rs/keyring').Entry
  try {
    Entry = (await import('@napi-rs/keyring')).default.Entry
  } catch {
    throw unavailable()
  }
  return {
    getPassword: (service, user) => new Entry(service, user).getPassword(),
    setPassword: (service, user, password) => new Entry(service, user).setPassword(password),
    deletePassword: (service, user) => {
      new Entry(service, user).deletePassword()
    },
  }
}

/** Every credential-store failure surfaces as SessionStoreError. Nothing falls back to a plaintext file. */
export class SessionStore {
  constructor(
    private readonly service: string,
    private readonly backend: KeyringBackend,
  ) {}

  static async open(app: AuthApp): Promise<SessionStore> {
    return new SessionStore(app.service, await openSystemKeyring())
  }

  save(session: Session): void {
    this.guard(() => this.backend.setPassword(this.service, entryUser(session.site, session.clientId), dumpSession(session)))
  }

  load(site: string, clientId: string): Session | undefined {
    const raw = this.guard(() => this.backend.getPassword(this.service, entryUser(site, clientId)))
    if (!raw) return undefined
    const session = loadSession(raw)
    if (!session) this.delete(site, clientId)
    return session
  }

  delete(site: string, clientId: string): void {
    this.guard(() => this.backend.deletePassword(this.service, entryUser(site, clientId)))
  }

  private guard<T>(action: () => T): T {
    try {
      return action()
    } catch (err) {
      throw unavailable(err)
    }
  }
}

function entryUser(site: string, clientId: string): string {
  return `${site}:${clientId}`
}
