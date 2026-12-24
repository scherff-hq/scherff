import type { Ulid } from '@scherff/sdk'

export interface Adoption {
  machineId: string
  cwd: string
  provider: string
  conversationId: Ulid
}

export interface PendingAdoption {
  tagged(tag: string): void
  cancel(): void
}

interface Entry extends Adoption {
  tag?: string
  known: Promise<void>
}

export class Adoptions {
  private readonly entries = new Set<Entry>()

  expect(adoption: Adoption): PendingAdoption | undefined {
    if ([...this.entries].some((e) => e.conversationId === adoption.conversationId)) return undefined
    let settle: () => void = () => undefined
    const known = new Promise<void>((resolve) => {
      settle = resolve
    })
    const entry: Entry = { ...adoption, known }
    this.entries.add(entry)
    return {
      tagged: (tag) => {
        entry.tag = tag
        settle()
      },
      cancel: () => {
        this.entries.delete(entry)
        settle()
      },
    }
  }

  undecided(machineId: string, cwd: string, provider: string): Promise<unknown> | undefined {
    const waiting = [...this.entries].filter((e) => e.tag === undefined && e.machineId === machineId && e.cwd === cwd && e.provider === provider)
    return waiting.length === 0 ? undefined : Promise.all(waiting.map((e) => e.known))
  }

  take(machineId: string, tag: string): Ulid | undefined {
    const entry = [...this.entries].find((e) => e.machineId === machineId && e.tag === tag)
    if (entry === undefined) return undefined
    this.entries.delete(entry)
    return entry.conversationId
  }
}
