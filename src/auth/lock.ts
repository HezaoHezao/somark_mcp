/**
 * Exclusive lock for refreshing a session, across processes and across concurrent calls in this process.
 * Two refreshes of the same refresh token would make the backend revoke the session.
 */
import { randomUUID } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { AuthUnavailableError } from './errors.js'
import { tr } from './locale.js'

const WAIT_MS = 60_000
const RETRY_MS = 50
/** Longer than any refresh can take (two 30-second requests). A lock older than this belongs to a dead process. */
const STALE_MS = 120_000

interface Holder {
  pid: number
  host: string
  nonce: string
}

const queues = new Map<string, Promise<unknown>>()

/** Run `action` while holding the lock file. The file never contains a token. */
export function withLock<T>(file: string, action: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  const run = async (): Promise<T> => {
    const release = await acquire(file, waitMs)
    try {
      return await action()
    } finally {
      await release()
    }
  }
  const turn = (queues.get(file) ?? Promise.resolve()).then(run, run)
  const settled = turn.catch(() => undefined)
  queues.set(file, settled)
  void settled.then(() => {
    if (queues.get(file) === settled) queues.delete(file)
  })
  return turn
}

async function acquire(file: string, waitMs: number): Promise<() => Promise<void>> {
  const me: Holder = { pid: process.pid, host: os.hostname(), nonce: randomUUID() }
  const deadline = Date.now() + waitMs
  fs.mkdirSync(path.dirname(file), { recursive: true })
  for (;;) {
    try {
      fs.writeFileSync(file, JSON.stringify(me), { flag: 'wx', mode: 0o600 })
      return () => release(file, me)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      // EPERM: Windows reports this while another process is deleting the file.
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EBUSY') throw lockError(err)
    }
    if (isAbandoned(file)) removeAbandoned(file)
    if (Date.now() >= deadline) {
      throw new AuthUnavailableError(
        tr(
          '等待其他进程续期应用授权超时，请稍后重试',
          'Timed out waiting for another process to renew the application authorization. Try again later.',
        ),
      )
    }
    await pause()
  }
}

function lockError(err: unknown): AuthUnavailableError {
  const detail = err instanceof Error ? err.message : String(err)
  return new AuthUnavailableError(
    tr(`无法写入授权锁文件：${detail}`, `Could not write the authorization lock file: ${detail}`),
  )
}

function readHolder(file: string): Holder | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as Holder
  } catch {
    return undefined
  }
}

function isAbandoned(file: string): boolean {
  let modified: number
  try {
    modified = fs.statSync(file).mtimeMs
  } catch {
    return false // Released while we were looking.
  }
  if (Date.now() - modified > STALE_MS) return true
  const holder = readHolder(file)
  return holder !== undefined && holder.host === os.hostname() && !isAlive(holder.pid)
}

function isAlive(pid: number): boolean {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Rename first, so that of several waiting processes only one takes the abandoned lock away. */
function removeAbandoned(file: string): void {
  const aside = `${file}.${randomUUID()}.stale`
  try {
    fs.renameSync(file, aside)
  } catch {
    return
  }
  // Between the check and the rename another process may have replaced the lock with a live one. Put it back.
  if (isAbandoned(aside)) {
    fs.rmSync(aside, { force: true })
    return
  }
  try {
    fs.linkSync(aside, file)
  } catch {
    // A third process already holds a new lock.
  }
  fs.rmSync(aside, { force: true })
}

async function release(file: string, me: Holder): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      if (readHolder(file)?.nonce === me.nonce) fs.rmSync(file, { force: true })
      return
    } catch {
      await pause() // Windows refuses to delete a file while a waiting process reads it.
    }
  }
}

function pause(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, RETRY_MS))
}
