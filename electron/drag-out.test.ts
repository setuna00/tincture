import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DragFiles, dragIcon, dragOver, runDrag } from './drag-out.ts'
import { reserveDragName, safeName } from '../src/lib/drag-name.ts'

let root: string
let files: DragFiles
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-drag-'))
  files = new DragFiles(path.join(root, '程序目录', 'drag'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('写进去：文件名照给的、内容原样；同一个 key 找得到，别的 key 找不到', () => {
  const p = files.write('a|png|1girl s-123', '1girl s-123', 'png', new Uint8Array([1, 2, 3]))
  expect(path.basename(p)).toBe('1girl s-123.png')
  expect(path.dirname(path.dirname(p))).toBe(files.root)
  expect([...readFileSync(p)]).toEqual([1, 2, 3])
  expect(files.find('a|png|1girl s-123')).toBe(p)
  expect(files.find('a|webp|1girl s-123')).toBeNull()
})

it('同名的两张不同图各在自己的子文件夹，互不覆盖', () => {
  const a = files.write('a|png|x', 'x', 'png', new Uint8Array([1]))
  const b = files.write('b|png|x', 'x', 'png', new Uint8Array([2]))
  expect(a).not.toBe(b)
  expect([...readFileSync(a)]).toEqual([1])
  expect([...readFileSync(b)]).toEqual([2])
})

it('被别的程序挪走了（资源管理器移动）：当没有', () => {
  const p = files.write('a|png|x', 'x', 'png', new Uint8Array([1]))
  // Node 24 rmSync can silently leave paths containing Chinese characters; unlink the file directly.
  unlinkSync(p)
  expect(files.find('a|png|x')).toBeNull()
})

it('只认自己写的、还在的文件', () => {
  const p = files.write('a|png|x', 'x', 'png', new Uint8Array([1]))
  expect(files.owns(p)).toBe(true)
  const outside = path.join(root, 'secret.txt')
  writeFileSync(outside, 'x')
  expect(files.owns(outside)).toBe(false)
  expect(files.owns(path.join(files.root, '..', 'secret.txt'))).toBe(false)
  expect(files.owns(files.root)).toBe(false)
  expect(files.owns(path.join(files.root, 'nope', 'y.png'))).toBe(false)
})

it('不认的格式报错', () => {
  expect(() => files.write('a', 'x', 'exe', new Uint8Array([1]))).toThrow()
})

it('清空：文件夹没了，找不到；没有文件夹时清也不报错', () => {
  const p = files.write('a|png|x', 'x', 'png', new Uint8Array([1]))
  files.clear()
  expect(existsSync(p)).toBe(false)
  expect(existsSync(files.root)).toBe(false)
  expect(files.find('a|png|x')).toBeNull()
  expect(() => files.clear()).not.toThrow()
})

it('文件名兜底：非法字符换 _、末尾点和空格去掉、空的叫 image、保留名加 _', () => {
  expect(safeName('a/b\\c:d*e?"f<g>h|i')).toBe('a_b_c_d_e__f_g_h_i')
  expect(safeName('name. . ')).toBe('name')
  expect(safeName('  ')).toBe('image')
  expect(safeName('CON')).toBe('_CON')
  expect(safeName('x'.repeat(300))).toHaveLength(180)
})

it('keeps numbered stems unique after the main process writes long Windows filenames', () => {
  const taken = new Set<string>()
  const base = '图'.repeat(180)
  const names = Array.from({ length: 10 }, (_, i) => {
    const name = reserveDragName(base, taken)
    const file = files.write(String(i), name, 'png', new Uint8Array([i]))
    return path.basename(file, '.png')
  })
  expect(new Set(names).size).toBe(10)
  expect(names[0]).toBe(base)
  expect(names[1]).toBe(base.slice(0, 176) + ' (2)')
  expect(names[9]).toBe(base.slice(0, 175) + ' (10)')
})

it('checks collisions after sanitizing names and skips an existing numbered name', () => {
  const taken = new Set<string>()
  const names = ['A:B', 'a_b (2)', 'a/b.', 'CON', '_con'].map((s) => reserveDragName(s, taken))
  expect(names).toEqual(['A_B', 'a_b (2)', 'a_b (3)', '_CON', '_con (2)'])
})

it('does not split surrogate pairs at either truncation boundary', () => {
  const taken = new Set<string>()
  const prefix = 'x'.repeat(175)
  expect(reserveDragName(prefix + '🌙🌙🌙', taken)).toBe(prefix + '🌙🌙')
  expect(reserveDragName(prefix + '🌙🌙🌞', taken)).toBe(prefix + ' (2)')
})

function fakeContents(startDrag: () => void = () => {}) {
  return Object.assign(new EventEmitter(), { startDrag: vi.fn(startDrag), send: vi.fn(), isDestroyed: () => false })
}
const item = { file: 'a.png', icon: 'icon' as never }

it('Windows / Linux：startDrag 松手才返回，返回就发 drag-end', () => {
  for (const p of ['win32', 'linux'] as const) {
    const wc = fakeContents()
    runDrag(wc, item, p)
    expect(wc.send).toHaveBeenCalledWith('pe:drag-end')
    expect(wc.listenerCount('input-event')).toBe(0)
  }
})

it('macOS：startDrag 马上返回，等松手后页面收到的第一下鼠标再发 drag-end', () => {
  const wc = fakeContents()
  runDrag(wc, item, 'darwin')
  expect(wc.send).not.toHaveBeenCalled()
  wc.emit('input-event', {}, { type: 'mouseMove', modifiers: ['leftbuttondown'] })
  wc.emit('input-event', {}, { type: 'keyDown', modifiers: [] })
  expect(wc.send).not.toHaveBeenCalled()
  wc.emit('input-event', {}, { type: 'mouseMove', modifiers: [] })
  expect(wc.send).toHaveBeenCalledExactlyOnceWith('pe:drag-end')
  wc.emit('input-event', {}, { type: 'mouseUp' })
  expect(wc.send).toHaveBeenCalledOnce()
  expect(wc.listenerCount('input-event')).toBe(0)
})

it('startDrag 出错：哪个平台都马上发 drag-end', () => {
  const wc = fakeContents(() => { throw new Error('no') })
  expect(() => runDrag(wc, item, 'darwin')).toThrow('no')
  expect(wc.send).toHaveBeenCalledWith('pe:drag-end')
})

it('松手判定：mouseUp / mouseDown 都算，按着左键移动不算', () => {
  expect(dragOver({ type: 'mouseUp' })).toBe(true)
  expect(dragOver({ type: 'mouseDown', modifiers: ['leftbuttondown'] })).toBe(true)
  expect(dragOver({ type: 'mouseEnter' })).toBe(true)
  expect(dragOver({ type: 'mouseMove', modifiers: ['leftbuttondown'] })).toBe(false)
  expect(dragOver({ type: 'rawKeyDown' })).toBe(false)
})

it('拖出图标：macOS / Linux 空图标换成程序图标，Windows 照旧', () => {
  const empty = { isEmpty: () => true, name: 'empty' }
  const drawn = { isEmpty: () => false, name: 'drawn' }
  const app = { isEmpty: () => false, name: 'app' }
  for (const p of ['darwin', 'linux'] as const) {
    expect(dragIcon(empty, p, () => app)).toBe(app)
    expect(dragIcon(drawn, p, () => app)).toBe(drawn)
  }
  expect(dragIcon(empty, 'win32', () => app)).toBe(empty)
})
