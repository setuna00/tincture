import { existsSync, mkdirSync, renameSync, rmdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'

export async function publishRelease(stage, names) {
  const out = path.dirname(stage)
  const backup = path.join(out, '.publish-backup')
  mkdirSync(backup) // Only one publisher may replace the artifacts at a time.
  const moves = []
  const move = (from, to) => {
    // Antivirus scanning a freshly packed executable can hold the folder briefly (EPERM / EBUSY).
    for (let i = 0; ; i++) {
      try {
        renameSync(from, to)
        break
      } catch (error) {
        if (i >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
      }
    }
    moves.push([from, to])
  }
  try {
    for (const name of names) {
      const final = path.join(out, name)
      if (existsSync(final)) move(final, path.join(backup, name))
      move(path.join(stage, name), final)
    }
  } catch (error) {
    // If rollback itself fails, leave the remaining originals in the backup.
    for (const [from, to] of moves.reverse()) renameSync(to, from)
    rmdirSync(backup)
    throw error
  }
  await rm(backup, { recursive: true, maxRetries: 3 }).catch((err) => console.warn(err.message))
}
