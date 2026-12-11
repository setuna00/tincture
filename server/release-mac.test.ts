import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { APP_BUNDLE_ID, archFromArgs, KEEP_LPROJ, mac } from '../scripts/lib/release-mac.mjs'

const info = { APP_NAME: 'Tincture', version: '0.6.1' }

function tmp() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'release-mac-test-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/** Records the macOS commands; ditto -c and hdiutil leave their output file behind like the real tools. */
function recorder(onCall?: () => void) {
  const calls: string[][] = []
  const run = (cmd: string, args: string[]) => {
    onCall?.()
    calls.push([cmd, ...args])
    if ((cmd === 'ditto' && args[0] === '-c') || cmd === 'hdiutil') writeFileSync(args.at(-1)!, cmd)
  }
  return { calls, run }
}

/** A packager output folder with the parts finish() touches. */
function fakeMade(root: string) {
  const made = path.join(root, 'Tincture-darwin-arm64')
  const contents = path.join(made, 'Tincture.app', 'Contents')
  const framework = path.join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources')
  for (const l of ['en.lproj', 'zh_CN.lproj', 'fr.lproj']) mkdirSync(path.join(contents, 'Resources', l), { recursive: true })
  for (const l of ['en.lproj', 'zh_CN.lproj', 'zh_TW.lproj', 'de.lproj']) mkdirSync(path.join(framework, l), { recursive: true })
  writeFileSync(path.join(framework, 'de.lproj', 'locale.pak'), '')
  const prebuilds = path.join(contents, 'Resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds')
  mkdirSync(prebuilds, { recursive: true })
  writeFileSync(path.join(prebuilds, 'darwin-arm64.node'), '')
  for (const f of ['LICENSE', 'LICENSE.electron.txt', 'LICENSES.chromium.html', 'THIRD_PARTY_NOTICES.md', 'LICENSES.npm.txt', 'version']) writeFileSync(path.join(made, f), f)
  return { made, app: path.join(made, 'Tincture.app'), contents, framework, node: path.join(prebuilds, 'darwin-arm64.node') }
}
const lproj = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.lproj')).sort()

describe('--arch', () => {
  it('不写跟本机（Intel / Apple 芯片），本机两者都不是按 arm64；写了只认 arm64 / x64', () => {
    expect(archFromArgs(['--mac'], 'arm64')).toBe('arm64')
    expect(archFromArgs(['--mac'], 'x64')).toBe('x64')
    expect(archFromArgs(['--mac'], 'ia32')).toBe('arm64')
    expect(archFromArgs(['--mac', '--arch', 'x64'], 'arm64')).toBe('x64')
    expect(archFromArgs(['--mac', '--arch=x64'], 'arm64')).toBe('x64')
    expect(() => archFromArgs(['--mac', '--arch', 'universal'])).toThrow('arm64 / x64')
  })
})

it('不在 macOS 上直接报错（codesign / ditto / hdiutil 没有）', () => {
  expect(() => mac('arm64', { host: 'win32' })).toThrow('macOS')
})

it.each(['arm64', 'x64'])('%s：SQLite 预编译、packager 参数、fuses 对 .app、图标都拷进 app 目录', (arch) => {
  const m = mac(arch, { host: 'darwin' })
  expect(m.sqlitePrebuild).toBe(`darwin-${arch}.node`)
  expect(existsSync(path.join('node_modules', 'better-sqlite3', 'prebuilds', m.sqlitePrebuild))).toBe(true)
  expect(m.packagerOptions()).toEqual({
    icon: path.resolve('electron/icon.icns'),
    platform: 'darwin',
    arch,
    appBundleId: APP_BUNDLE_ID,
    extendInfo: { LSMinimumSystemVersion: '13.0' },
  })
  expect(APP_BUNDLE_ID).toBe('io.github.setuna00.tincture')
  expect(m.executable('out', 'Tincture')).toBe(path.join('out', 'Tincture.app'))

  const appDir = tmp()
  m.copyIcons(appDir)
  for (const f of ['icons/256x256.png', 'icons/32x32.png', 'trayTemplate.png', 'trayTemplate@2x.png']) expect(existsSync(path.join(appDir, f))).toBe(true)
})

it('finish：删掉其他语言的 .lproj、许可文件放进包里，最后才签名（先 .node 再整包，ad-hoc）', async () => {
  const { made, app, contents, framework, node } = fakeMade(tmp())
  const seen: { lproj: string[]; notices: boolean }[] = []
  const { calls, run } = recorder(() => seen.push({ lproj: [...lproj(path.join(contents, 'Resources')), ...lproj(framework)], notices: existsSync(path.join(contents, 'Resources', 'LICENSES.npm.txt')) }))
  await mac('arm64', { run, identity: '-', host: 'darwin' }).finish(made, info)

  expect(lproj(path.join(contents, 'Resources'))).toEqual(KEEP_LPROJ)
  expect(lproj(framework)).toEqual(KEEP_LPROJ)
  expect(readdirSync(path.join(contents, 'Resources')).filter((f) => !f.endsWith('.lproj') && f !== 'app.asar.unpacked').sort()).toEqual(
    ['LICENSE', 'LICENSE.electron.txt', 'LICENSES.chromium.html', 'LICENSES.npm.txt', 'THIRD_PARTY_NOTICES.md'],
  )
  expect(calls).toEqual([
    ['codesign', '--force', '--sign', '-', node],
    ['codesign', '--force', '--sign', '-', '--deep', app],
  ])
  // Every signature comes after the trim and the notices.
  expect(seen).toEqual([0, 1].map(() => ({ lproj: [...KEEP_LPROJ, ...KEEP_LPROJ], notices: true })))
})

it('finish：配了 Developer ID 就带时间戳签名，整包再加 hardened runtime 和 JIT 权限', async () => {
  const { made, app, node } = fakeMade(tmp())
  const { calls, run } = recorder()
  const identity = 'Developer ID Application: Someone (TEAMID)'
  await mac('arm64', { run, identity, host: 'darwin' }).finish(made, info)
  const entitlements = path.resolve('electron/entitlements.mac.plist')
  expect(existsSync(entitlements)).toBe(true)
  expect(calls).toEqual([
    ['codesign', '--force', '--sign', identity, '--timestamp', node],
    ['codesign', '--force', '--sign', identity, '--timestamp', '--options', 'runtime', '--entitlements', entitlements, '--deep', app],
  ])
})

it.each(['arm64', 'x64'])('archive %s：ditto 出 zip，dmg 里是 app + 应用程序快捷方式', (arch) => {
  const stage = tmp()
  const made = path.join(stage, `Tincture-darwin-${arch}`)
  const app = path.join(made, 'Tincture.app')
  const { calls, run } = recorder()
  const out = mac(arch, { run, host: 'darwin' }).archive(stage, made, info)

  const zip = path.join(stage, `Tincture-0.6.1-mac-${arch}.zip`)
  const dmg = path.join(stage, `Tincture-0.6.1-mac-${arch}.dmg`)
  const folder = path.join(stage, `dmg-${arch}`)
  expect(calls).toEqual([
    ['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, zip],
    ['ditto', app, path.join(folder, 'Tincture.app')],
    ['ln', '-s', '/Applications', path.join(folder, 'Applications')],
    ['hdiutil', 'create', '-volname', 'Tincture 0.6.1', '-srcfolder', folder, '-fs', 'HFS+', '-format', 'UDZO', '-ov', dmg],
  ])
  expect(out).toEqual([
    { name: path.basename(zip), size: 5 },
    { name: path.basename(dmg), size: 7 },
  ])
})
