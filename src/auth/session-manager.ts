/** Saves, renews and revokes the project session of one application. */
import * as path from 'path'
import type { AuthApp } from './app.js'
import type { SessionDraft } from './browser-auth.js'
import { AuthUnavailableError, SessionExpiredError, SessionStoreError } from './errors.js'
import { text, tr } from './locale.js'
import { withLock } from './lock.js'
import { dataOf, postJson, reasonOf, type PostJson } from './request.js'
import { nowSeconds, sessionFromDraft, SessionStore, type Session } from './session.js'
import { resolveAuthOrigin, type Site } from './sites.js'
import { StateFile, stateDir } from './state.js'

/** Renew when the access token has less than this left. */
const REFRESH_MARGIN_SECONDS = 30
const DEFAULT_TOKEN_TTL = 900

export interface SessionManagerDeps {
  openStore?: (app: AuthApp) => Promise<SessionStore>
  post?: PostJson
  dir?: string
}

export interface LoginResult {
  session: Session
  /** False when an earlier session was replaced but the server did not confirm its revocation. */
  previousRevoked: boolean
}

export interface LogoutResult {
  hadSession: boolean
  /** The server confirmed the revocation. */
  revoked: boolean
  /** The record is gone from this machine's credential store. */
  removed: boolean
}

export class SessionManager {
  readonly state: StateFile
  private readonly openStore: (app: AuthApp) => Promise<SessionStore>
  private readonly post: PostJson
  private readonly dir: string

  constructor(readonly app: AuthApp, deps: SessionManagerDeps = {}) {
    this.openStore = deps.openStore ?? SessionStore.open
    this.post = deps.post ?? postJson
    this.dir = deps.dir ?? stateDir()
    this.state = new StateFile(app.service, this.dir)
  }

  /** The saved session, or undefined when there is none, it is past its 30 days, or the store cannot be read. */
  async load(): Promise<Session | undefined> {
    const site = this.savedSite()
    if (!site) return undefined
    try {
      const session = (await this.openStore(this.app)).load(site, this.app.clientId)
      return session && session.sessionExpiresAt > nowSeconds() ? session : undefined
    } catch {
      return undefined
    }
  }

  /** Throws SessionStoreError when there is no usable credential store. Call before sending the user to the browser. */
  async requireStore(site: Site): Promise<void> {
    ;(await this.openStore(this.app)).load(site, this.app.clientId)
  }

  /** Save the approved session, then revoke the one it replaces. Throws SessionStoreError when it cannot be saved. */
  async complete(draft: SessionDraft, site: Site): Promise<LoginResult> {
    const session = sessionFromDraft(draft, site, this.app.clientId)
    const replaced: Session[] = []
    try {
      await this.locked(site, async () => {
        const store = await this.openStore(this.app)
        const oldSite = this.savedSite()
        for (const each of new Set([site, oldSite])) {
          const old = each ? store.load(each, this.app.clientId) : undefined
          // The same session on the same site: the server replaced that authorization in place, and its token is
          // already void. Session ids of the two sites come from different databases, so they are no match.
          const sameSession = old?.site === session.site && old.sessionId === session.sessionId
          if (old && old.refreshToken !== session.refreshToken && !sameSession) replaced.push(old)
        }
        store.save(session)
        this.state.update(state => {
          state.sessions = { ...state.sessions, [this.app.clientId]: site }
        })
        if (oldSite && oldSite !== site) store.delete(oldSite, this.app.clientId)
      })
    } catch {
      // The server already issued this session, but nothing on this machine can use it.
      throw new SessionStoreError(
        tr(
          `授权已完成，但无法保存到系统凭据库。请到工作台撤销这次授权，或${this.fallbackZh()}。`,
          `Authorization completed, but it could not be saved to the system credential store. Revoke it in the workbench. ${this.app.useApiKey.en}`,
        ),
      )
    }
    let previousRevoked = true
    for (const old of replaced) {
      if (!(await this.revoke(old))) previousRevoked = false
    }
    return { session, previousRevoked }
  }

  async logout(): Promise<LogoutResult> {
    const site = this.savedSite()
    if (!site) return { hadSession: false, revoked: false, removed: true }
    let session: Session | undefined
    let removed = true
    let revoked = false
    try {
      await this.locked(site, async () => {
        const store = await this.openStore(this.app)
        session = store.load(site, this.app.clientId)
        if (session) revoked = await this.revoke(session)
        store.delete(site, this.app.clientId)
      })
    } catch {
      removed = false
    }
    // Without the pointer this application never reads the record again, even if it could not be deleted.
    this.state.update(state => {
      const { [this.app.clientId]: _gone, ...rest } = state.sessions ?? {}
      state.sessions = rest
    })
    return { hadSession: session !== undefined || !removed, revoked, removed }
  }

  /** A token that is good for at least a few more seconds. */
  async accessToken(session: Session): Promise<string> {
    const current = await this.current(session)
    if (current.accessExpiresAt - nowSeconds() >= REFRESH_MARGIN_SECONDS) return current.accessToken
    return (await this.refresh(current)).accessToken
  }

  /** The API rejected this token. Renew it, unless a concurrent request already did. */
  async recover(session: Session, rejected: string): Promise<void> {
    const current = await this.current(session)
    if (current.accessToken === rejected) await this.refresh(current)
  }

  expiredMessage(): string {
    const { zh, en } = this.app.loginAgain
    return tr(`应用授权已失效，${zh}`, `The application authorization is no longer valid. ${en}`)
  }

  private savedSite(): string | undefined {
    const site = this.state.read().sessions?.[this.app.clientId]
    return typeof site === 'string' && site ? site : undefined
  }

  private async current(session: Session): Promise<Session> {
    const stored = (await this.openStore(this.app)).load(session.site, session.clientId)
    if (!stored) throw new SessionExpiredError(this.expiredMessage())
    return stored
  }

  private async refresh(session: Session): Promise<Session> {
    const origin = resolveAuthOrigin(session.site === 'ai' ? 'ai' : 'cn')
    return this.locked(session.site, async () => {
      const store = await this.openStore(this.app)
      const current = store.load(session.site, session.clientId)
      if (!current) throw new SessionExpiredError(this.expiredMessage())
      // Another process renewed it while this one was waiting for the lock.
      if (current.refreshToken !== session.refreshToken) return current

      const url = `${origin}/api/v2/integration_auth/refresh`
      const body = { client_id: current.clientId, refresh_token: current.refreshToken }
      let reply = await this.post(url, body)
      if (reply.status === 409 && reasonOf(reply.payload) === 'refresh_conflict') reply = await this.post(url, body)

      const { status, payload } = reply
      if (status === 0 || status === 429 || status >= 500) {
        throw new AuthUnavailableError(
          tr(
            '暂时无法连接授权服务续期应用授权，请稍后重试',
            'Could not reach the authorization service to renew the application authorization. Try again later.',
          ),
        )
      }
      const reason = reasonOf(payload)
      if (status !== 200) {
        if (reason === 'client_disabled') throw new SessionExpiredError(this.disabledMessage())
        const terminal = this.terminalMessage(reason)
        if (status === 401 || status === 404 || terminal) this.forget(store, current)
        throw new SessionExpiredError(terminal ?? this.expiredMessage())
      }
      const data = dataOf(payload)
      if (typeof data?.access_token !== 'string' || typeof data.refresh_token !== 'string') {
        throw new SessionExpiredError(this.expiredMessage())
      }
      const updated: Session = {
        ...current,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        accessExpiresAt: nowSeconds() + (Number(data.expires_in) || DEFAULT_TOKEN_TTL),
      }
      store.save(updated)
      return updated
    })
  }

  /** Login, refresh and logout all rewrite the stored session, so only one of them runs at a time. */
  private locked<T>(site: string, action: () => Promise<T>): Promise<T> {
    const name = `refresh-${this.app.service}-${site}-${this.app.clientId}.lock`.replace(/[^\w.-]/g, '-')
    return withLock(path.join(this.dir, name), action)
  }

  private async revoke(session: Session): Promise<boolean> {
    try {
      const origin = resolveAuthOrigin(session.site === 'ai' ? 'ai' : 'cn')
      const { status, payload } = await this.post(`${origin}/api/v2/integration_auth/revoke`, {
        client_id: session.clientId,
        refresh_token: session.refreshToken,
      })
      const code = (payload as { code?: unknown } | undefined)?.code
      return status === 200 && (code === 0 || code === undefined || code === null)
    } catch {
      return false
    }
  }

  private forget(store: SessionStore, session: Session): void {
    try {
      store.delete(session.site, session.clientId)
    } catch {
      // The user gets the reason the session ended, which matters more.
    }
  }

  private fallbackZh(): string {
    return this.app.useApiKey.zh.replace(/^请/, '')
  }

  private disabledMessage(): string {
    const { clientId, useApiKey } = this.app
    return tr(
      `应用 ${clientId} 已被停用，暂时无法续期。请稍后再试，或${this.fallbackZh()}`,
      `The application ${clientId} is disabled and cannot be renewed right now. Try again later. ${useApiKey.en}`,
    )
  }

  /** Reasons after which the backend will never renew this session again. */
  private terminalMessage(reason: string): string | undefined {
    const again = text(this.app.loginAgain)
    switch (reason) {
      case 'refresh_token_reused':
        return tr(
          `应用授权已被服务端撤销（刷新令牌被重复使用），${again}`,
          `The application authorization was revoked by the server (refresh token reuse). ${again}`,
        )
      case 'session_revoked':
        return tr(
          `应用授权已被撤销（可能在工作台撤销或修改了密码），${again}`,
          `The application authorization was revoked (in the workbench or by a password change). ${again}`,
        )
      case 'session_expired':
        return tr(
          `应用授权已到期（最长 30 天），${again}`,
          `The application authorization has expired (30-day limit). ${again}`,
        )
      case 'project_unavailable':
        return tr(
          `授权的项目已不可用（可能已被删除），${again} 并选择项目`,
          `The authorized project is no longer available. ${again} Choose another project.`,
        )
      default:
        return undefined
    }
  }
}
