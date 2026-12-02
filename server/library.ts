// images.tab_id stores document IDs; migrated open tabs retain their tab ID as the document ID.
// Publish files by temporary-file rename before committing records; keep soft-deleted images until restart so undo can restore them.
import Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { copyFile, link, readdir, readFile, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { contentKey } from '../src/lib/version-content.ts'
import { IMPORTED } from '../src/lib/gallery-ids.ts'

export interface ImageMeta {
  id: string
  /** The sentinel "imported" identifies images with no owning document. */
  tabId: string
  versionId?: string
  label?: string
  sourceId?: string
  batch: string
  index: number
  createdAt: number
  seed: number
  width: number
  height: number
  model: string
  mime: string
  size: number
}

interface ImageRow {
  id: string
  tab_id: string
  batch: string
  idx: number
  created_at: number
  seed: number
  width: number
  height: number
  model: string
  file: string
  mime: string
  size: number
  doc: string
  version_id: string | null
  version_n: number | null
  label: string | null
  source_id: string | null
}

export interface VersionMeta {
  id: string
  docId: string
  n: number
  kind: 'gen' | 'ai'
  createdAt: number
  aiRequest?: string
  aiCount?: number
}

interface VersionRow {
  id: string
  doc_id: string
  n: number
  kind: string
  created_at: number
  snapshot: string
  ai_request: string | null
  ai_count: number | null
}

export interface Counts {
  kv: number
  kvBytes: number
  images: number
  imageBytes: number
  assets: number
  assetBytes: number
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY, tab_id TEXT NOT NULL, batch TEXT NOT NULL, idx INTEGER NOT NULL, created_at INTEGER NOT NULL,
  seed INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, model TEXT NOT NULL,
  file TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, doc TEXT NOT NULL, deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS images_tab ON images (tab_id);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL,
  snapshot TEXT NOT NULL, ai_request TEXT, ai_count INTEGER, from_n INTEGER -- from_n 不再用
);
CREATE INDEX IF NOT EXISTS versions_doc ON versions (doc_id);
CREATE TABLE IF NOT EXISTS assets (key TEXT PRIMARY KEY, file TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, updated_at INTEGER NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chats_doc ON chats (doc_id);
`

export class LibraryLocked extends Error {
  readonly code = 'LIBRARY_LOCKED'
  constructor(dir: string) {
    super(`图库文件夹已被另一个窗口使用：${dir}`)
  }
}

/** IDs become filenames, so path separators and traversal characters must be rejected. */
export const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }
export const extOf = (mime: string) => EXT[mime] ?? 'bin'

const pad = (n: number) => String(n).padStart(2, '0')
const monthOf = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

/** Rename a temporary file atomically so an interrupted write cannot publish a partial image. */
async function writeAtomic(file: string, data: Uint8Array) {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(tmp, data)
    await rename(tmp, file)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

async function unlinkIfPresent(file: string) {
  try {
    await unlink(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Publish without replacing existing files. Volumes without hard links use an exclusive copy. */
async function publishStaged(source: string, dest: string) {
  try {
    await link(source, dest)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e
    await copyFile(source, dest, constants.COPYFILE_EXCL)
  }
}

/** Stage migration files separately and commit their records in one transaction so interrupted imports can restart safely. */
interface Staging {
  token: string
  dir: string
  images: { meta: ImageMeta; doc: string; tmp: string }[]
  assets: { key: string; mime: string; size: number; tmp: string }[]
  versions: Map<string, { meta: VersionMeta; snapshot: string }>
}

export class Library {
  readonly dir: string
  readonly db: Database.Database
  readonly writeId: string
  private staging: Staging | null = null
  private changingStage = false
  private warnedPaths = new Set<string>()

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
    const canonical = realpathSync.native(dir)
    // Hold an OS-backed exclusive lock for the library lifetime to prevent concurrent backends from overwriting data.
    this.db = new Database(path.join(dir, 'library.db'), { timeout: 0 })
    try {
      this.db.pragma('locking_mode = EXCLUSIVE')
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('synchronous = NORMAL')
      this.db.exec(SCHEMA)
      const cols = new Set((this.db.pragma('table_info(images)') as { name: string }[]).map((c) => c.name))
      if (!cols.has('version_id')) this.db.exec('ALTER TABLE images ADD COLUMN version_id TEXT')
      if (!cols.has('label')) this.db.exec('ALTER TABLE images ADD COLUMN label TEXT')
      if (!cols.has('source_id')) this.db.exec('ALTER TABLE images ADD COLUMN source_id TEXT')
      if (!cols.has('hash')) this.db.exec('ALTER TABLE images ADD COLUMN hash TEXT')
      this.db.exec('BEGIN EXCLUSIVE; COMMIT')
    } catch (e) {
      this.db.close()
      if ((e as { code?: string }).code === 'SQLITE_BUSY') throw new LibraryLocked(dir)
      throw e
    }
    let id = this.metaGet('id')
    if (!id) {
      id = randomUUID()
      this.metaSet('id', id)
    }
    this.writeId = createHash('sha256').update(JSON.stringify([id, process.platform === 'win32' ? canonical.toLowerCase() : canonical])).digest('hex')
  }

  close() {
    this.db.close()
  }

  async tidy() {
    this.versionOrphans()
    const gone = this.db.prepare('SELECT id FROM images WHERE deleted_at IS NOT NULL').all() as { id: string }[]
    for (const { id } of gone) await this.purge(id).catch((e) => console.warn('Could not purge deleted image:', id, e))
    await this.cleanStage().catch((e) => console.warn('Could not clean migration staging directory:', e))
  }

  private storagePath(folder: 'images' | 'assets', stored: string): string | null {
    const root = path.join(this.dir, folder)
    if (typeof stored === 'string' && !stored.includes('\0') && !path.isAbsolute(stored)) {
      const file = path.resolve(this.dir, stored)
      const rel = path.relative(root, file)
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        let current = this.dir
        const unsafe = [folder, ...rel.split(path.sep)].some((part) => {
          // Win32 strips trailing dots and spaces and interprets colons as stream names.
          if (process.platform === 'win32' && (/[. ]$/.test(part) || part.includes(':'))) return true
          current = path.join(current, part)
          return lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()
        })
        if (!unsafe) return file
      }
    }
    if (!this.warnedPaths.has(stored)) {
      this.warnedPaths.add(stored)
      console.warn('Ignoring unsafe library file path:', stored)
    }
    return null
  }

  private requireStoragePath(folder: 'images' | 'assets', rel: string) {
    const file = this.storagePath(folder, rel)
    if (!file) throw new Error('无效的图库文件路径')
    return file
  }

  metaGet(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value
  }
  metaSet(key: string, value: string) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  isEmpty(): boolean {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return n('SELECT COUNT(*) n FROM kv') + n('SELECT COUNT(*) n FROM images') + n('SELECT COUNT(*) n FROM assets') === 0
  }

  counts(): Counts {
    const kv = this.db.prepare('SELECT COUNT(*) n, COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) b FROM kv').get() as { n: number; b: number }
    const im = this.db.prepare('SELECT COUNT(*) n, COALESCE(SUM(size), 0) b FROM images WHERE deleted_at IS NULL').get() as { n: number; b: number }
    const as = this.db.prepare('SELECT COUNT(*) n, COALESCE(SUM(size), 0) b FROM assets').get() as { n: number; b: number }
    return { kv: kv.n, kvBytes: kv.b, images: im.n, imageBytes: im.b, assets: as.n, assetBytes: as.b }
  }

  kvAll(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const r of this.db.prepare('SELECT key, value FROM kv').all() as { key: string; value: string }[]) out[r.key] = r.value
    return out
  }

  kvGet(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value
  }

  kvApply(set: Record<string, string>, del: string[]) {
    const up = this.db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    const rm = this.db.prepare('DELETE FROM kv WHERE key = ?')
    const now = Date.now()
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(set)) up.run(k, v, now)
      for (const k of del) rm.run(k)
    })()
  }

  imageTabs(): string[] {
    return (this.db.prepare('SELECT DISTINCT tab_id FROM images WHERE deleted_at IS NULL').all() as { tab_id: string }[]).map((r) => r.tab_id)
  }

  imagesJson(tabId?: string): string {
    const sql = 'SELECT images.*, versions.n AS version_n FROM images LEFT JOIN versions ON versions.id = images.version_id WHERE images.deleted_at IS NULL'
    const rows = (tabId ? this.db.prepare(`${sql} AND images.tab_id = ?`).all(tabId) : this.db.prepare(sql).all()) as ImageRow[]
    return `[${rows.map((r) => `${JSON.stringify({ ...toMeta(r), ...(r.version_n !== null ? { version: r.version_n } : {}), ...(this.missing.has(r.id) ? { missing: true } : {}) }).slice(0, -1)},"doc":${r.doc}}`).join(',')}]`
  }

  private missing = new Set<string>()
  private checking: Promise<{ relinked: number; missing: number }> | null = null

  checkFiles() {
    return this.checking ??= this.scanFiles().finally(() => { this.checking = null })
  }

  /** Recover renamed files by hash; without a hash, require a unique size match and matching readable NAI seed to avoid attaching the wrong image. */
  private async scanFiles() {
    const root = path.join(this.dir, 'images')
    const files = new Set<string>()
    if (lstatSync(root, { throwIfNoEntry: false })?.isDirectory())
      for (const f of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!f.isFile() || f.name.endsWith('.tmp')) continue
        files.add(path.relative(this.dir, path.join(f.parentPath, f.name)).split(path.sep).join('/'))
      }
    const rows = this.db.prepare('SELECT id, file, size, mime, seed, hash, deleted_at FROM images').all() as { id: string; file: string; size: number; mime: string; seed: number; hash: string | null; deleted_at: number | null }[]
    const lost = rows.filter((r) => r.deleted_at === null && !files.has(r.file))
    let relinked = 0
    if (lost.length) {
      const known = new Set(rows.map((r) => r.file))
      const unknown: { rel: string; size: number }[] = []
      for (const rel of files) {
        if (known.has(rel)) continue
        try {
          const file = this.storagePath('images', rel)
          if (file) unknown.push({ rel, size: (await stat(file)).size })
        } catch {
          // A recovery candidate may have disappeared since readdir.
        }
      }
      const taken = new Set<string>()
      const hashes = new Map<string, string>()
      const hashOf = async (rel: string) => {
        let h = hashes.get(rel)
        if (!h) hashes.set(rel, (h = createHash('sha256').update(await readFile(this.requireStoragePath('images', rel))).digest('hex')))
        return h
      }
      const relink = this.db.prepare('UPDATE images SET file = ? WHERE id = ?')
      for (const r of lost) {
        if (!this.storagePath('images', r.file)) continue
        const same = unknown.filter((u) => !taken.has(u.rel) && u.size === r.size && u.rel.endsWith(`.${extOf(r.mime)}`))
        let hit: string | undefined
        if (r.hash) {
          for (const u of same) if ((await hashOf(u.rel)) === r.hash) hit = u.rel
        } else if (same.length === 1 && lost.filter((x) => !x.hash && x.size === r.size).length === 1) {
          const seed = r.mime === 'image/png' ? pngSeed(await readFile(this.requireStoragePath('images', same[0].rel))) : undefined
          if (seed === undefined || seed === r.seed) hit = same[0].rel
        }
        if (!hit) continue
        relink.run(hit, r.id)
        taken.add(hit)
        r.file = hit
        relinked++
      }
    }
    this.missing = new Set(lost.filter((r) => !files.has(r.file)).map((r) => r.id))
    return { relinked, missing: this.missing.size }
  }

  imageFile(id: string): { file: string; mime: string } | null {
    const r = this.db.prepare('SELECT file, mime FROM images WHERE id = ? AND deleted_at IS NULL').get(id) as { file: string; mime: string } | undefined
    const file = r && this.storagePath('images', r.file)
    return file && r ? { file, mime: r.mime } : null
  }

  private imagePath(meta: ImageMeta) {
    return path.posix.join('images', monthOf(meta.createdAt), `${meta.id}.${extOf(meta.mime)}`)
  }

  private insertImage(meta: ImageMeta, file: string, doc: string, hash: string | null = null) {
    this.db
      .prepare(
        `INSERT INTO images (id, tab_id, batch, idx, created_at, seed, width, height, model, file, mime, size, doc, deleted_at, version_id, label, source_id, hash)
         VALUES (@id, @tabId, @batch, @index, @createdAt, @seed, @width, @height, @model, @file, @mime, @size, @doc, NULL, @versionId, @label, @sourceId, @hash)
         ON CONFLICT (id) DO UPDATE SET tab_id = excluded.tab_id, batch = excluded.batch, idx = excluded.idx, created_at = excluded.created_at,
           seed = excluded.seed, width = excluded.width, height = excluded.height, model = excluded.model, file = excluded.file,
           mime = excluded.mime, size = excluded.size, doc = excluded.doc, deleted_at = NULL, version_id = excluded.version_id,
           label = excluded.label, source_id = excluded.source_id, hash = COALESCE(excluded.hash, images.hash)`,
      )
      .run({ ...meta, versionId: meta.versionId ?? null, label: meta.label ?? null, sourceId: meta.sourceId ?? null, file, doc, hash })
  }

  async addImage(meta: ImageMeta, doc: string, bytes: Uint8Array) {
    const rel = this.imagePath(meta)
    await writeAtomic(this.requireStoragePath('images', rel), bytes)
    this.insertImage({ ...meta, size: bytes.byteLength }, rel, doc, createHash('sha256').update(bytes).digest('hex'))
    this.missing.delete(meta.id)
  }

  softDelete(id: string) {
    this.db.prepare('UPDATE images SET deleted_at = ? WHERE id = ?').run(Date.now(), id)
  }
  restore(id: string): boolean {
    return this.db.prepare('UPDATE images SET deleted_at = NULL WHERE id = ?').run(id).changes > 0
  }
  async purge(id: string) {
    const r = this.db.prepare('SELECT file FROM images WHERE id = ?').get(id) as { file: string } | undefined
    if (!r) return
    const file = this.storagePath('images', r.file)
    if (file) await unlinkIfPresent(file)
    this.db.prepare('DELETE FROM images WHERE id = ? AND file = ?').run(id, r.file)
  }

  chatsJson(docId: string): string {
    const rows = this.db.prepare('SELECT data FROM chats WHERE doc_id = ? ORDER BY updated_at DESC').all(docId) as { data: string }[]
    return `[${rows.map((r) => r.data).join(',')}]`
  }

  putChat(id: string, docId: string, updatedAt: number, data: string) {
    this.db
      .prepare('INSERT INTO chats (id, doc_id, updated_at, data) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET doc_id = excluded.doc_id, updated_at = excluded.updated_at, data = excluded.data')
      .run(id, docId, updatedAt, data)
  }

  versionsJson(docId: string): string {
    const rows = this.db.prepare('SELECT * FROM versions WHERE doc_id = ? ORDER BY n').all(docId) as VersionRow[]
    return `[${rows.map((r) => `${JSON.stringify(toVersion(r)).slice(0, -1)},"snapshot":${r.snapshot}}`).join(',')}]`
  }

  addVersion(v: VersionMeta, snapshot: string) {
    this.db
      .prepare(
        `INSERT INTO versions (id, doc_id, n, kind, created_at, snapshot, ai_request, ai_count)
         VALUES (@id, @docId, @n, @kind, @createdAt, @snapshot, @aiRequest, @aiCount)
         ON CONFLICT (id) DO UPDATE SET doc_id = excluded.doc_id, n = excluded.n, kind = excluded.kind, created_at = excluded.created_at,
           snapshot = excluded.snapshot, ai_request = excluded.ai_request, ai_count = excluded.ai_count`,
      )
      .run({ id: v.id, docId: v.docId, n: v.n, kind: v.kind, createdAt: v.createdAt, snapshot, aiRequest: v.aiRequest ?? null, aiCount: v.aiCount ?? null })
  }

  versionOrphans() {
    const rows = this.db
      .prepare('SELECT id, tab_id, batch, created_at, doc FROM images WHERE version_id IS NULL AND label IS NULL AND tab_id != ? ORDER BY tab_id, created_at, batch, idx')
      .all(IMPORTED) as Pick<ImageRow, 'id' | 'tab_id' | 'batch' | 'created_at' | 'doc'>[]
    if (!rows.length) return
    const existing = this.db.prepare('SELECT id, n, snapshot FROM versions WHERE doc_id = ?')
    const assign = this.db.prepare('UPDATE images SET version_id = ? WHERE id = ?')
    this.db.transaction(() => {
      let doc = ''
      let batch = ''
      let byKey = new Map<string, string>()
      let max = 0
      let cur = ''
      for (const r of rows) {
        if (r.tab_id !== doc) {
          doc = r.tab_id
          batch = ''
          const list = existing.all(doc) as { id: string; n: number; snapshot: string }[]
          byKey = new Map(list.map((v) => [versionKey(v.snapshot), v.id]))
          max = Math.max(0, ...list.map((v) => v.n))
        }
        if (r.batch !== batch) {
          batch = r.batch
          const key = versionKey(r.doc)
          const hit = byKey.get(key)
          if (hit) cur = hit
          else {
            cur = `ver_${randomUUID().replace(/-/g, '').slice(0, 10)}`
            this.addVersion({ id: cur, docId: doc, n: ++max, kind: 'gen', createdAt: r.created_at }, r.doc)
            byKey.set(key, cur)
          }
        }
        assign.run(cur, r.id)
      }
    })()
  }

  assetKeys(prefix: string): string[] {
    return (this.db.prepare("SELECT key FROM assets WHERE substr(key, 1, length(?)) = ?").all(prefix, prefix) as { key: string }[]).map((r) => r.key)
  }

  assetFile(key: string): { file: string; mime: string } | null {
    const r = this.db.prepare('SELECT file, mime FROM assets WHERE key = ?').get(key) as { file: string; mime: string } | undefined
    const file = r && this.storagePath('assets', r.file)
    return file && r ? { file, mime: r.mime } : null
  }

  private insertAsset(key: string, file: string, mime: string, size: number) {
    this.db
      .prepare('INSERT INTO assets (key, file, mime, size, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET file = excluded.file, mime = excluded.mime, size = excluded.size')
      .run(key, file, mime, size, Date.now())
  }

  async putAsset(key: string, mime: string, bytes: Uint8Array) {
    const old = this.assetFile(key)
    const rel = path.posix.join('assets', `${randomUUID()}.${extOf(mime)}`)
    await writeAtomic(this.requireStoragePath('assets', rel), bytes)
    this.insertAsset(key, rel, mime, bytes.byteLength)
    if (old) await unlink(old.file).catch(() => {})
  }

  async delAsset(key: string) {
    const r = this.db.prepare('SELECT file FROM assets WHERE key = ?').get(key) as { file: string } | undefined
    if (!r) return
    const file = this.storagePath('assets', r.file)
    if (file) await unlinkIfPresent(file)
    this.db.prepare('DELETE FROM assets WHERE key = ? AND file = ?').run(key, r.file)
  }

  private async cleanStage() {
    const name = this.metaGet('migrationStage')
    if (!name || !/^\.migrating[/-][0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name)) return
    const root = path.join(this.dir, '.migrating')
    const nested = name.startsWith('.migrating/')
    if (!nested || lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      await rm(path.join(this.dir, name), { recursive: true, force: true })
      if (nested) await rmdir(root).catch(() => {}) // Preserve unrelated entries added during migration.
    }
    this.db.prepare('DELETE FROM meta WHERE key = ? AND value = ?').run('migrationStage', name)
  }

  async beginMigration(): Promise<string> {
    if (!this.isEmpty()) throw Object.assign(new Error('图库文件夹不是空的'), { statusCode: 409 })
    if (this.changingStage) throw Object.assign(new Error('迁移进行中'), { statusCode: 409 })
    this.changingStage = true
    this.staging = null
    try {
      await this.cleanStage()
      const token = randomUUID()
      let name = `.migrating/${token}`
      try {
        mkdirSync(path.join(this.dir, '.migrating'))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        name = `.migrating-${token}`
      }
      const dir = path.join(this.dir, name)
      mkdirSync(dir)
      this.metaSet('migrationStage', name)
      this.staging = { token, dir, images: [], assets: [], versions: new Map() }
      return token
    } finally {
      this.changingStage = false
    }
  }

  private stage(token: string): Staging {
    if (this.staging?.token !== token) throw Object.assign(new Error('迁移已失效'), { statusCode: 404 })
    return this.staging
  }

  async stageImage(token: string, meta: ImageMeta, doc: string, bytes: Uint8Array) {
    const s = this.stage(token)
    const tmp = path.join(s.dir, `i-${s.images.length}`)
    await writeFile(tmp, bytes)
    s.images.push({ meta: { ...meta, size: bytes.byteLength }, doc, tmp })
  }

  async stageAsset(token: string, key: string, mime: string, bytes: Uint8Array) {
    const s = this.stage(token)
    const tmp = path.join(s.dir, `a-${s.assets.length}`)
    await writeFile(tmp, bytes)
    s.assets.push({ key, mime, size: bytes.byteLength, tmp })
  }

  stageVersion(token: string, meta: VersionMeta, snapshot: string) {
    this.stage(token).versions.set(meta.id, { meta, snapshot })
  }

  /** Validate staged counts and byte totals before moving files and committing records; reject incomplete migrations. */
  async commitMigration(token: string, kv: Record<string, string>, expect: Pick<Counts, 'images' | 'imageBytes' | 'assets' | 'assetBytes'> & { versions?: number }) {
    const s = this.stage(token)
    this.staging = null
    this.changingStage = true
    const moved: { folder: 'images' | 'assets'; rel: string }[] = []
    let committed = false
    try {
      const imageBytes = s.images.reduce((a, x) => a + x.meta.size, 0)
      const assetBytes = s.assets.reduce((a, x) => a + x.size, 0)
      if (s.versions.size !== (expect.versions ?? 0)) throw new Error('暂存的版本数对不上')
      if (new Set(s.images.map((i) => i.meta.id)).size !== s.images.length) throw new Error('迁移图片 ID 重复')
      if (s.images.length !== expect.images || imageBytes !== expect.imageBytes || s.assets.length !== expect.assets || assetBytes !== expect.assetBytes)
        throw new Error(`暂存的和发来的对不上：图 ${s.images.length}/${expect.images} 张 ${imageBytes}/${expect.imageBytes} 字节，配图 ${s.assets.length}/${expect.assets} 张 ${assetBytes}/${expect.assetBytes} 字节`)
      for (const x of [...s.images.map((i) => ({ tmp: i.tmp, size: i.meta.size })), ...s.assets]) {
        if ((await stat(x.tmp)).size !== x.size) throw new Error('暂存文件大小不对')
      }
      const images = s.images.map((i) => ({ ...i, rel: this.imagePath(i.meta) }))
      const assets = s.assets.map((a) => ({ ...a, rel: path.posix.join('assets', `${randomUUID()}.${extOf(a.mime)}`) }))
      for (const x of [...images, ...assets]) {
        const folder = 'meta' in x ? 'images' : 'assets'
        let to = this.requireStoragePath(folder, x.rel)
        mkdirSync(path.dirname(to), { recursive: true })
        try {
          await publishStaged(x.tmp, to)
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
          x.rel = path.posix.join(path.posix.dirname(x.rel), `${randomUUID()}${path.extname(x.rel)}`)
          to = this.requireStoragePath(folder, x.rel)
          await publishStaged(x.tmp, to)
        }
        moved.push({ folder, rel: x.rel })
        await unlink(x.tmp)
      }
      this.db.transaction(() => {
        if (!this.isEmpty()) throw new Error('图库文件夹不是空的')
        this.kvApply(kv, [])
        for (const i of images) this.insertImage(i.meta, i.rel, i.doc)
        for (const a of assets) this.insertAsset(a.key, a.rel, a.mime, a.size)
        const existingVersion = this.db.prepare('SELECT 1 FROM versions WHERE id = ?')
        for (const v of s.versions.values()) {
          if (existingVersion.get(v.meta.id)) throw new Error('迁移的版本 ID 已存在')
          this.addVersion(v.meta, v.snapshot)
        }
        this.versionOrphans()
        this.metaSet('migratedAt', String(Date.now()))
      })()
      committed = true
      return { ...this.counts(), ...(expect.versions === undefined ? {} : { versions: s.versions.size }) }
    } catch (e) {
      if (!committed) {
        for (const { folder, rel } of moved) {
          const file = this.storagePath(folder, rel)
          if (file && !this.db.prepare(`SELECT 1 FROM ${folder} WHERE file = ?`).get(rel)) await unlink(file).catch(() => {})
        }
      }
      throw e
    } finally {
      await this.cleanStage().catch((e) => console.warn('Could not clean migration staging directory:', e))
      this.changingStage = false
    }
  }

  static async wipe(dir: string) {
    if (!existsSync(dir)) return
    for (const name of await readdir(dir)) {
      if (name === 'library.db' || name.startsWith('library.db-') || name === 'images' || name === 'assets' || name === '.migrating')
        await rm(path.join(dir, name), { recursive: true, force: true })
    }
  }
}

/** NAI stores the seed in the JSON of the PNG tEXt chunk named "Comment". */
export function pngSeed(buf: Uint8Array): number | undefined {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (buf.length < 8 || sig.some((b, i) => buf[i] !== b)) return undefined
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const dec = new TextDecoder('latin1')
  for (let at = 8; at + 8 <= buf.length; ) {
    const len = view.getUint32(at)
    const type = dec.decode(buf.subarray(at + 4, at + 8))
    if (type === 'IEND' || at + 12 + len > buf.length) break
    if (type === 'tEXt') {
      const body = buf.subarray(at + 8, at + 8 + len)
      const nul = body.indexOf(0)
      if (nul > 0 && dec.decode(body.subarray(0, nul)) === 'Comment') {
        try {
          const seed = (JSON.parse(new TextDecoder().decode(body.subarray(nul + 1))) as { seed?: unknown }).seed
          return typeof seed === 'number' ? seed : undefined
        } catch {
          return undefined
        }
      }
    }
    at += 12 + len
  }
  return undefined
}

function toMeta(r: ImageRow): ImageMeta {
  return {
    id: r.id,
    tabId: r.tab_id,
    ...(r.version_id ? { versionId: r.version_id } : {}),
    ...(r.label ? { label: r.label } : {}),
    ...(r.source_id ? { sourceId: r.source_id } : {}),
    batch: r.batch,
    index: r.idx,
    createdAt: r.created_at,
    seed: r.seed,
    width: r.width,
    height: r.height,
    model: r.model,
    mime: r.mime,
    size: r.size,
  }
}

function toVersion(r: VersionRow): VersionMeta {
  return {
    id: r.id,
    docId: r.doc_id,
    n: r.n,
    kind: r.kind === 'ai' ? 'ai' : 'gen',
    createdAt: r.created_at,
    ...(r.ai_request !== null ? { aiRequest: r.ai_request } : {}),
    ...(r.ai_count !== null ? { aiCount: r.ai_count } : {}),
  }
}

export function versionKey(snapshot: string): string {
  let d: Parameters<typeof contentKey>[0]
  try {
    d = JSON.parse(snapshot) as typeof d
  } catch {
    return snapshot
  }
  return contentKey(d)
}
