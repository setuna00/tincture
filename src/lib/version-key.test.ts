import { expect, it } from 'vitest'
import { versionKey as clientKey } from './versions'
import { versionKey as serverKey } from '../../server/library.ts'

const base = { prompt: [{ name: 'ignored', chips: [{ id: 'a', text: 'rain', type: 'tag', weight: 1 }] }], uc: [] }
const characters = [{ name: 'ignored', gender: 'girl', center: { y: 0.7, x: 0.2 }, prompt: [], uc: [] }]
const gen = { steps: 20, seed: 123, nSamples: 4, noise: 0.1, strength: 0.6 }
const content = '{"base":{"prompt":[{"chips":[{"text":"rain","type":"tag","weight":1}]}],"uc":[]},"characters":[{"center":{"x":0.2,"y":0.7},"gender":"girl","prompt":[],"uc":[]}],"settings":'

it.each([
  [undefined, '{"gen":{"steps":20}}}'],
  [{ image: 'base' }, '{"baseImage":{"image":"base"},"gen":{"noise":0.1,"steps":20,"strength":0.6}}}'],
] as const)('preserves the client and server keys for baseImage %j', (baseImage, settingsKey) => {
  const snapshot = JSON.stringify({ base, characters, settings: { gen, baseImage, perModel: {} } })
  expect(clientKey(JSON.parse(snapshot))).toBe(content + settingsKey)
  expect(serverKey(snapshot)).toBe(content + settingsKey)
})

it.each([
  ['{}', '{"base":{"prompt":[],"uc":[]},"characters":[],"settings":{"gen":{}}}'],
  ['{"base":{"uc":[{}]},"characters":[{}],"settings":{"gen":null}}', '{"base":{"prompt":[],"uc":[{"chips":[]}]},"characters":[{"prompt":[],"uc":[]}],"settings":{"gen":{}}}'],
  ['{invalid ', '{invalid '],
])('preserves the server key for an incomplete snapshot %s', (snapshot, key) => {
  expect(serverKey(snapshot)).toBe(key)
})
