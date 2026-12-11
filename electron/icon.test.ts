import path from 'node:path'
import { expect, it } from 'vitest'
import { iconFile } from './icon.ts'

it('Windows 用 ICO，Mac / Linux 窗口用 PNG；托盘 Linux 用小图、Mac 用模板图', () => {
  expect(iconFile('app', 'win32', 'window')).toBe(path.join('app', 'icon.ico'))
  expect(iconFile('app', 'win32', 'tray')).toBe(path.join('app', 'icon.ico'))
  expect(iconFile('app', 'linux', 'window')).toBe(path.join('app', 'icons', '256x256.png'))
  expect(iconFile('app', 'linux', 'tray')).toBe(path.join('app', 'icons', '32x32.png'))
  expect(iconFile('app', 'darwin', 'window')).toBe(path.join('app', 'icons', '256x256.png'))
  expect(iconFile('app', 'darwin', 'tray')).toBe(path.join('app', 'trayTemplate.png'))
})
