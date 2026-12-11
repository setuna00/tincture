// Desktop release: `npm run release` builds the Windows portable zip; `-- --dir` stops at the unpacked folder.
// `--linux` builds the AppImage, deb and rpm and must run on Linux; `--mac [--arch arm64|x64]` builds one macOS zip + dmg and must run on a Mac.
// Ship our LICENSE and THIRD_PARTY_NOTICES.md alongside LICENSE.electron.txt and LICENSES.chromium.html to retain redistribution notices.
// LICENSES.npm.txt covers renderer, Worker and main bundles, plus copied SQLite and inlined CSS packages.
import { cpSync, mkdirSync } from 'node:fs'
import { mkdtempDisposable } from 'node:fs/promises'
import path from 'node:path'
import { packager } from '@electron/packager'
import { flipFuses } from '@electron/fuses'
import { publishRelease } from './lib/publish-release.mjs'
import { appInfo, buildMain, buildRenderer, copySqlite, dirSize, FUSES, licenseCollector, trimLocales, writeAppPackageJson, writeNotices } from './lib/release-common.mjs'
import { linux } from './lib/release-linux.mjs'
import { mac } from './lib/release-mac.mjs'
import { win } from './lib/release-win.mjs'

const target = process.argv.includes('--mac') ? 'mac' : process.argv.includes('--linux') ? 'linux' : 'win'
if (target === 'linux' && process.platform !== 'linux') {
  console.error('--linux：请在 Linux 上运行（CI 或 Docker 容器）')
  process.exit(1)
}
// mac() reads --arch and throws when not run on macOS.
const platform = target === 'mac' ? mac() : target === 'linux' ? linux : win

const info = appInfo()
const { root, APP_NAME, version, electronVersion } = info
const dirOnly = process.argv.includes('--dir')

const out = path.resolve('release')
mkdirSync(out, { recursive: true })
await using stage = await mkdtempDisposable(path.join(out, '.tmp-'))
const appDir = path.join(stage.path, 'app')
mkdirSync(appDir)

const licenses = licenseCollector(root)
await buildRenderer({ root, outDir: path.join(appDir, 'www'), licenses })
await buildMain({ root, outDir: appDir, licenses })
cpSync('electron/preload.cjs', path.join(appDir, 'preload.cjs'))
platform.copyIcons(appDir)
writeAppPackageJson(appDir, info)
copySqlite(appDir, platform.sqlitePrebuild)

const npmLicenseText = licenses.text({ appName: APP_NAME, version })
const [made] = await packager({
  dir: appDir,
  out: stage.path,
  name: APP_NAME,
  executableName: APP_NAME,
  ...platform.packagerOptions(APP_NAME),
  electronVersion,
  appVersion: version,
  buildVersion: version,
  asar: { unpack: '**/*.node' },
  prune: false,
  overwrite: true,
  quiet: true,
})
await flipFuses(platform.executable(made, APP_NAME), FUSES)
writeNotices(made, npmLicenseText)
// The last changes to the package; macOS signs the bundle here, so nothing may touch it afterwards.
await (platform.finish ? platform.finish(made, info) : trimLocales(path.join(made, 'locales')))
console.log(`LICENSES.npm.txt  ${licenses.size} bundled packages + the copied / CSS ones`)
const artifacts = [path.basename(made)]
const sizes = [dirSize(made)]
// archive returns one file (Windows) or several (macOS: zip + dmg).
if (!dirOnly)
  for (const { name, size } of [platform.archive(stage.path, made, info)].flat()) {
    artifacts.push(name)
    sizes.push(size)
  }
await publishRelease(stage.path, artifacts)
artifacts.forEach((name, i) => console.log(`${path.join(out, name)}  ${(sizes[i] / 1024 / 1024).toFixed(0)} MB`))
