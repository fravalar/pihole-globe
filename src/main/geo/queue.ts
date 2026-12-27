/**
 * Cola de tareas con concurrencia máxima y separación mínima entre inicios
 * (límite de tasa). `clear()` rechaza las pendientes con `QueueCancelled`.
 */
export class QueueCancelled extends Error {
  constructor() {
    super('cola cancelada')
  }
}

export class QueueFull extends Error {
  constructor() {
    super('cola llena')
  }
}

interface Job {
  run: () => Promise<unknown>
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}

export class TaskQueue {
  private readonly jobs: Job[] = []
  private active = 0
  private lastStart = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false

  constructor(
    private readonly concurrency: number,
    private readonly minIntervalMs: number,
    private readonly maxPending: number,
    private readonly now: () => number = Date.now,
  ) {}

  get pending(): number {
    return this.jobs.length
  }

  add<T>(run: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new QueueCancelled())
    if (this.jobs.length >= this.maxPending) return Promise.reject(new QueueFull())
    return new Promise<T>((resolve, reject) => {
      this.jobs.push({ run, resolve: resolve as (v: unknown) => void, reject })
      this.pump()
    })
  }

  /** Cancela todo lo pendiente y rechaza tareas nuevas. Las ya en vuelo terminan solas. */
  clear(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const j of this.jobs.splice(0)) j.reject(new QueueCancelled())
  }

  private pump(): void {
    if (this.timer || this.closed) return
    while (this.active < this.concurrency && this.jobs.length > 0) {
      const wait = this.lastStart + this.minIntervalMs - this.now()
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null
          this.pump()
        }, wait)
        return
      }
      const job = this.jobs.shift()!
      this.lastStart = this.now()
      this.active++
      job
        .run()
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active--
          this.pump()
        })
    }
  }
}
