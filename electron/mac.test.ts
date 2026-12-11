import { expect, it } from 'vitest'
import { appMenuTemplate, devShortcut, titleBarInsetLeft, TRAFFIC_LIGHT, windowChrome } from './mac.ts'

it('Windows / Linux：窗口按钮照旧是右上角的 overlay，左边不让位', () => {
  for (const p of ['win32', 'linux'] as const) {
    expect(windowChrome(p, '#1a1c26')).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#1a1c26', height: 36 } })
    expect(titleBarInsetLeft(p)).toBe(0)
  }
})

it('macOS：红绿灯在 36px 那一行竖直居中、靠左，不设 overlay；左边让出 78px', () => {
  expect(TRAFFIC_LIGHT).toEqual({ x: 12, y: 10 })
  expect(windowChrome('darwin', '#1a1c26')).toEqual({ titleBarStyle: 'hidden', trafficLightPosition: { x: 12, y: 10 } })
  expect(titleBarInsetLeft('darwin')).toBe(78)
})

it('macOS 菜单：应用 / 编辑 / 窗口三个，没有刷新和开发者工具', () => {
  const t = appMenuTemplate('zh', 'Tincture')
  const roles = (i: number) => (t[i].submenu as { role?: string; type?: string }[]).map((x) => x.role ?? x.type)
  expect(t.map((x) => x.label)).toEqual(['Tincture', '编辑', '窗口'])
  expect(roles(0)).toEqual(['about', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit'])
  expect(roles(1)).toEqual(['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectAll'])
  expect(roles(2)).toEqual(['minimize', 'zoom'])
  expect(JSON.stringify(t)).not.toMatch(/reload|DevTools/i)
})

it('菜单文字跟页面语言，role 不变', () => {
  const labels = (lang: 'zh' | 'en') => appMenuTemplate(lang, 'Tincture').flatMap((m) => [m.label, ...(m.submenu as { label?: string }[]).map((x) => x.label).filter(Boolean)])
  expect(labels('zh')).toEqual(['Tincture', '关于 Tincture', '隐藏 Tincture', '隐藏其他', '全部显示', '退出 Tincture', '编辑', '撤销', '重做', '剪切', '复制', '粘贴', '全选', '窗口', '最小化', '缩放'])
  expect(labels('en')).toEqual(['Tincture', 'About Tincture', 'Hide Tincture', 'Hide Others', 'Show All', 'Quit Tincture', 'Edit', 'Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all', 'Window', 'Minimize', 'Zoom'])
})

it('开发快捷键：Windows 认 Ctrl，macOS 认 ⌘', () => {
  const key = (key: string, m: { control?: boolean; meta?: boolean; shift?: boolean }, type = 'keyDown') => ({ type, key, control: false, meta: false, shift: false, ...m })
  expect(devShortcut(key('r', { control: true }), 'win32')).toBe('reload')
  expect(devShortcut(key('I', { control: true, shift: true }), 'win32')).toBe('devtools')
  expect(devShortcut(key('r', { meta: true }), 'win32')).toBeNull()
  expect(devShortcut(key('r', { meta: true }), 'darwin')).toBe('reload')
  expect(devShortcut(key('I', { meta: true, shift: true }), 'darwin')).toBe('devtools')
  expect(devShortcut(key('r', { control: true }), 'darwin')).toBeNull()
  expect(devShortcut(key('F12', {}), 'darwin')).toBe('devtools')
  expect(devShortcut(key('r', { control: true }, 'keyUp'), 'win32')).toBeNull()
})
