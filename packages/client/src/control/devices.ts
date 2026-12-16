import type { ListedDevice, PairLink } from '../api/schemas'
import { ApiFailure } from '../api-client'
import type { ApiClient } from '../api-client'
import { subscribe } from '../state'
import type { State } from '../state'

export interface PairingView {
  link: string
  expiresAt: number
  secondsLeft: number
  clock: string
  expired: boolean
}

export interface DevicesView {
  devices: ListedDevice[] | undefined
  failed: boolean
  pairing: PairingView | undefined
  pairFailed: boolean
}

export interface DevicesDeps {
  state: State
  api: ApiClient
  now: () => number
  schedule: (run: () => void, ms: number) => () => void
}

export interface Devices {
  view(): DevicesView
  subscribe(listener: () => void): () => void
  load(): Promise<void>
  startPairing(): Promise<void>
  issueLink(): Promise<string | undefined>
  closePairing(): void
  remove(id: string): Promise<boolean>
  dispose(): void
}

const TICK_MS = 1000

export function countdownText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`
}

async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ApiFailure) return undefined
    throw error
  }
}

class DevicesModel implements Devices {
  private readonly listeners = new Set<() => void>()
  private devices: ListedDevice[] | undefined
  private failed = false
  private pairFailed = false
  private code: PairLink | undefined
  private stopTick: (() => void) | undefined
  private seenFrame: State['devices']
  private readonly unsubscribe: () => void

  constructor(private readonly deps: DevicesDeps) {
    this.seenFrame = deps.state.devices
    this.unsubscribe = subscribe(deps.state, () => {
      this.onFrame()
    })
  }

  view(): DevicesView {
    const left = this.secondsLeft()
    const { code } = this
    const pairing =
      code === undefined ? undefined : { link: code.link, expiresAt: code.expiresAt, secondsLeft: left, clock: countdownText(left), expired: left === 0 }
    return { devices: this.devices, failed: this.failed, pairing, pairFailed: this.pairFailed }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async load(): Promise<void> {
    const listed = await attempt(() => this.deps.api.devices())
    this.failed = listed === undefined
    if (listed !== undefined) this.devices = listed
    this.emit()
  }

  async startPairing(): Promise<void> {
    this.cancelTick()
    const issued = await attempt(() => this.deps.api.pairLink())
    this.pairFailed = issued === undefined
    this.code = issued
    if (issued !== undefined)
      this.stopTick = this.deps.schedule(() => {
        this.tick()
      }, TICK_MS)
    this.emit()
  }

  async issueLink(): Promise<string | undefined> {
    return (await attempt(() => this.deps.api.pairLink()))?.link
  }

  closePairing(): void {
    this.cancelTick()
    if (this.code === undefined) return
    this.code = undefined
    this.emit()
  }

  async remove(id: string): Promise<boolean> {
    const done =
      (await attempt(async () => {
        await this.deps.api.revokeDevice(id)
        return true
      })) === true
    await this.load()
    return done
  }

  dispose(): void {
    this.cancelTick()
    this.unsubscribe()
    this.listeners.clear()
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private secondsLeft(): number {
    return this.code === undefined ? 0 : Math.max(0, Math.ceil((this.code.expiresAt - this.deps.now()) / TICK_MS))
  }

  private cancelTick(): void {
    this.stopTick?.()
    this.stopTick = undefined
  }

  private tick(): void {
    this.stopTick = undefined
    if (this.code === undefined) return
    this.emit()
    if (this.secondsLeft() > 0)
      this.stopTick = this.deps.schedule(() => {
        this.tick()
      }, TICK_MS)
  }

  private onFrame(): void {
    const frame = this.deps.state.devices
    if (frame === this.seenFrame) return
    this.seenFrame = frame
    const known = new Set(this.devices?.map((item) => item.id))
    if (this.devices !== undefined && frame?.some((item) => !known.has(item.id)) === true) this.closePairing()
    void this.load()
  }
}

export function createDevices(deps: DevicesDeps): Devices {
  return new DevicesModel(deps)
}
