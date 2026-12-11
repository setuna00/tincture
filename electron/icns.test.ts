import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Width and height from a PNG's IHDR chunk. */
const pngSize = (b: Buffer) => {
  expect(b.subarray(0, 8)).toEqual(PNG)
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

it('icon.icns：头和长度对得上，每种尺寸都在，都是对应大小的 PNG', () => {
  const b = readFileSync('electron/icon.icns')
  expect(b.toString('latin1', 0, 4)).toBe('icns')
  expect(b.readUInt32BE(4)).toBe(b.length)
  const found: Record<string, number[]> = {}
  for (let o = 8; o < b.length; ) {
    const len = b.readUInt32BE(o + 4)
    expect(len).toBeGreaterThan(8)
    found[b.toString('latin1', o, o + 4)] = pngSize(b.subarray(o + 8, o + len))
    o += len
  }
  // 16, 32, 128, 256, 512 at 1x and @2x (ic11–ic14, ic10).
  const want = { icp4: 16, icp5: 32, ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 }
  expect(Object.fromEntries(Object.entries(found).map(([t, [w, h]]) => [t, w === h ? w : -1]))).toEqual(want)
})

it('菜单栏模板图：16 和 @2x 的 32，文件名以 Template 结尾', () => {
  expect(pngSize(readFileSync('electron/trayTemplate.png'))).toEqual([16, 16])
  expect(pngSize(readFileSync('electron/trayTemplate@2x.png'))).toEqual([32, 32])
})
