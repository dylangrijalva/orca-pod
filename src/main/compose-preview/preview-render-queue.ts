type PreviewJob<T> = {
  id: string
  controller: AbortController
  run: (signal: AbortSignal) => Promise<T>
  resolve: (result: T) => void
  reject: (error: unknown) => void
}

// A cancelled CLI can take time to exit. Its successor must wait for teardown.
export class PreviewRenderQueue<T> {
  private active?: PreviewJob<T>
  private waiting: PreviewJob<T>[] = []
  private running?: Promise<void>

  /** `supersede: false` runs every job in order; only cancel(id) or cancel() stops one. */
  constructor(private readonly options: { supersede: boolean } = { supersede: true }) {}

  submit(id: string, run: PreviewJob<T>['run']): Promise<T> {
    if (this.options.supersede) {
      this.cancel()
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({ id, controller: new AbortController(), run, resolve, reject })
      this.startNext()
    })
  }

  cancel(id?: string): void {
    this.waiting = this.waiting.filter((job) => {
      if (id && job.id !== id) {
        return true
      }
      job.reject(new Error('Compose preview cancelled.'))
      return false
    })
    if (this.active && (!id || this.active.id === id)) {
      this.active.controller.abort()
    }
  }

  async drain(): Promise<void> {
    this.cancel()
    await this.running
  }

  private startNext(): void {
    if (this.active) {
      return
    }
    const job = this.waiting.shift()
    if (!job) {
      return
    }
    this.active = job
    const signal = job.controller.signal
    this.running = job
      .run(signal)
      .then((result) => {
        signal.throwIfAborted()
        job.resolve(result)
      })
      .catch(job.reject)
      .finally(() => {
        this.active = undefined
        this.running = undefined
        this.startNext()
      })
  }
}
