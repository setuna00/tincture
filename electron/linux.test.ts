import { expect, it, vi } from 'vitest'
import { APP_ID } from '../scripts/lib/release-linux.mjs'
import { DESKTOP_NAME, linuxStartup } from './linux.ts'

const fakeApp = () => ({ setDesktopName: vi.fn(), commandLine: { appendSwitch: vi.fn() } })

it('Linux：desktop 名和包里装的 .desktop 文件一致，打开 Wayland 输入法', () => {
  expect(DESKTOP_NAME).toBe(`${APP_ID}.desktop`)
  const app = fakeApp()
  linuxStartup(app, 'linux')
  expect(app.setDesktopName).toHaveBeenCalledExactlyOnceWith('io.github.setuna00.tincture.desktop')
  expect(app.commandLine.appendSwitch).toHaveBeenCalledExactlyOnceWith('enable-wayland-ime')
})

it('Windows / macOS：什么都不做', () => {
  for (const p of ['win32', 'darwin'] as const) {
    const app = fakeApp()
    linuxStartup(app, p)
    expect(app.setDesktopName).not.toHaveBeenCalled()
    expect(app.commandLine.appendSwitch).not.toHaveBeenCalled()
  }
})
