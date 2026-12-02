// Build src/assets/artists/similar.json.gz: for each pre-fetched artist (data/raw/artists/top.jsonl),
// its 24 most similar pre-fetched artists by three methods:
//   tag: style/look general-tag profile from the CC0 isek-ai/danbooru-tags-2024 parquet (data/raw/posts-2024)
//   img: CLIP ViT-B/32 q8 embedding of 4 sfw thumbnails, centered on the all-artist mean
//   mix: sum of the two ranks
//
// Setup (once): cd data/raw/clip && npm i @huggingface/transformers@3   (kept out of package.json)
// Usage:
//   node scripts/build-artist-similar.mjs               fetch missing thumbnails (~2 h for all), then build
//   node scripts/build-artist-similar.mjs --fetch-only  only download thumbnails (resumable)
//   node scripts/build-artist-similar.mjs --skip-fetch  build from the thumbnails already on disk
// Caches (data/raw, not in git): artists/thumbs/*.jpg, artists/similar-cache/{tags.json,emb.json}.
// Delete a cache file to recompute that part.
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { createRequire } from 'module'
import { fileURLToPath, pathToFileURL } from 'url'
import { asyncBufferFromFile, parquetReadObjects } from 'hyparquet'
import { compressors } from 'hyparquet-compressors'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RAW = path.join(ROOT, 'data/raw')
const ASSETS = path.join(ROOT, 'src/assets/artists')
const THUMBS = path.join(RAW, 'artists/thumbs')
const CACHE = path.join(RAW, 'artists/similar-cache')
const POSTS = path.join(RAW, 'posts-2024')
const CLIP_DIR = path.join(RAW, 'clip')
const OUT = path.join(ASSETS, 'similar.json.gz')

const TOP_K = 24
const PER_ARTIST_IMAGES = 4
const MIN_TAG_POSTS = 20
const FETCH_WORKERS = 2
const FETCH_GAP_MS = 900

const args = new Set(process.argv.slice(2))
const skipFetch = args.has('--skip-fetch')
const fetchOnly = args.has('--fetch-only')

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const UA = `Tincture/${version}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

// ---- artists ----
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ASSETS, f))).toString())
const list = gz('list.json.gz')
const names = list.names.split('\n')
const listIdx = new Map(names.map((n, i) => [n, i]))
const top = fs
  .readFileSync(path.join(RAW, 'artists/top.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .map((r) => ({ name: r.tag.replace(/_/g, ' '), sfw: r.posts?.sfw ?? [] }))
  .filter((r) => listIdx.has(r.name))
const artists = top.map((r) => r.name)
const aIdx = new Map(artists.map((n, i) => [n, i]))
const A = artists.length
log('artists', A)

// First 4 still-image sfw posts; the 360x360 thumbnail is always a jpg.
const jobs = top.map((r) => r.sfw.filter((p) => /^(jpg|jpeg|png|webp)$/.test(p[2])).slice(0, PER_ARTIST_IMAGES).map((p) => p[1]))
const thumbPath = (md5) => path.join(THUMBS, `${md5}.jpg`)

// ---- 1. thumbnails ----
async function fetchThumbs() {
  fs.mkdirSync(THUMBS, { recursive: true })
  const failFile = path.join(THUMBS, 'failed.txt') // md5s that returned 4xx; not retried
  const failed = new Set(fs.existsSync(failFile) ? fs.readFileSync(failFile, 'utf8').split('\n').filter(Boolean) : [])
  const todo = [...new Set(jobs.flat())].filter((m) => !failed.has(m) && !fs.existsSync(thumbPath(m)))
  log('thumbnails to fetch', todo.length)
  let k = 0, ok = 0, bad = 0, err = 0
  const headers = { 'User-Agent': UA, Referer: 'https://danbooru.donmai.us/' }
  async function worker() {
    while (k < todo.length) {
      const m = todo[k++]
      try {
        const r = await fetch(`https://cdn.donmai.us/360x360/${m.slice(0, 2)}/${m.slice(2, 4)}/${m}.jpg`, { headers })
        if (r.ok) {
          const tmp = thumbPath(m) + '.part'
          fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()))
          fs.renameSync(tmp, thumbPath(m))
          ok++
        } else if (r.status >= 400 && r.status < 500 && r.status !== 429) {
          fs.appendFileSync(failFile, m + '\n')
          bad++
        } else {
          err++
          if (r.status === 429) await sleep(30_000)
        }
      } catch {
        err++
      }
      await sleep(FETCH_GAP_MS)
      if (k % 500 === 0) log(`fetched ${k}/${todo.length} ok ${ok} 4xx ${bad} error ${err}`)
    }
  }
  await Promise.all(Array.from({ length: FETCH_WORKERS }, worker))
  log(`fetch done ok ${ok} 4xx ${bad} error ${err} (rerun to retry errors)`)
}

// ---- 2. tag profiles ----
const NOISE = /(username|logo|watermark|signature|artist_name|twitter|patreon|web_address|dated|copyright|commentary|text|english|japanese|translat|speech_bubble|^simple_background$|^white_background$)/
async function tagProfiles() {
  const file = path.join(CACHE, 'tags.json')
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  const { kinds } = gz('topic-meta.json.gz')
  const keep = new Map() // parquet tag (spaces) -> underscore tag, style/look only
  const prof = artists.map(() => ({ n: 0, c: {} }))
  const has = (l, t) => (', ' + l + ', ').includes(', ' + t + ', ')
  const SKIP_EXT = new Set(['mp4', 'webm', 'zip', 'swf', 'gif'])
  for (const f of fs.readdirSync(POSTS).filter((f) => f.endsWith('.parquet')).sort()) {
    const rows = await parquetReadObjects({ file: await asyncBufferFromFile(path.join(POSTS, f)), columns: ['rating', 'is_deleted', 'file_ext', 'general', 'meta', 'artist'], compressors })
    for (const r of rows) {
      if (!r.artist || r.is_deleted || !(r.rating === 'g' || r.rating === 's')) continue
      const g = String(r.general ?? ''), m = String(r.meta ?? '')
      if (SKIP_EXT.has(String(r.file_ext)) || has(m, 'animated') || has(g, 'comic') || has(m, 'comic') || has(g, '4koma') || has(g, '3d')) continue
      let tags = null
      for (const a of String(r.artist).split(', ')) {
        const i = aIdx.get(a)
        if (i === undefined) continue
        if (!tags) {
          tags = []
          for (const t of g.split(', ')) {
            if (!t) continue
            let u = keep.get(t)
            if (u === undefined) {
              const us = t.replace(/ /g, '_')
              u = (kinds[us] === 'style' || kinds[us] === 'look') && !NOISE.test(us) ? us : null
              keep.set(t, u)
            }
            if (u) tags.push(u)
          }
        }
        const p = prof[i]
        p.n++
        for (const t of tags) p.c[t] = (p.c[t] || 0) + 1
      }
    }
    log('parquet', f)
  }
  fs.mkdirSync(CACHE, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(prof))
  return prof
}

function tagVectors(prof) {
  const ok = prof.map((p) => p.n >= MIN_TAG_POSTS)
  const N = ok.filter(Boolean).length
  const df = new Map()
  prof.forEach((p, i) => { if (ok[i]) for (const [t, c] of Object.entries(p.c)) if (c / p.n >= 0.02) df.set(t, (df.get(t) || 0) + 1) })
  return prof.map((p, i) => {
    if (!ok[i]) return null
    const v = new Map()
    for (const [t, c] of Object.entries(p.c)) {
      const share = c / p.n
      if (share < 0.01) continue
      const w = share * Math.log(N / (df.get(t) || 1))
      if (w > 0) v.set(t, w)
    }
    const s = Math.sqrt([...v.values()].reduce((a, x) => a + x * x, 0))
    if (!s) return null
    for (const [t, x] of v) v.set(t, x / s)
    return v
  })
}

// ---- 3. image embeddings ----
async function embeddings() {
  const file = path.join(CACHE, 'emb.json')
  const cache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  const todo = [...new Set(jobs.flat())].filter((m) => !cache[m] && fs.existsSync(thumbPath(m)))
  if (todo.length) {
    const req = createRequire(path.join(CLIP_DIR, 'package.json'))
    let tf
    try {
      const mod = await import(pathToFileURL(req.resolve('@huggingface/transformers')).href)
      tf = mod.env ? mod : mod.default // resolve() picks the CommonJS build
    } catch {
      console.error('Missing @huggingface/transformers. Run: cd data/raw/clip && npm i @huggingface/transformers@3')
      process.exit(1)
    }
    const { CLIPVisionModelWithProjection, AutoProcessor, RawImage, env } = tf
    env.cacheDir = path.join(CLIP_DIR, 'models')
    const id = 'Xenova/clip-vit-base-patch32'
    const proc = await AutoProcessor.from_pretrained(id)
    const model = await CLIPVisionModelWithProjection.from_pretrained(id, { dtype: 'q8' })
    log('embedding', todo.length)
    let n = 0
    for (const m of todo) {
      try {
        const { image_embeds } = await model(await proc(await RawImage.read(thumbPath(m))))
        cache[m] = Buffer.from(new Float32Array(image_embeds.data).buffer).toString('base64')
      } catch { /* unreadable thumbnail: skip */ }
      if (++n % 1000 === 0) { log('embedded', n); fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, JSON.stringify(cache)) }
    }
    fs.mkdirSync(CACHE, { recursive: true })
    fs.writeFileSync(file, JSON.stringify(cache))
  }
  const D = 512
  const vec = (b64) => { const b = Buffer.from(b64, 'base64'); const v = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); const s = Math.hypot(...v); return v.map((x) => x / s) }
  // per-artist mean of its images, then subtract the mean over all artists
  const per = jobs.map((md5s) => {
    const vs = md5s.filter((m) => cache[m]).map((m) => vec(cache[m]))
    if (!vs.length) return null
    const a = new Float32Array(D)
    for (const v of vs) for (let i = 0; i < D; i++) a[i] += v[i] / vs.length
    return a
  })
  const mean = new Float32Array(D)
  const have = per.filter(Boolean)
  for (const a of have) for (let i = 0; i < D; i++) mean[i] += a[i] / have.length
  return per.map((a) => {
    if (!a) return null
    const c = a.map((x, i) => x - mean[i])
    const s = Math.hypot(...c)
    return c.map((x) => x / s)
  })
}

// ---- 4. rank ----
function rankAll(score, valid) {
  // returns for each query i (valid) the candidate indices sorted by score desc, excluding i and invalid ones
  return artists.map((_, i) => {
    if (!valid[i]) return null
    const s = score(i)
    const c = []
    for (let j = 0; j < A; j++) if (j !== i && valid[j]) c.push(j)
    return c.sort((a, b) => s[b] - s[a] || a - b)
  })
}

async function build() {
  const prof = await tagProfiles()
  const tv = tagVectors(prof)
  log('tag profiles', tv.filter(Boolean).length)
  const iv = await embeddings()
  log('image profiles', iv.filter(Boolean).length)

  // sparse tag cosine via inverted index
  const post = new Map()
  tv.forEach((v, j) => { if (v) for (const [t, w] of v) { let l = post.get(t); if (!l) post.set(t, (l = [])); l.push([j, w]) } })
  const tagScore = (i) => { const s = new Float64Array(A); for (const [t, w] of tv[i]) for (const [j, x] of post.get(t)) s[j] += w * x; return s }
  const imgScore = (i) => { const s = new Float64Array(A); const q = iv[i]; for (let j = 0; j < A; j++) if (iv[j]) { let d = 0; const v = iv[j]; for (let k = 0; k < q.length; k++) d += q[k] * v[k]; s[j] = d } return s }
  const tagRank = rankAll(tagScore, tv.map(Boolean))
  log('tag ranked')
  const imgRank = rankAll(imgScore, iv.map(Boolean))
  log('img ranked')

  const both = artists.map((_, i) => !!(tv[i] && iv[i]))
  const mixRank = artists.map((_, i) => {
    if (!both[i]) return tagRank[i] ?? imgRank[i]
    const pos = new Map()
    tagRank[i].forEach((j, r) => { if (both[j]) pos.set(j, [r, 0]) })
    imgRank[i].forEach((j, r) => { const p = pos.get(j); if (p) p[1] = r })
    return [...pos].sort((a, b) => a[1][0] + a[1][1] - (b[1][0] + b[1][1]) || a[1][0] - b[1][0]).map(([j]) => j)
  })

  const q = [], by = { mix: [], tag: [], img: [] }
  const toList = (r) => (r ? r.slice(0, TOP_K).map((j) => listIdx.get(artists[j])) : [])
  artists.forEach((n, i) => {
    if (!tagRank[i] && !imgRank[i]) return
    q.push(listIdx.get(n))
    by.mix.push(toList(mixRank[i]))
    by.tag.push(toList(tagRank[i]))
    by.img.push(toList(imgRank[i]))
  })
  const buf = zlib.gzipSync(JSON.stringify({ v: 1, q, by }), { level: 9 })
  fs.writeFileSync(OUT, buf)
  log(`wrote ${path.relative(ROOT, OUT)}: ${q.length} artists, ${(buf.length / 1024).toFixed(0)} KB`)

  const probe = 'misaki kurehito'
  const pi = q.indexOf(listIdx.get(probe))
  if (pi >= 0) for (const k of ['mix', 'tag', 'img']) log(probe, k, by[k][pi].slice(0, 8).map((j) => names[j]).join(' | '))
}

if (!skipFetch) await fetchThumbs()
if (!fetchOnly) await build()
