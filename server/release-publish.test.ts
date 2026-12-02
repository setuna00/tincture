import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { publishRelease } from '../scripts/lib/publish-release.mjs'

it.each(['full', 'dir only', 'missing staged ZIP'])('publishes a portable release: %s', async (mode) => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'release-test-'))
  onTestFinished(() => rm(out, { recursive: true, force: true }))
  const stage = await mkdtemp(path.join(out, '.tmp-'))
  for (const [dir, version] of [[out, 'old'], [stage, 'new']]) {
    await mkdir(path.join(dir, 'app'))
    await writeFile(path.join(dir, 'app', 'file'), version)
    if (dir === out || mode === 'full') await writeFile(path.join(dir, 'app.zip'), version)
  }
  const publish = publishRelease(stage, mode === 'dir only' ? ['app'] : ['app', 'app.zip'])
  if (mode === 'missing staged ZIP') await expect(publish).rejects.toMatchObject({ code: 'ENOENT' })
  else await publish
  expect(await readFile(path.join(out, 'app', 'file'), 'utf8')).toBe(mode === 'missing staged ZIP' ? 'old' : 'new')
  expect(await readFile(path.join(out, 'app.zip'), 'utf8')).toBe(mode === 'full' ? 'new' : 'old')
  expect(await readdir(out)).not.toContain('.publish-backup')
})
