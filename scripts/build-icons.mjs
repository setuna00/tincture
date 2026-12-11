// GDI+ and older ICO loaders misread small PNG entries, so sizes below 256 use BMP; 256 uses PNG.
// Other platforms load PNGs (electron/icons/<n>x<n>.png): Linux's nativeImage cannot read ICO.
// macOS: electron/icon.icns for the bundle (Dock / Finder) and electron/trayTemplate.png + @2x for the menu bar.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const src = (n) => `assets/logo/${n === 16 ? 'tincture-16' : n === 24 ? 'tincture-24' : n <= 48 ? 'tincture-32' : 'tincture'}.svg`
const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngSizes = [512, 256, 128, 64, 48, 32, 16]

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 600, height: 600 } })
const png = {}
const rgba = {}
for (const n of [...new Set([...sizes, ...pngSizes])]) {
  const svg = readFileSync(src(n), 'utf8').replace('<svg ', `<svg width="${n}" height="${n}" `)
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`)
  png[n] = await page.locator('svg').screenshot({ omitBackground: true })
  rgba[n] = Buffer.from(
    await page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(0, 0, img.width, img.height).data]
    }, `data:image/png;base64,${png[n].toString('base64')}`),
  )
}

// macOS icons follow Apple's grid: the tile is 824 of 1024 (about 80%), leaving the margin other Mac icons have.
const macSizes = [16, 32, 64, 128, 256, 512, 1024]
const gridSvg = (n) => {
  const [file, x, w] = n <= 64 ? ['tincture-32', 0, 32] : ['tincture', 8, 240]
  const box = (w * 1024) / 824
  const o = x - (box - w) / 2
  return readFileSync(`assets/logo/${file}.svg`, 'utf8').replace(/viewBox="[^"]*"/, `viewBox="${o} ${o} ${box} ${box}"`)
}
// Menu-bar template: the ink alone in black on transparent; macOS recolors it for the menu bar.
const templateSvg = (n) => readFileSync(src(n), 'utf8').replace(/<g fill="#ECCB61">[\s\S]*?<\/g>|<rect [^>]*fill="#ECCB61"\/>/g, '').replaceAll('#282109', '#000')
const macPage = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1100, height: 1100 } })
const shot = async (svg, n) => {
  await macPage.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg.replace('<svg ', `<svg width="${n}" height="${n}" `)}`)
  return macPage.locator('svg').screenshot({ omitBackground: true })
}
const macPng = {}
for (const n of macSizes) macPng[n] = await shot(gridSvg(n), n)
const tray = { 16: await shot(templateSvg(16), 16), 32: await shot(templateSvg(32), 32) }
await browser.close()

/** ICO BMP entries double the header height and store bottom-up BGRA followed by a 1-bit AND mask; loaders require this layout. */
function bmp(n) {
  const head = Buffer.alloc(40)
  head.writeUInt32LE(40, 0)
  head.writeInt32LE(n, 4)
  head.writeInt32LE(n * 2, 8)
  head.writeUInt16LE(1, 12)
  head.writeUInt16LE(32, 14)
  const px = Buffer.alloc(n * n * 4)
  const src = rgba[n]
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const s = (y * n + x) * 4
      const d = ((n - 1 - y) * n + x) * 4
      px[d] = src[s + 2]
      px[d + 1] = src[s + 1]
      px[d + 2] = src[s]
      px[d + 3] = src[s + 3]
    }
  const stride = Math.ceil(n / 32) * 4
  const mask = Buffer.alloc(stride * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (src[(y * n + x) * 4 + 3] === 0) mask[(n - 1 - y) * stride + (x >> 3)] |= 0x80 >> (x & 7)
  head.writeUInt32LE(px.length + mask.length, 20)
  return Buffer.concat([head, px, mask])
}

function ico(list) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(list.length, 4)
  let offset = 6 + 16 * list.length
  const dir = []
  const data = []
  for (const n of list) {
    const d = n >= 256 ? png[n] : bmp(n)
    const e = Buffer.alloc(16)
    e.writeUInt8(n >= 256 ? 0 : n, 0)
    e.writeUInt8(n >= 256 ? 0 : n, 1)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(d.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += d.length
    dir.push(e)
    data.push(d)
  }
  return Buffer.concat([head, ...dir, ...data])
}

/** ICNS: 'icns' + total length, then entries of OSType + length (both big-endian, length includes the 8-byte header) + PNG. */
const ICNS_TYPES = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]
function icns() {
  const header = (type, size) => {
    const h = Buffer.alloc(8)
    h.write(type, 0, 'latin1')
    h.writeUInt32BE(size, 4)
    return h
  }
  const entries = ICNS_TYPES.map(([type, n]) => Buffer.concat([header(type, 8 + macPng[n].length), macPng[n]]))
  return Buffer.concat([header('icns', 8 + entries.reduce((sum, e) => sum + e.length, 0)), ...entries])
}

writeFileSync('electron/icon.ico', ico(sizes))
mkdirSync('electron/icons', { recursive: true })
for (const n of pngSizes) writeFileSync(`electron/icons/${n}x${n}.png`, png[n])
copyFileSync('assets/logo/tincture-32.svg', 'public/favicon.svg')
writeFileSync('electron/icon.icns', icns())
writeFileSync('electron/trayTemplate.png', tray[16])
writeFileSync('electron/trayTemplate@2x.png', tray[32])
console.log(`electron/icon.ico (${sizes.join(' / ')}), electron/icons/*.png (${pngSizes.join(' / ')}), public/favicon.svg`)
console.log(`electron/icon.icns (${macSizes.join(' / ')}), electron/trayTemplate.png + @2x`)
