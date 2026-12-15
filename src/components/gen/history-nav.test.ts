import { expect, it } from 'vitest'
import { blankDoc } from '@/store/sample'
import type { GenImage } from '@/store/gen'
import { imageVersion, type DocVersion } from '@/store/versions'
import { coverOf, foldOpen, historyOrder, pendingLabel, pendingOpens, relatives, sameRoll, segments, timeline, visibleImages } from './history-nav'

const v1doc = blankDoc()
const v2doc = { ...blankDoc(), settings: { ...v1doc.settings, gen: { ...v1doc.settings.gen, steps: 40 } } }
let t = 0
const img = (id: string, extra: Partial<GenImage> = {}): GenImage => ({
  id, tabId: 'doc', batch: id, index: 0, createdAt: ++t, seed: 0, width: 8, height: 8, model: 'm', mime: 'image/png', size: 1, doc: v1doc, ...extra,
})
const ver = (id: string, n: number, snapshot = v1doc): DocVersion => ({ id, docId: 'doc', n, kind: 'gen', createdAt: n, snapshot })
const versions = [ver('v1', 1), ver('v2', 2, v2doc)]

const v3doc = { ...blankDoc(), settings: { ...v1doc.settings, gen: { ...v1doc.settings.gen, steps: 41 } } }
const v3 = ver('v3', 3, v3doc)
const segLabels = (list: GenImage[], vs = versions) => segments(list, vs).map((s) => [s.key, s.label, s.images.map((x) => x.id)])

it('indexes a history once per list and preserves the earliest matching prompt', () => {
  let reads = 0
  const list = Array.from({ length: 100 }, (_, i) => ({
    ...ver(String(i), i + 1),
    get id() { reads++; return String(i) },
  }))
  for (let i = 0; i < list.length; i++) expect(imageVersion(img('a', { versionId: String(i) }), list)).toBe(list[i])
  expect(reads).toBeLessThanOrEqual(list.length * 2)
  expect(imageVersion(img('b', { label: 'inpaint' }), list)).toBe(list[0])
  expect(imageVersion(img('c', { versionId: v3.id }), [...list, v3])).toBe(v3)
})

it('orders runs by time, one per batch', () => {
  const a = img('a', { versionId: 'v1' })
  const b1 = img('b1', { versionId: 'v2', doc: v2doc, batch: 'b' })
  const b2 = { ...b1, id: 'b2', index: 1 }
  const again = img('again', { versionId: 'v1' })
  expect(timeline([again, b2, b1, a]).map((g) => [g.key, g.images.map((x) => x.id)])).toEqual([['a', ['a']], ['b', ['b1', 'b2']], ['again', ['again']]])
  expect(historyOrder([again, b2, b1, a]).map((x) => x.id)).toEqual(['a', 'b1', 'b2', 'again'])
})

it('opens a segment for each change of prompt version: going back to v1 is a segment of its own on the right', () => {
  const a = img('a', { versionId: 'v1' })
  const a2 = img('a2', { versionId: 'v1' })
  const b = img('b', { versionId: 'v2', doc: v2doc })
  const again = img('again', { versionId: 'v1' })
  expect(segLabels([a, a2, b, again])).toEqual([['a', 'v1', ['a', 'a2']], ['b', 'v2', ['b']], ['again', 'v1', ['again']]])
})

// Self-check 2
it('puts a tool result into the segment on the right, whatever version its source is', () => {
  const a = img('a', { versionId: 'v2', doc: v2doc })
  const b = img('b', { versionId: 'v1' })
  const up = img('up', { versionId: 'v2', label: 'upscale', sourceId: 'a', doc: v2doc })
  const segs = segments([a, b, up], versions)
  expect(segs.map((s) => [s.label, s.images.map((x) => x.id)])).toEqual([['v2', ['a']], ['v1', ['b', 'up']]])
  // Its own version is still v2 (hover / aria use imageVersion: the stored versionId for anything but an inpaint roll).
  expect(imageVersion(segs[1].images[1], versions)?.id).toBe('v2')
})

it("reads an inpaint roll's own version from the prompt it was sent with, the same version its segment shows", () => {
  const a = img('a', { versionId: 'v1' })
  const roll = img('roll', { versionId: 'v1', label: 'inpaint', sourceId: 'a', doc: v2doc })
  const stray = img('stray', { versionId: 'v1', label: 'inpaint', sourceId: 'a', doc: v3doc })
  expect(imageVersion(roll, versions)?.id).toBe('v2')
  expect(segments([a, roll], versions)[1].label).toBe('v2')
  expect(imageVersion(stray, versions)).toBeNull()
  expect(imageVersion(a, versions)?.id).toBe('v1')
  expect(imageVersion(a, undefined)).toBeNull()
})

// Self-check 14
it('opens a segment for an imported picture and for a roll whose prompt is a version, not for a roll matching none', () => {
  const a = img('a', { versionId: 'v1' })
  const imp = img('imp', { label: 'import' })
  const up = img('upi', { label: 'upscale', sourceId: 'imp' })
  const lost = img('lost', { label: 'inpaint', sourceId: 'imp', doc: { ...v1doc, settings: { ...v1doc.settings, gen: { ...v1doc.settings.gen, steps: 7 } } } })
  const r2 = img('r2', { label: 'inpaint', sourceId: 'imp', doc: v2doc })
  const r2b = img('r2b', { label: 'inpaint', sourceId: 'imp', doc: v2doc })
  expect(segLabels([a, imp, up, lost, r2, r2b])).toEqual([
    ['a', 'v1', ['a']],
    ['imp', 'import:imp', ['imp', 'upi', 'lost']],
    ['r2', 'v2', ['r2', 'r2b']],
  ])
  // A tool result first in the history opens a segment with no label.
  expect(segLabels([img('t0', { label: 'upscale', sourceId: 'gone' }), img('t1', { versionId: 'v1' })])).toEqual([['t0', '', ['t0']], ['t1', 'v1', ['t1']]])
})

// Self-checks 13, 3, 9, 11
it('keeps the latest two segments open, counting a segment the run in progress opens', () => {
  const list = [img('s1', { versionId: 'v1' }), img('s2', { versionId: 'v2', doc: v2doc }), img('s3', { versionId: 'v3', doc: v3doc })]
  const segs = segments(list, [...versions, v3])
  expect(foldOpen(segs, false, undefined)).toEqual([false, true, true])
  // A new segment starts: the one before the last closes at that moment.
  expect(pendingOpens(segs, 'v1')).toBe(true)
  expect(foldOpen(segs, pendingOpens(segs, 'v1'), undefined)).toEqual([false, false, true])
  // Another run of the last version, a tool action or an inpaint roll matching no version: nothing closes.
  expect(pendingOpens(segs, 'v3') || pendingOpens(segs, null)).toBe(false)
  // The run fails and nothing comes out: the derived state is back to the latest two.
  expect(foldOpen(segs, pendingOpens(segs, null), undefined)).toEqual([false, true, true])
  expect(pendingLabel({ versionId: 'v2', type: 'action' }, v3)).toBe(null)
  expect(pendingLabel({ versionId: 'v2', type: 'inpaint' }, null)).toBe(null)
  expect(pendingLabel({ versionId: 'v2', type: 'inpaint' }, v3)).toBe('v3')
  expect(pendingLabel({ versionId: null, type: 'generate' }, null)).toBe('next')
})

// Self-check 5
it('keeps manual opens and closes across new segments', () => {
  const s = (id: string, v: string) => img(id, { versionId: v, doc: v === 'v1' ? v1doc : v === 'v2' ? v2doc : v3doc })
  const list = [s('m1', 'v1'), s('m2', 'v2'), s('m3', 'v3')]
  const vs = [...versions, v3]
  const manual = { m1: true, m3: false }
  expect(foldOpen(segments(list, vs), false, manual)).toEqual([true, true, false])
  const more = [...list, s('m4', 'v1')]
  expect(foldOpen(segments(more, vs), false, manual)).toEqual([true, false, false, true])
  // Another run of v3 joins the closed m3 segment: it stays closed.
  const same = [...list, { ...s('m3b', 'v3'), batch: 'm3b' }]
  expect(segments(same, vs).length).toBe(3)
  expect(foldOpen(segments(same, vs), false, manual)).toEqual([true, true, false])
})

// Self-check 10
it('merges the segments around a removed one under the first key', () => {
  const vs = [...versions, v3]
  const list = [img('x1', { versionId: 'v1' }), img('x2', { versionId: 'v2', doc: v2doc }), img('x3', { versionId: 'v1' }), img('x4', { versionId: 'v3', doc: v3doc })]
  expect(segments(list, vs).map((s) => s.key)).toEqual(['x1', 'x2', 'x3', 'x4'])
  const left = list.filter((x) => x.id !== 'x2')
  expect(segLabels(left, vs)).toEqual([['x1', 'v1', ['x1', 'x3']], ['x4', 'v3', ['x4']]])
  // The merged segment keeps x1's manual state.
  expect(foldOpen(segments(left, vs), false, { x1: false, x3: true })).toEqual([false, true])
})

// Self-checks 4, 6, 7
it('covers a closed segment with the selected image, its source, the latest favourite, or the last image', () => {
  const p = img('p', { versionId: 'v1' })
  const q = img('q', { versionId: 'v1' })
  const r = img('r', { versionId: 'v1' })
  const [seg] = segments([p, q, r], versions)
  const roll = img('roll', { label: 'inpaint', sourceId: 'p' })
  expect(coverOf(seg, q, {}).id).toBe('q')
  expect(coverOf(seg, roll, { r: 1 }).id).toBe('p')
  expect(coverOf(seg, null, { p: 1, q: 1 }).id).toBe('q')
  expect(coverOf(seg, null, {}).id).toBe('r')
})

// Self-check 8
it('walks the visible thumbnails: a closed segment is one stop, on its cover', () => {
  const vs = [...versions, v3]
  const list = [img('w1', { versionId: 'v1' }), img('w2', { versionId: 'v1' }), img('w3', { versionId: 'v2', doc: v2doc }), img('w4', { versionId: 'v3', doc: v3doc })]
  const segs = segments(list, vs)
  const open = foldOpen(segs, false, undefined)
  expect(visibleImages(segs, open, null, {}).map((x) => x.id)).toEqual(['w2', 'w3', 'w4'])
  expect(visibleImages(segs, open, list[0], {}).map((x) => x.id)).toEqual(['w1', 'w3', 'w4'])
})

it('reads back-to-back rolls of one source and one mask as one run', () => {
  const s = img('s', { versionId: 'v1' })
  const [, x, y, z] = timeline([s, img('x', { label: 'inpaint', sourceId: 's' }), img('y', { label: 'inpaint', sourceId: 's' }), img('z', { label: 'inpaint', sourceId: 's' })])
  expect(sameRoll(x, y, { x: 'm1', y: 'm1' })).toBe(true)
  expect(sameRoll(y, z, { y: 'm1', z: 'm2' })).toBe(false)
  expect(sameRoll(x, y, {})).toBe(true)
})

it('highlights the source and the other rolls of a roll, the source of a tool result, and what was made from an image', () => {
  const s = img('src', { versionId: 'v1' })
  const r1 = img('r1x', { label: 'inpaint', sourceId: 'src' })
  const r2 = img('r2x', { label: 'inpaint', sourceId: 'src' })
  const up = img('upx', { label: 'upscale', sourceId: 'src' })
  const sub = img('sub', { label: 'inpaint', sourceId: 'r2x' })
  const list = [s, r1, r2, up, sub]
  expect(relatives(list, r1)).toEqual({ source: 'src', related: new Set(['src', 'r2x']) })
  expect(relatives(list, up)).toEqual({ source: 'src', related: new Set(['src']) })
  expect(relatives(list, s).related).toEqual(new Set(['r1x', 'r2x', 'upx']))
  expect(relatives(list, sub)).toEqual({ source: 'r2x', related: new Set(['r2x']) })
})
