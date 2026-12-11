// Platform-independent release steps shared by the desktop packages (release.mjs) and the Docker server build.
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { FuseV1Options, FuseVersion } from '@electron/fuses'
import license from 'rollup-plugin-license'
import { build } from 'vite'
import { resolveLicenseTexts } from './license-texts.mjs'

export function appInfo(root = process.cwd()) {
  return {
    root,
    APP_NAME: readFileSync(path.join(root, 'server', 'config.ts'), 'utf8').match(/export const APP_NAME = '([^']+)'/)[1],
    version: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    electronVersion: JSON.parse(readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version,
  }
}

/** Collects the third-party packages Vite bundles; pass `plugin()` to every build, then call `text()` once they are done. */
export function licenseCollector(root = process.cwd()) {
  const bundled = new Map()
  const plugin = () => license({ thirdParty: { multipleVersions: true, output: (deps) => deps.forEach((d) => bundled.set(`${d.name}@${d.version}`, d)) } })
  return {
    plugin,
    get size() {
      return bundled.size
    },
    /** `extra` lists packages copied as files instead of bundled (better-sqlite3); CSS @import packages are always added. */
    text: ({ appName, version, extra = ['better-sqlite3'] }) => npmLicenses(root, bundled, appName, version, extra),
  }
}

/** Renderer bundle (page + Worker) into `outDir`. */
export function buildRenderer({ root, outDir, licenses }) {
  return build({ root, mode: 'release', logLevel: 'warn', plugins: [licenses.plugin()], worker: { plugins: () => [licenses.plugin()] }, build: { outDir, emptyOutDir: true } })
}

/** Electron main-process bundle as a single `main.mjs` in `outDir`. */
export function buildMain({ root, outDir, licenses }) {
  return build({
    root,
    configFile: false,
    logLevel: 'warn',
    build: {
      ssr: 'electron/main.ts',
      outDir,
      emptyOutDir: false,
      target: 'node24',
      minify: false,
      rolldownOptions: { external: ['electron', 'better-sqlite3'], output: { entryFileNames: 'main.mjs', format: 'esm', codeSplitting: false } },
    },
    ssr: { noExternal: true, external: ['electron', 'better-sqlite3'] },
    plugins: [licenses.plugin()],
  })
}

export function writeAppPackageJson(appDir, { APP_NAME, version }) {
  writeFileSync(path.join(appDir, 'package.json'), `${JSON.stringify({ name: 'prompt-editor', productName: APP_NAME, version, main: 'main.mjs', type: 'module' }, null, 2)}\n`)
}

/** better-sqlite3 13 ships N-API binaries usable by Electron without an ABI rebuild; copy only the one prebuild the target needs. */
export function copySqlite(appDir, prebuild) {
  const sqlite = path.join(appDir, 'node_modules', 'better-sqlite3')
  for (const f of ['package.json', 'LICENSE', 'lib', path.join('prebuilds', prebuild)]) cpSync(path.join('node_modules', 'better-sqlite3', f), path.join(sqlite, f), { recursive: true })
}

export const FUSES = {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
}

export const KEEP_LOCALES = ['zh-CN.pak', 'en-US.pak']

export async function trimLocales(dir, keep = KEEP_LOCALES) {
  for (const f of readdirSync(dir)) if (!keep.includes(f)) await rm(path.join(dir, f))
}

/** Our LICENSE, THIRD_PARTY_NOTICES.md and the npm attribution file; a LICENSE already there (Electron's) is kept as LICENSE.electron.txt. */
export function writeNotices(dir, npmLicenseText) {
  if (existsSync(path.join(dir, 'LICENSE'))) renameSync(path.join(dir, 'LICENSE'), path.join(dir, 'LICENSE.electron.txt'))
  cpSync('LICENSE', path.join(dir, 'LICENSE'))
  cpSync('THIRD_PARTY_NOTICES.md', path.join(dir, 'THIRD_PARTY_NOTICES.md'))
  writeFileSync(path.join(dir, 'LICENSES.npm.txt'), npmLicenseText)
}

export function dirSize(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .reduce((n, e) => n + readFileSync(path.join(e.parentPath, e.name)).length, 0)
}

/** Read license text directly for copied packages that the bundle license plugin cannot see. */
function packageInfo(name) {
  const dir = path.join('node_modules', name)
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f))
  return { ...JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')), licenseText: file ? readFileSync(path.join(dir, file), 'utf8') : null }
}

/** Inlined CSS imports are absent from bundle modules, so their packages need explicit license collection. */
function cssPackages() {
  return [...readFileSync('src/index.css', 'utf8').matchAll(/^@import\s+["']([^"'./][^"']*)["']/gm)].map(([, spec]) => spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'))
}

/** Preserve each package's license, NOTICE text and source URL in the release's attribution file. */
function npmLicenses(root, bundled, appName, version, copied) {
  const extra = new Set([...copied, ...cssPackages()])
  const deps = resolveLicenseTexts([...bundled.values(), ...[...extra].map(packageInfo).filter((p) => !bundled.has(`${p.name}@${p.version}`))], path.join(root, 'scripts', 'license-texts'))
  const url = (r) => (typeof r === 'string' ? r : r?.url)
  const blocks = deps
    .sort((a, b) => a.name.localeCompare(b.name, 'en') || String(a.version).localeCompare(String(b.version), 'en'))
    .map((d) =>
      [
        `${d.name} ${d.version}`,
        `License: ${d.license ?? 'not specified'}`,
        url(d.repository) || d.homepage ? `Source: ${url(d.repository) || d.homepage}` : null,
        '',
        d.licenseText.trim(),
        ...(d.noticeText ? ['', d.noticeText.trim()] : []),
      ]
        .filter((l) => l !== null)
        .join('\n'),
    )
  const rule = `\n\n${'-'.repeat(80)}\n\n`
  return `${appName} ${version} includes the following npm packages (${deps.length}), bundled into the app.${rule}${blocks.join(rule)}\n`
}
