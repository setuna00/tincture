// Windows-specific release pieces: ICO icon, win32-x64 SQLite prebuild, exe metadata and the portable zip.
// writeZip keeps neither symlinks nor executable bits, so it is for Windows only.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

export const win = {
  sqlitePrebuild: 'win32-x64.node',
  /** The window and tray load icon.ico from the app folder (electron/icon.ts). */
  copyIcons(appDir) {
    cpSync('electron/icon.ico', path.join(appDir, 'icon.ico'))
  },
  packagerOptions(APP_NAME) {
    return {
      icon: path.resolve('electron/icon.ico'),
      platform: 'win32',
      arch: 'x64',
      win32metadata: { CompanyName: APP_NAME, ProductName: APP_NAME, FileDescription: APP_NAME, InternalName: APP_NAME, OriginalFilename: `${APP_NAME}.exe` },
    }
  },
  /** The file the fuses are flipped on. */
  executable: (made, APP_NAME) => path.join(made, `${APP_NAME}.exe`),
  /** The portable zip; returns its file name and size. */
  archive(stage, made, { APP_NAME, version }) {
    const zip = `${APP_NAME}-${version}.zip`
    return { name: zip, size: writeZip(path.join(stage, zip), made, APP_NAME) }
  },
}

function writeZip(file, dir, prefix) {
  if (!existsSync(dir)) throw new Error(`没有 ${dir}`)
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const body = []
  const central = []
  let offset = 0
  for (const e of files) {
    const full = path.join(e.parentPath, e.name)
    const name = Buffer.from(`${prefix}/${path.relative(dir, full).split(path.sep).join('/')}`)
    const data = readFileSync(full)
    const packed = deflateRawSync(data, { level: 9 })
    // ZIP local and central headers share these 26 bytes; flag 0x0800 marks UTF-8 filenames to prevent garbled extraction.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2)
    common.writeUInt16LE(8, 4)
    common.writeUInt16LE(time, 6)
    common.writeUInt16LE(day, 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    const local = Buffer.alloc(4)
    local.writeUInt32LE(0x04034b50)
    body.push(local, common, name, packed)
    const head = Buffer.alloc(6)
    head.writeUInt32LE(0x02014b50)
    head.writeUInt16LE(20, 4)
    // ZIP central-directory tail: comment length, disk, internal/external attributes, then local-header offset at byte 10.
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    central.push(head, common, tail, name)
    offset += 30 + name.length + packed.length
  }
  const size = central.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  writeFileSync(file, Buffer.concat([...body, ...central, end]))
  return offset + size + end.length
}
