// macOS-specific release pieces: ICNS and tray template icons, the darwin-<arch> SQLite prebuild, bundle id and minimum
// macOS, the .lproj trim, the final signature and the ditto zip + hdiutil dmg. One run builds one arch (`--arch arm64|x64`).
// codesign, ditto and hdiutil exist only on macOS, so `--mac` runs on a Mac (CI: .github/workflows/release-mac.yml).
// Signing is ad-hoc unless MAC_SIGN_IDENTITY names a Developer ID certificate in the keychain.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'

export const APP_BUNDLE_ID = 'io.github.setuna00.tincture'
/** Electron 45's minimum macOS. */
export const MIN_MACOS = '13.0'
export const ARCHS = ['arm64', 'x64']
/** Chromium's UI strings live in these per-language folders on macOS (the `locales/*.pak` of Windows / Linux). */
export const KEEP_LPROJ = ['en.lproj', 'zh_CN.lproj']
/** Menu-bar icons: black + transparent; the `Template` suffix lets macOS recolor them for light / dark menu bars. */
export const TRAY_ICONS = ['trayTemplate.png', 'trayTemplate@2x.png']

export function archFromArgs(argv, host = process.arch) {
  const i = argv.findIndex((a) => a === '--arch' || a.startsWith('--arch='))
  const arch = i < 0 ? (ARCHS.includes(host) ? host : 'arm64') : argv[i].startsWith('--arch=') ? argv[i].slice('--arch='.length) : argv[i + 1]
  if (!ARCHS.includes(arch)) throw new Error(`--arch 只能是 ${ARCHS.join(' / ')}：${arch}`)
  return arch
}

/** `run`, `identity` and `host` are injectable so the command lines can be tested off a Mac. */
export function mac(arch = archFromArgs(process.argv), { run = execFileSync, identity = process.env.MAC_SIGN_IDENTITY || '-', host = process.platform } = {}) {
  if (host !== 'darwin') throw new Error('--mac 只能在 macOS 上打包（要用 codesign、ditto、hdiutil）')
  const exec = (cmd, args) => run(cmd, args, { stdio: 'inherit' })
  return {
    arch,
    sqlitePrebuild: `darwin-${arch}.node`,
    /** The Dock icon comes from the bundle's ICNS; the window still gets a PNG and the tray its template (electron/icon.ts). */
    copyIcons(appDir) {
      cpSync('electron/icons', path.join(appDir, 'icons'), { recursive: true })
      for (const f of TRAY_ICONS) cpSync(path.join('electron', f), path.join(appDir, f))
    },
    packagerOptions() {
      return { icon: path.resolve('electron/icon.icns'), platform: 'darwin', arch, appBundleId: APP_BUNDLE_ID, extendInfo: { LSMinimumSystemVersion: MIN_MACOS } }
    },
    /** The file the fuses are flipped on (@electron/fuses finds the Electron Framework inside the bundle). */
    executable: (made, APP_NAME) => path.join(made, `${APP_NAME}.app`),
    /** Runs after the fuses and the notices: trim languages, put the notices inside the bundle, then sign last. */
    async finish(made, { APP_NAME }) {
      const app = path.join(made, `${APP_NAME}.app`)
      await trimLproj(app)
      copyNotices(made, path.join(app, 'Contents', 'Resources'))
      sign(app, identity, exec)
    },
    /** A zip (ditto keeps symlinks, modes and the signature) and a dmg with an Applications shortcut. */
    archive(stage, made, { APP_NAME, version }) {
      const app = path.join(made, `${APP_NAME}.app`)
      const base = `${APP_NAME}-${version}-mac-${arch}`
      const zip = path.join(stage, `${base}.zip`)
      exec('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip])
      const folder = path.join(stage, `dmg-${arch}`)
      mkdirSync(folder)
      exec('ditto', [app, path.join(folder, `${APP_NAME}.app`)])
      exec('ln', ['-s', '/Applications', path.join(folder, 'Applications')])
      const dmg = path.join(stage, `${base}.dmg`)
      exec('hdiutil', ['create', '-volname', `${APP_NAME} ${version}`, '-srcfolder', folder, '-fs', 'HFS+', '-format', 'UDZO', '-ov', dmg])
      return [zip, dmg].map((f) => ({ name: path.basename(f), size: statSync(f).size }))
    },
  }
}

/** Every .lproj outside KEEP_LPROJ, wherever it is in the bundle (app Resources and the Electron Framework's). */
export async function trimLproj(app, keep = KEEP_LPROJ) {
  // Recursive readdir does not follow the framework's symlinked folders, so each real folder is seen once.
  const extra = readdirSync(app, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory() && e.name.endsWith('.lproj') && !keep.includes(e.name))
  for (const e of extra) await rm(path.join(e.parentPath, e.name), { recursive: true, force: true })
  return extra.length
}

/** The notices writeNotices put next to the bundle also go inside it, so they stay with the app once it is in Applications. */
export function copyNotices(made, resources) {
  for (const e of readdirSync(made, { withFileTypes: true })) if (e.isFile() && e.name !== 'version') cpSync(path.join(made, e.name), path.join(resources, e.name))
}

/** Sign after every change to the bundle: the native modules first, then the whole app. Ad-hoc (`-`) needs no certificate. */
export function sign(app, identity, exec) {
  const base = ['--force', '--sign', identity, ...(identity === '-' ? [] : ['--timestamp'])]
  // A Developer ID build runs with the hardened runtime, which V8 needs JIT entitlements for.
  const runtime = identity === '-' ? [] : ['--options', 'runtime', '--entitlements', path.resolve('electron/entitlements.mac.plist')]
  const unpacked = path.join(app, 'Contents', 'Resources', 'app.asar.unpacked')
  const natives = readdirSync(unpacked, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.node'))
  for (const e of natives) exec('codesign', [...base, path.join(e.parentPath, e.name)])
  exec('codesign', [...base, ...runtime, '--deep', app])
}
