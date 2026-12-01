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
  private waiting?: PreviewJob<T>
  private running?: Promise<void>

  submit(id: string, run: PreviewJob<T>['run']): Promise<T> {
    this.cancel()
    return new Promise((resolve, reject) => {
      this.waiting = { id, controller: new AbortController(), run, resolve, reject }
      this.startNext()
    })
  }

  cancel(id?: string): void {
    if (this.waiting && (!id || this.waiting.id === id)) {
      this.waiting.reject(new Error('Compose preview cancelled.'))
      this.waiting = undefined
    }
    if (this.active && (!id || this.active.id === id)) {
      this.active.controller.abort()
    }
  }

  async drain(): Promise<void> {
    this.cancel()
    await this.running
  }

  private startNext(): void {
    const job = this.waiting
    if (!job || this.active) {
      return
    }
    this.waiting = undefined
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
