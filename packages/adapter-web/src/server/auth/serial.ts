export type Serial = <T>(work: () => Promise<T>) => Promise<T>

export function createSerial(): Serial {
  let chain: Promise<unknown> = Promise.resolve()
  return (work) => {
    const result = chain.then(work)
    chain = result.catch(() => undefined)
    return result
  }
}
