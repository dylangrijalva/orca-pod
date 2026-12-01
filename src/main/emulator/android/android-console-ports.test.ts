import { createServer } from 'node:net'
import { expect, it } from 'vitest'
import { reserveAndroidConsolePort } from './android-console-ports'

it('skips occupied pairs and grants overlapping launches separate reservations', async () => {
  const occupied = createServer()
  const busy = new Set(['emulator-5554'])
  const candidate = await reserveAndroidConsolePort(busy)
  try {
    await new Promise<void>((resolve, reject) => {
      occupied.once('error', reject)
      occupied.listen(candidate.port + 1, '127.0.0.1', resolve)
    })
  } finally {
    candidate.release()
  }
  try {
    const [first, second] = await Promise.all([
      reserveAndroidConsolePort(busy),
      reserveAndroidConsolePort(busy)
    ])
    try {
      expect(new Set([first.port, second.port]).size).toBe(2)
      expect([first.port, second.port]).not.toContain(candidate.port)
      expect([first.port, second.port]).not.toContain(5554)
    } finally {
      first.release()
      second.release()
    }
  } finally {
    await new Promise<void>((resolve) => occupied.close(() => resolve()))
  }
})
