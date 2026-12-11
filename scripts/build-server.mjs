// Server build (Docker): the release renderer plus server/main.ts bundled into one server.mjs, served by `node server.mjs`.
// Output in dist-server/: www/, server.mjs, package.json, node_modules/better-sqlite3 (one Linux prebuild), LICENSE, THIRD_PARTY_NOTICES.md, LICENSES.npm.txt.
// `--arch x64|arm64` (or Docker's amd64|arm64) picks the SQLite prebuild; `--libc musl` picks the Alpine one. Defaults: this machine's arch, glibc.
import { mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'vite'
import { appInfo, buildRenderer, copySqlite, dirSize, licenseCollector, writeNotices } from './lib/release-common.mjs'

const ARCHES = { x64: 'x64', amd64: 'x64', arm64: 'arm64', aarch64: 'arm64' }

export function sqlitePrebuild(argv = process.argv.slice(2)) {
  const flag = (name) => {
    const at = argv.indexOf(`--${name}`)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const arch = ARCHES[flag('arch') ?? process.arch]
  if (!arch) throw new Error(`不支持的架构：${flag('arch') ?? process.arch}（只有 x64、arm64）`)
  const libc = flag('libc') ?? 'glibc'
  if (libc !== 'glibc' && libc !== 'musl') throw new Error(`不支持的 libc：${libc}`)
  return `${libc === 'musl' ? 'linuxmusl' : 'linux'}-${arch}.node`
}

/** server/main.ts as a single ESM file; better-sqlite3 stays outside because it loads a native binary. */
export function buildServer({ root, outDir, licenses }) {
  return build({
    root,
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      ssr: 'server/main.ts',
      outDir,
      emptyOutDir: false,
      target: 'node24',
      minify: false,
      rolldownOptions: { external: ['better-sqlite3'], output: { entryFileNames: 'server.mjs', format: 'esm', codeSplitting: false } },
    },
    ssr: { noExternal: true, external: ['better-sqlite3'] },
    plugins: [licenses.plugin()],
  })
}

if (import.meta.main) {
  const prebuild = sqlitePrebuild()
  const info = appInfo()
  const { root, APP_NAME, version } = info
  const out = path.resolve('dist-server')
  await rm(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  const licenses = licenseCollector(root)
  await buildRenderer({ root, outDir: path.join(out, 'www'), licenses })
  await buildServer({ root, outDir: out, licenses })
  writeFileSync(path.join(out, 'package.json'), `${JSON.stringify({ name: 'tincture-server', productName: APP_NAME, version, private: true, type: 'module', main: 'server.mjs' }, null, 2)}\n`)
  copySqlite(out, prebuild)
  writeNotices(out, licenses.text({ appName: APP_NAME, version }))
  console.log(`${out}  ${(dirSize(out) / 1024 / 1024).toFixed(1)} MB · ${prebuild} · ${licenses.size} bundled packages`)
}
