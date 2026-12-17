/** Caché LRU con TTL por entrada. `now` inyectable para tests. */
export class TtlCache<V> {
  private readonly map = new Map<string, { value: V; expires: number }>()

  constructor(
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): V | undefined {
    const e = this.map.get(key)
    if (!e) return undefined
    if (e.expires <= this.now()) {
      this.map.delete(key)
      return undefined
    }
    // refresca el orden LRU
    this.map.delete(key)
    this.map.set(key, e)
    return e.value
  }

  set(key: string, value: V, ttlMs: number): void {
    this.map.delete(key)
    this.map.set(key, { value, expires: this.now() + ttlMs })
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next()
      if (oldest.done) break
      this.map.delete(oldest.value)
    }
  }

  get size(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }
}
