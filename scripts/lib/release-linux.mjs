// Linux-specific release pieces: PNG icons, linux-x64 SQLite prebuild, lowercase executable, and AppImage / deb / rpm.
// Run it on Linux (CI or a Docker container): AppImage cannot be built on Windows, and NTFS drops the executable bits packager sets.
// electron-builder only wraps the folder packager made (`--prepackaged`), so fuses, notices and locale trimming stay shared with Windows.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { dirSize } from './release-common.mjs'

export const EXECUTABLE = 'tincture'
/** Also the .desktop file name and Wayland app_id; electron/linux.ts DESKTOP_NAME must match. */
export const APP_ID = 'io.github.setuna00.tincture'
/** The public repository's author; the deb Maintainer and rpm Packager / Vendor come from it. */
const AUTHOR = { name: 'setuna00', email: '182264511+setuna00@users.noreply.github.com' }
const HOMEPAGE = 'https://github.com/setuna00/tincture'
const TARGETS = ['AppImage', 'deb', 'rpm']

export const linux = {
  sqlitePrebuild: 'linux-x64.node',
  /** The window and tray load PNGs from icons/ in the app folder (electron/icon.ts). */
  copyIcons(appDir) {
    cpSync('electron/icons', path.join(appDir, 'icons'), { recursive: true })
  },
  packagerOptions() {
    return { platform: 'linux', arch: 'x64', executableName: EXECUTABLE }
  },
  /** The file the fuses are flipped on. */
  executable: (made) => path.join(made, EXECUTABLE),
  /** A folder holding the AppImage, deb, rpm and SHA256SUMS; returns its name and total size. */
  archive(stage, made, info) {
    const name = `${info.APP_NAME}-${info.version}-linux-x64`
    const dir = path.join(stage, name)
    const work = path.join(stage, 'electron-builder')
    const config = path.join(stage, 'electron-builder.json')
    normalizeModes(made)
    writeFileSync(config, JSON.stringify(builderConfig(info, work), null, 2))
    const cli = path.join(path.dirname(createRequire(import.meta.url).resolve('electron-builder/package.json')), 'cli.js')
    const run = spawnSync(process.execPath, [cli, '--linux', ...TARGETS, '--x64', '--prepackaged', made, '--config', config, '--publish', 'never'], { stdio: 'inherit' })
    if (run.status !== 0) throw new Error(`electron-builder 失败（退出码 ${run.status ?? run.signal}）`)

    mkdirSync(dir)
    const packages = readdirSync(work).filter((f) => /\.(AppImage|deb|rpm)$/.test(f))
    if (packages.length !== TARGETS.length) throw new Error(`electron-builder 只出了 ${packages.join('、') || '0 个包'}`)
    for (const f of packages) renameSync(path.join(work, f), path.join(dir, f))
    const sums = packages.sort().map((f) => `${createHash('sha256').update(readFileSync(path.join(dir, f))).digest('hex')}  ${f}\n`)
    writeFileSync(path.join(dir, 'SHA256SUMS'), sums.join(''))
    return { name, size: dirSize(dir) }
  },
}

/**
 * The packages keep the folder's modes: mkdtemp leaves it 0700 (only root could start the installed app) and Electron's zip
 * marks its files world-writable. Directories and executables become 0755, other files 0644; the deb / rpm post-install
 * script sets chrome-sandbox itself.
 */
function normalizeModes(dir) {
  chmodSync(dir, 0o755)
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (e.isSymbolicLink()) continue
    const file = path.join(e.parentPath, e.name)
    chmodSync(file, e.isDirectory() || statSync(file).mode & 0o111 ? 0o755 : 0o644)
  }
}

/** electron-builder settings; `extraMetadata` only feeds the package metadata here, the prepackaged app.asar is not rewritten. */
function builderConfig({ APP_NAME, electronVersion }, output) {
  return {
    appId: APP_ID,
    productName: APP_NAME,
    electronVersion,
    extraMetadata: { desktopName: `${APP_ID}.desktop`, homepage: HOMEPAGE, author: AUTHOR },
    directories: { output },
    // The static AppImage runtime needs no libfuse2 and adds --no-sandbox itself only where user namespaces are blocked.
    toolsets: { appimage: '1.0.3' },
    linux: {
      executableName: EXECUTABLE,
      icon: path.resolve('electron/icons'),
      category: 'Graphics',
      synopsis: 'Prompt editor for NovelAI image generation',
      syncDesktopName: true,
    },
    appImage: { artifactName: '${productName}-${version}-${arch}.${ext}' },
    publish: null,
  }
}
