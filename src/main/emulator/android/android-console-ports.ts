import { createServer } from 'node:net'
import { EmulatorError } from '../emulator-errors'

const reservations = new Set<number>()

async function portAvailable(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') {
        resolve(false)
      } else {
        reject(error)
      }
    })
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () =>
      server.close(() => resolve(true))
    )
  })
}

export async function reserveAndroidConsolePort(
  occupiedSerials: ReadonlySet<string>
): Promise<{ port: number; release: () => void }> {
  for (let port = 5554; port <= 5682; port += 2) {
    if (reservations.has(port) || occupiedSerials.has(`emulator-${port}`)) {
      continue
    }
    // Reserve before any asynchronous probes so overlapping launches cannot choose this pair.
    reservations.add(port)
    let available = false
    try {
      available = (await portAvailable(port)) && (await portAvailable(port + 1))
      if (available) {
        return { port, release: () => reservations.delete(port) }
      }
    } finally {
      if (!available) {
        reservations.delete(port)
      }
    }
  }
  throw new EmulatorError(
    'emulator_helper_failed',
    'No free Android emulator console/ADB port pair. Stop an unused emulator and try again.'
  )
}
