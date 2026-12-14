import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const APP_NAME = 'Tincture'

export const LEGACY_NAMES = ['Prompt台']

export function adoptLegacyDir(dir: string, legacy: string[], fs: { exists: (p: string) => boolean; rename: (a: string, b: string) => void } = { exists: existsSync, rename: renameSync }): string {
  if (fs.exists(dir)) return dir
  const old = legacy.find((p) => fs.exists(p))
  if (!old) return dir
  try {
    fs.rename(old, dir)
    return dir
  } catch {
    return old
  }
}

export const DEFAULT_PORT = 4520

/** Keep the desktop port stable because Chromium scopes browser storage by origin. */
export const APP_PORT = 4530

export interface Config {
  port: number
  appDir: string
  defaultLibraryDir: string
  test: boolean
  testRoot?: string
  staticDir?: string
  /** Require the stored agent key on /mcp; test servers leave it off unless PE_AGENT_AUTH=1. */
  agentAuth?: boolean
  /** Per-launch secret the desktop shell puts in an HttpOnly cookie; when set, every /api request must carry it. */
  sessionKey?: string
  /** Server mode (Docker): the library folder is fixed by PE_LIBRARY_DIR and host-only features (folder switch, reveal, local file reads) are off. */
  server?: boolean
  /** Listen address; loopback unless PE_HOST says otherwise. */
  host?: string
  /** Host names accepted besides the loopback names (lower case, no port); needs a password. */
  allowedHosts?: string[]
  /** Server mode login password (PE_PASSWORD or PE_PASSWORD_FILE); unset = loopback Host names only. */
  password?: string
  /** Fastify trustProxy for a reverse proxy in front (PE_TRUST_PROXY); needs a password. */
  trustProxy?: boolean | number | string
}

export const DEFAULT_HOST = '127.0.0.1'

/** PE_ALLOWED_HOSTS: comma or space separated host names or IP literals, without ports; IPv6 in brackets. */
export function parseAllowedHosts(raw: string | undefined): string[] {
  return [...new Set((raw ?? '').split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))]
}

/**
 * PE_PASSWORD, or PE_PASSWORD_FILE for a Docker secret; setting both is an error.
 * An empty PE_PASSWORD (e.g. `${PE_PASSWORD:-}` in compose) counts as unset, which keeps the server loopback-only.
 * An empty password file is an error; one trailing newline from `echo` is dropped.
 */
export function readPassword(env: NodeJS.ProcessEnv, read: (file: string) => string = (f) => readFileSync(f, 'utf8')): string | undefined {
  const file = env.PE_PASSWORD_FILE || undefined
  const plain = env.PE_PASSWORD || undefined
  if (file && plain) throw new Error('PE_PASSWORD 和 PE_PASSWORD_FILE 只能设置一个')
  if (!file) return plain
  const raw = read(file).replace(/\r?\n$/, '')
  if (!raw) throw new Error(`密码文件为空：${file}`)
  return raw
}

/** PE_TRUST_PROXY: "true", a hop count, or comma separated proxy addresses / CIDRs, as Fastify's trustProxy takes them. */
export function parseTrustProxy(raw: string | undefined): boolean | number | string | undefined {
  const v = raw?.trim()
  if (!v) return undefined
  if (v === 'true') return true
  if (/^\d+$/.test(v)) return Number(v)
  return v
}

export const SESSION_COOKIE = 'pe-session'
const AGENT_KEY_FILE = 'agent-key'
const KEY_RE = /^tc_[A-Za-z0-9_-]{43}$/

export const newAgentKey = () => `tc_${randomBytes(32).toString('base64url')}`

/** The agent key lives in the app folder so configured MCP clients keep working across launches. */
export function readAgentKey(appDir: string): string {
  try {
    const key = readFileSync(path.join(appDir, AGENT_KEY_FILE), 'utf8').trim()
    if (KEY_RE.test(key)) return key
  } catch {
  }
  return writeAgentKey(appDir, newAgentKey())
}

export function writeAgentKey(appDir: string, key: string): string {
  writeAtomic(path.join(appDir, AGENT_KEY_FILE), `${key}\n`)
  return key
}

export function writeAtomic(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, text, { flag: 'wx' })
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

/** How default folders are looked up; tests pass a fake. */
export interface DirProbe {
  /** Trimmed output of a command, or null when it is missing or fails. */
  run(cmd: string, args: string[]): string | null
  /** File contents, or null when it cannot be read. */
  read(file: string): string | null
}

const systemProbe: DirProbe = {
  run: (cmd, args) => {
    try {
      return execFileSync(cmd, args, { encoding: 'utf8', timeout: 10_000, windowsHide: true }).trim()
    } catch {
      return null
    }
  },
  read: (file) => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  },
}

/** XDG base directory: relative values are invalid per the spec and ignored. */
function xdgConfigHome(env: NodeJS.ProcessEnv, home: string): string {
  const dir = env.XDG_CONFIG_HOME
  return dir && path.posix.isAbsolute(dir) ? dir : path.posix.join(home, '.config')
}

/** The folder that holds the app folder (settings, agent key, encrypted tokens). Paths use the target platform's rules so tests can simulate any platform. */
export function appDataRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support')
  if (platform === 'win32') return env.APPDATA ?? path.win32.join(home, '.config')
  return xdgConfigHome(env, home)
}

/** Reads XDG_DOCUMENTS_DIR from user-dirs.dirs; values are "$HOME/…" or absolute. */
export function parseUserDirs(text: string | null, home: string): string | undefined {
  const m = text && /^\s*XDG_DOCUMENTS_DIR\s*=\s*"([^"]*)"/m.exec(text)
  if (!m) return undefined
  const v = m[1]
  if (v === '$HOME' || v.startsWith('$HOME/')) return path.posix.join(home, v.slice('$HOME'.length))
  return path.posix.isAbsolute(v) ? v : undefined
}

/**
 * The folder the default library goes into.
 * Windows may redirect Documents to OneDrive, so ask the system instead of assuming ~/Documents.
 * macOS: the home folder, because Documents may be synced by iCloud and needs a privacy prompt.
 * Linux: the localized Documents folder (xdg-user-dirs, e.g. ~/文档), else the home folder.
 */
export function libraryParent(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string, probe: DirProbe = systemProbe): string {
  if (platform === 'win32') return probe.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')"]) || path.win32.join(home, 'Documents')
  if (platform === 'darwin') return home
  const docs = probe.run('xdg-user-dir', ['DOCUMENTS']) || parseUserDirs(probe.read(path.posix.join(xdgConfigHome(env, home), 'user-dirs.dirs')), home)
  return docs && path.posix.isAbsolute(docs) ? docs : home
}

/** Cloud synchronization can corrupt SQLite databases and WAL files, so keep the library outside synced folders. */
export function isSynced(dir: string, env: NodeJS.ProcessEnv): boolean {
  const norm = (p: string) => `${path.resolve(p).toLowerCase()}${path.sep}`
  const d = norm(dir)
  const roots = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter((r): r is string => !!r)
  return roots.some((r) => d.startsWith(norm(r))) || /[\\/]onedrive( - [^\\/]+)?[\\/]/i.test(d)
}

export function defaultLibraryDir(documents: string, home: string, env: NodeJS.ProcessEnv, name = APP_NAME): string {
  return path.join(isSynced(documents, env) ? home : documents, name)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const test = env.PE_TEST === '1'
  // Tests must override both directories to avoid writing into the real library or app settings.
  if (test && (!env.PE_APP_DIR || !env.PE_LIBRARY_DIR)) throw new Error('PE_TEST=1 时必须设置 PE_APP_DIR 和 PE_LIBRARY_DIR')
  const home = os.homedir()
  const appData = appDataRoot(process.platform, env, home)
  const appDir = env.PE_APP_DIR ?? adoptLegacyDir(path.join(appData, APP_NAME), LEGACY_NAMES.map((n) => path.join(appData, n)))
  let libraryDir = env.PE_LIBRARY_DIR
  if (!libraryDir) {
    const documents = libraryParent(process.platform, env, home)
    libraryDir = adoptLegacyDir(defaultLibraryDir(documents, home, env), LEGACY_NAMES.map((n) => defaultLibraryDir(documents, home, env, n)))
  }
  const server = env.PE_SERVER === '1'
  const password = readPassword(env)
  const allowedHosts = parseAllowedHosts(env.PE_ALLOWED_HOSTS)
  const trustProxy = parseTrustProxy(env.PE_TRUST_PROXY)
  // Without a password the server must stay reachable from this machine only; refuse to start rather than silently ignore the variables.
  if (password !== undefined && !server) throw new Error('PE_PASSWORD / PE_PASSWORD_FILE 只在服务器模式（PE_SERVER=1）下可用')
  if (password === undefined && (allowedHosts.length || trustProxy !== undefined))
    throw new Error('PE_ALLOWED_HOSTS / PE_TRUST_PROXY 需要同时设置 PE_PASSWORD 或 PE_PASSWORD_FILE：未设置密码时只接受本机访问')
  return {
    port: Number(env.PE_PORT ?? DEFAULT_PORT),
    appDir: path.resolve(appDir),
    defaultLibraryDir: path.resolve(libraryDir),
    test,
    testRoot: test && env.PE_TEST_ROOT ? path.resolve(env.PE_TEST_ROOT) : undefined,
    agentAuth: !test || env.PE_AGENT_AUTH === '1',
    ...(server ? { server: true } : {}),
    ...(env.PE_HOST ? { host: env.PE_HOST } : {}),
    ...(env.PE_STATIC_DIR ? { staticDir: path.resolve(env.PE_STATIC_DIR) } : {}),
    ...(allowedHosts.length ? { allowedHosts } : {}),
    ...(password !== undefined ? { password } : {}),
    ...(trustProxy !== undefined ? { trustProxy } : {}),
  }
}

export interface Settings {
  libraryDir?: string
}

const settingsFile = (appDir: string) => path.join(appDir, 'settings.json')

export function readSettings(appDir: string): Settings {
  try {
    return JSON.parse(readFileSync(settingsFile(appDir), 'utf8')) as Settings
  } catch {
    return {}
  }
}

export function writeSettings(appDir: string, s: Settings) {
  writeAtomic(settingsFile(appDir), `${JSON.stringify(s, null, 2)}\n`)
}

export const dirExists = (dir: string) => existsSync(dir)
