import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { adoptLegacyDir, APP_NAME, appDataRoot, defaultLibraryDir, isSynced, libraryParent, loadConfig, parseAllowedHosts, parseUserDirs, type DirProbe } from './config.ts'

const home = 'C:\\Users\\test-user'

describe('默认的图库文件夹', () => {
  it('「文档」没被同步：文档\\<软件名>', () => {
    expect(defaultLibraryDir(`${home}\\Documents`, home, {})).toBe(path.join(home, 'Documents', APP_NAME))
  })

  it('「文档」被 OneDrive 挪走（按环境变量认，个人版 / 商业版）：用户文件夹\\<软件名>', () => {
    const env = { OneDrive: `${home}\\OneDrive` }
    expect(defaultLibraryDir(`${home}\\OneDrive\\文档`, home, env)).toBe(path.join(home, APP_NAME))
    expect(isSynced(`${home}\\onedrive\\文档`, env)).toBe(true)
    expect(isSynced(`D:\\Work\\Docs`, { OneDriveCommercial: 'D:\\Work' })).toBe(true)
  })

  it('没有环境变量也认得出 OneDrive 的文件夹名；名字只是像的不算', () => {
    expect(isSynced(`${home}\\OneDrive - Contoso\\Documents`, {})).toBe(true)
    expect(isSynced(`${home}\\OneDrive\\文档`, {})).toBe(true)
    expect(isSynced(`${home}\\OneDriveBackup\\文档`, {})).toBe(false)
    expect(isSynced(`${home}\\Documents`, { OneDrive: `${home}\\OneDrive` })).toBe(false)
  })
})

describe('旧名字的文件夹', () => {
  let tmp = ''
  afterEach(() => tmp && rmSync(tmp, { recursive: true, force: true }))
  const setup = () => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'pe-legacy-'))
    return { dir: path.join(tmp, 'Tincture'), old: path.join(tmp, 'Prompt台') }
  }

  it('只有旧的：改名成新的，里面的东西原样带过去', () => {
    const { dir, old } = setup()
    mkdirSync(path.join(old, 'images'), { recursive: true })
    writeFileSync(path.join(old, 'library.db'), 'db')
    expect(adoptLegacyDir(dir, [old])).toBe(dir)
    expect(existsSync(old)).toBe(false)
    expect(readFileSync(path.join(dir, 'library.db'), 'utf8')).toBe('db')
    expect(existsSync(path.join(dir, 'images'))).toBe(true)
  })

  it('新的已经在：不动旧的', () => {
    const { dir, old } = setup()
    mkdirSync(dir)
    mkdirSync(old)
    expect(adoptLegacyDir(dir, [old])).toBe(dir)
    expect(existsSync(old)).toBe(true)
  })

  it('都不在：用新的（第一次装）', () => {
    const { dir, old } = setup()
    expect(adoptLegacyDir(dir, [old])).toBe(dir)
    expect(existsSync(dir)).toBe(false)
  })

  it('改名失败（被占用）：接着用旧的', () => {
    const fs = { exists: (p: string) => p === 'old', rename: () => { throw new Error('EBUSY') } }
    expect(adoptLegacyDir('new', ['old'], fs)).toBe('old')
  })

  it('OneDrive 时旧的默认图库在用户文件夹下，按同一套规则找', () => {
    const env = { OneDrive: `${home}\\OneDrive` }
    expect(defaultLibraryDir(`${home}\\OneDrive\\文档`, home, env, 'Prompt台')).toBe(path.join(home, 'Prompt台'))
  })
})

describe('各平台的默认目录', () => {
  const u = '/home/u'
  const probe = (run: Record<string, string | null>, files: Record<string, string> = {}): DirProbe & { calls: string[] } => {
    const calls: string[] = []
    return {
      calls,
      run: (cmd) => (calls.push(cmd), run[cmd] ?? null),
      read: (file) => (calls.push(file), files[file] ?? null),
    }
  }

  it('程序目录：Windows = APPDATA；Mac = ~/Library/Application Support；Linux = XDG_CONFIG_HOME，没设（或不是绝对路径）= ~/.config', () => {
    expect(appDataRoot('win32', { APPDATA: `${home}\\AppData\\Roaming` }, home)).toBe(`${home}\\AppData\\Roaming`)
    expect(appDataRoot('win32', {}, home)).toBe(`${home}\\.config`)
    expect(appDataRoot('darwin', { APPDATA: 'x' }, '/Users/u')).toBe('/Users/u/Library/Application Support')
    expect(appDataRoot('linux', { XDG_CONFIG_HOME: '/data/cfg' }, u)).toBe('/data/cfg')
    expect(appDataRoot('linux', {}, u)).toBe('/home/u/.config')
    expect(appDataRoot('linux', { XDG_CONFIG_HOME: 'cfg', APPDATA: 'x' }, u)).toBe('/home/u/.config')
  })

  it('图库：Windows 问系统「文档」在哪，问不到用 ~/Documents', () => {
    expect(libraryParent('win32', {}, home, probe({ 'powershell.exe': 'D:\\文档' }))).toBe('D:\\文档')
    expect(libraryParent('win32', {}, home, probe({}))).toBe(`${home}\\Documents`)
  })

  it('图库：Mac 直接放用户文件夹（不进可能被 iCloud 同步的「文稿」），不跑命令', () => {
    const p = probe({ 'xdg-user-dir': '/x' })
    expect(libraryParent('darwin', {}, '/Users/u', p)).toBe('/Users/u')
    expect(p.calls).toEqual([])
  })

  it('图库：Linux 先问 xdg-user-dir（中文系统 = ~/文档）', () => {
    expect(libraryParent('linux', {}, u, probe({ 'xdg-user-dir': '/home/u/文档' }))).toBe('/home/u/文档')
  })

  it('图库：Linux 没有 xdg-user-dir 就读 user-dirs.dirs（跟着 XDG_CONFIG_HOME）', () => {
    const dirs = '# comment\nXDG_DESKTOP_DIR="$HOME/桌面"\nXDG_DOCUMENTS_DIR="$HOME/文档"\n'
    expect(libraryParent('linux', {}, u, probe({}, { '/home/u/.config/user-dirs.dirs': dirs }))).toBe('/home/u/文档')
    expect(libraryParent('linux', { XDG_CONFIG_HOME: '/cfg' }, u, probe({}, { '/cfg/user-dirs.dirs': 'XDG_DOCUMENTS_DIR="/mnt/docs"' }))).toBe('/mnt/docs')
  })

  it('图库：Linux 都没有就用用户文件夹', () => {
    expect(libraryParent('linux', {}, u, probe({}))).toBe(u)
    expect(libraryParent('linux', {}, u, probe({}, { '/home/u/.config/user-dirs.dirs': 'XDG_MUSIC_DIR="$HOME/Music"' }))).toBe(u)
    expect(libraryParent('linux', {}, u, probe({ 'xdg-user-dir': 'relative' }))).toBe(u)
  })

  it('user-dirs.dirs：$HOME 开头或绝对路径才认', () => {
    expect(parseUserDirs('XDG_DOCUMENTS_DIR="$HOME"', u)).toBe(u)
    expect(parseUserDirs('  XDG_DOCUMENTS_DIR = "$HOME/Documents"', u)).toBe('/home/u/Documents')
    expect(parseUserDirs('XDG_DOCUMENTS_DIR="Documents"', u)).toBeUndefined()
    expect(parseUserDirs(null, u)).toBeUndefined()
  })
})

describe('服务器模式的环境变量', () => {
  const base = { PE_APP_DIR: path.resolve('a'), PE_LIBRARY_DIR: path.resolve('l') }

  it('不设新环境变量：和以前一样（不是服务器模式、只听本机、不托管前端）', () => {
    const c = loadConfig(base)
    expect(c.server).toBeUndefined()
    expect(c.host).toBeUndefined()
    expect(c.staticDir).toBeUndefined()
    expect(c.allowedHosts).toBeUndefined()
    expect(c.password).toBeUndefined()
  })

  it('PE_SERVER / PE_HOST / PE_STATIC_DIR / PE_PASSWORD / PE_ALLOWED_HOSTS', () => {
    const c = loadConfig({ ...base, PE_SERVER: '1', PE_HOST: '0.0.0.0', PE_STATIC_DIR: 'www', PE_PASSWORD: 'pw', PE_ALLOWED_HOSTS: 'NAS.local, 192.168.1.5  [fe80::1]' })
    expect(c).toMatchObject({ server: true, host: '0.0.0.0', staticDir: path.resolve('www'), allowedHosts: ['nas.local', '192.168.1.5', '[fe80::1]'], agentAuth: true })
    expect(loadConfig({ ...base, PE_SERVER: '0' }).server).toBeUndefined()
  })

  it('PE_ALLOWED_HOSTS：去空、去重、小写', () => {
    expect(parseAllowedHosts(undefined)).toEqual([])
    expect(parseAllowedHosts(' , ')).toEqual([])
    expect(parseAllowedHosts('a.lan,A.LAN,b')).toEqual(['a.lan', 'b'])
  })
})
