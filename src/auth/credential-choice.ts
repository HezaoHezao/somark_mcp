/** When this machine has both a session and an API key, the one configured later is used. Never both. */
import type { AuthApp } from './app.js'
import { text, tr } from './locale.js'
import type { Session } from './session.js'

export interface ApiKey {
  value: string
  /** Where it came from, in both languages, for the status output. */
  source: 'option' | 'env' | 'file' | 'memory'
  /** Epoch seconds of the first time this value was seen. */
  at?: number
}

export interface Credentials {
  use: 'session' | 'api_key' | 'none'
  session?: Session
  key?: ApiKey
}

export function chooseCredential(session: Session | undefined, key: ApiKey | undefined): Credentials {
  if (key?.source === 'option') return { use: 'api_key', session, key }
  if (session && key) {
    return { use: session.configuredAt >= (key.at ?? 0) ? 'session' : 'api_key', session, key }
  }
  if (session) return { use: 'session', session }
  if (key) return { use: 'api_key', key }
  return { use: 'none' }
}

export function maskKey(value: string): string {
  return value.length > 8 ? `${value.slice(0, 4)}...${value.slice(-4)}` : '***'
}

/** One line per request, telling which credential is used when there are two. Undefined when there is nothing to say. */
export function requestNotice(app: AuthApp, { use, session, key }: Credentials): string | undefined {
  if (!session || !key || key.source === 'option') return undefined
  const masked = maskKey(key.value)
  if (use === 'session') {
    return tr(
      `使用应用授权 · ${app.displayName.zh} · 项目 ${session.projectName}\n` +
        `本机另有 API Key（${masked}），配置更早，本次未使用。`,
      `Using application authorization · ${app.displayName.en} · project ${session.projectName}\n` +
        `An older API key (${masked}) is present and was not used.`,
    )
  }
  return tr(
    `使用 API Key（${masked}）。用量记在这个 API Key 的项目。\n` +
      `本机另有应用授权（项目 ${session.projectName}），配置更早，本次未使用。\n` +
      `要改回应用授权，${app.loginAgain.zh}。`,
    `Using API key (${masked}). Usage is attributed to the API key's project.\n` +
      `An older application authorization (project ${session.projectName}) is present and was not used.\n` +
      `To switch back: ${app.loginAgain.en}`,
  )
}

/** Shown right after a login when an API key is still configured. */
export function loginNotice(app: AuthApp, session: Session, key: ApiKey): string {
  const masked = maskKey(key.value)
  return tr(
    '已使用本次登录的应用授权。\n' +
      `项目：${session.projectName}（${session.projectId}）\n` +
      `本机还留着 API Key（${masked}），这次不会用它。之后的解析会计到「${app.displayName.zh}」，不会计到 API Key。\n` +
      '要改回 API Key，请重新配置它（修改环境变量 SOMARK_API_KEY，或写入配置文件）。配置时间更新后，Key 会重新优先。',
    'Using the application authorization from this login.\n' +
      `Project: ${session.projectName} (${session.projectId})\n` +
      `An API key (${masked}) is still on this machine and will not be used.\n` +
      `Usage will be attributed to "${app.displayName.en}", not to the API key.\n` +
      'To switch back, configure the API key again (SOMARK_API_KEY or the config file).\n' +
      'The newer configuration takes priority.',
  )
}

/** The session token goes only to the API origin the login returned. */
export function sessionBlockedNotice(session: Session, target: string): string {
  return tr(
    `应用授权只发往登录时的地址 ${session.baseUrl}，这次请求（${target}）不会带上它`,
    `The application authorization is only sent to ${session.baseUrl}; this request (${target}) will not carry it.`,
  )
}

const KEY_SOURCES = {
  option: { zh: '命令行参数', en: 'command line' },
  env: { zh: '环境变量', en: 'environment' },
  file: { zh: '配置文件', en: 'config file' },
  memory: { zh: '本次运行中设置', en: 'set for this run' },
}

function stamp(seconds: number | undefined): string {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}

/** The credentials on this machine and which one a request would use. */
export function statusLines({ use, session, key }: Credentials): string[] {
  const lines: string[] = []
  const state = (active: boolean): string => (active ? tr('使用中', 'in use') : tr('未使用', 'unused'))
  if (session && key) {
    const name = use === 'session' ? tr('应用授权', 'application authorization') : 'API Key'
    lines.push(tr(`当前请求会使用：${name}`, `This command will use: ${name}`))
  }
  if (session) {
    const at = stamp(session.configuredAt)
    const when = at ? tr(`，配置于 ${at}`, `, configured at ${at}`) : ''
    lines.push(
      tr(
        `应用授权：项目 ${session.projectName}（${session.projectId}）${when}，${state(use === 'session')}`,
        `Application authorization: project ${session.projectName} (${session.projectId})${when}, ${state(use === 'session')}`,
      ),
    )
  }
  if (key) {
    const at = stamp(key.at)
    const when = at ? tr(`，配置于 ${at}`, `, configured at ${at}`) : ''
    const where = text(KEY_SOURCES[key.source])
    lines.push(
      tr(
        `API Key：${maskKey(key.value)}${when}，来自${where}，${state(use === 'api_key')}`,
        `API key: ${maskKey(key.value)}${when}, from ${where}, ${state(use === 'api_key')}`,
      ),
    )
  }
  return lines
}

const REASON_HINTS: Record<string, { zh: string; en: string }> = {
  key_without_project: {
    zh: '这个 API Key 还没有绑定项目，请到工作台为它选择项目后重试',
    en: 'This API key is not bound to a project. Choose a project for it in the workbench, then retry.',
  },
  project_unavailable: {
    zh: '凭证所属的项目已不可用（可能已删除），请换一个 Key，或重新登录并选择项目',
    en: "The credential's project is no longer available. Use another key, or log in again and choose a project.",
  },
  multiple_credentials: {
    zh: '一次请求只能使用一种凭证（API Key 或应用授权）',
    en: 'A request can carry only one credential (API key or application authorization).',
  },
}

/** What the user can do about a credential the API rejected. */
export function reasonHint(reason: string): string | undefined {
  const hint = REASON_HINTS[reason]
  return hint && text(hint)
}
