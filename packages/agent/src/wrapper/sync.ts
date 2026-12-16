import type { SyncApiReply, SyncApiRequest } from '@scherff/protocol'
import { t } from '../i18n/t'
import { shouldBridge } from './bridge-args'
import { noticeText, stripControl } from './notice'
import type { PromptIo } from './account-pick'
import { WRAPPED_ENV } from './tmux-plan'

export interface SyncIo extends PromptIo {
  post: (body: SyncApiRequest) => Promise<SyncApiReply | undefined>
  noticeMs?: number
  cancelled?: Promise<void>
}

const DEFAULT_NOTICE_MS = 1000

export function shouldSync(argv: string[], env: Record<string, string | undefined>, tty: boolean): boolean {
  return tty && shouldBridge(argv) && env.SCHERFF_LAUNCHED !== '1' && env[WRAPPED_ENV] !== '1'
}

async function askSyncChoice(machine: string, io: PromptIo): Promise<'local' | 'remote'> {
  io.write(`${t('wrapper.syncChoice', { machine })}\n1) ${t('wrapper.syncKeepLocal')}  2) ${t('wrapper.syncTakeRemote', { machine })}\n`)
  for (let attempt = 0; attempt < 2; attempt++) {
    io.write(t('wrapper.syncChoicePrompt'))
    const line = await io.readLine()
    if (line === null) break
    const answer = line.trim()
    if (answer === '1') return 'local'
    if (answer === '2') return 'remote'
  }
  return 'local'
}

const skip: unique symbol = Symbol('skip')

type Skippable<T> = T | typeof skip

export async function syncOnStart(cwd: string, io: SyncIo): Promise<void> {
  const noticeMs = io.noticeMs ?? DEFAULT_NOTICE_MS
  const stop: Promise<typeof skip> = io.cancelled?.then((): typeof skip => skip) ?? new Promise(() => undefined)
  const race = <T>(p: Promise<T>): Promise<Skippable<T>> => Promise.race([p, stop])
  let noticed = false
  const post = async (body: SyncApiRequest): Promise<Skippable<SyncApiReply | undefined>> => {
    const timer = setTimeout(() => {
      if (noticed) return
      noticed = true
      io.write(`${t('wrapper.syncStarting')}\n`)
    }, noticeMs)
    try {
      return await race(io.post(body))
    } finally {
      clearTimeout(timer)
    }
  }
  const finish = async (): Promise<void> => {
    const timer = setTimeout(() => {
      io.write(`${t('wrapper.syncFinishing')}\n`)
    }, noticeMs)
    try {
      await io.post({ cwd, cancel: true })
    } finally {
      clearTimeout(timer)
    }
  }
  let reply = await post({ cwd })
  if (reply === skip) return finish()
  if (reply?.choice) {
    const { name, token } = reply.choice
    const choice = await race(askSyncChoice(stripControl(name), io))
    if (choice === skip) return finish()
    reply = await post({ cwd, choice, token })
    if (reply === skip) return finish()
    if (reply?.choice) {
      io.write(`${noticeText({ code: 'sync_unresolved' })}\n`)
      return
    }
  }
  for (const notice of reply?.notices ?? []) io.write(`${noticeText(notice)}\n`)
}
