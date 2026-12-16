export class KeyedQueue {
  private tails = new Map<string, Promise<void>>()

  get size(): number {
    return this.tails.size
  }

  has(key: string): boolean {
    return this.tails.has(key)
  }

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve()
    const result = before.then(task)
    const settled = result.then(
      () => undefined,
      () => undefined,
    )
    this.tails.set(key, settled)
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key)
    })
    return result
  }
}
