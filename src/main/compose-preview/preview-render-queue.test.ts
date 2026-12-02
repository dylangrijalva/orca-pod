import { expect, it } from 'vitest'
import { PreviewRenderQueue } from './preview-render-queue'

it('waits for cancelled work to exit and publishes only the latest waiting render', async () => {
  const queue = new PreviewRenderQueue<string>()
  const teardown = Promise.withResolvers<void>()
  const calls: string[] = []
  const active = queue.submit('first', async (signal) => {
    calls.push('first')
    await teardown.promise
    expect(signal.aborted).toBe(true)
    return 'obsolete'
  })
  const activeResult = expect(active).rejects.toThrow()
  const obsolete = queue.submit('second', async () => {
    calls.push('second')
    return 'obsolete'
  })
  const obsoleteResult = expect(obsolete).rejects.toThrow('cancelled')
  const latest = queue.submit('third', async () => {
    calls.push('third')
    return 'ready'
  })
  queue.cancel('first')
  expect(calls).toEqual(['first'])
  teardown.resolve()
  await Promise.all([activeResult, obsoleteResult])
  expect(await latest).toBe('ready')
  expect(calls).toEqual(['first', 'third'])
})

it('drains the owned render cleanup before allowing app shutdown to finish', async () => {
  const queue = new PreviewRenderQueue<void>()
  const cleanup = Promise.withResolvers<void>()
  let finished = false
  const active = queue.submit('exiting', async (signal) => {
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
    await cleanup.promise
    finished = true
  })
  const rejected = expect(active).rejects.toThrow()
  const drained = queue.drain()
  expect(finished).toBe(false)
  cleanup.resolve()
  await drained
  expect(finished).toBe(true)
  await rejected
})

it('keeps earlier renders running in order when superseding is off', async () => {
  const queue = new PreviewRenderQueue<string>({ supersede: false })
  const firstDone = Promise.withResolvers<void>()
  const calls: string[] = []
  const first = queue.submit('first', async (signal) => {
    calls.push('first')
    await firstDone.promise
    expect(signal.aborted).toBe(false)
    return 'first'
  })
  const cancelled = queue.submit('second', async () => {
    calls.push('second')
    return 'second'
  })
  const cancelledResult = expect(cancelled).rejects.toThrow('cancelled')
  const third = queue.submit('third', async () => {
    calls.push('third')
    return 'third'
  })
  queue.cancel('second')
  expect(calls).toEqual(['first'])
  firstDone.resolve()
  expect(await first).toBe('first')
  expect(await third).toBe('third')
  await cancelledResult
  expect(calls).toEqual(['first', 'third'])
})
