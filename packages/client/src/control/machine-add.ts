import type { IssuedMachine } from '@scherff/sdk/browser'
import { ApiFailure } from '../api-client'
import { notice } from '../format'
import { ui } from '../i18n/ui'
import type { ActionEnv, Failure } from './session-actions'

const SECURE_PROTOCOL = 'https:'
const BARE_WORD = /^[\w./:-]+$/
const DEFAULT_FOLDER = '"$HOME/code"'
const INSTALL_URL = 'https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh'

export type Added = { issued: IssuedMachine } | { failure: Failure }

function shellWord(value: string): string {
  return BARE_WORD.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

function agentUrl(issued: IssuedMachine, origin: string): string {
  if (issued.agentUrl !== undefined) return issued.agentUrl
  const { protocol, host } = new URL(origin)
  return `${protocol === SECURE_PROTOCOL ? 'wss' : 'ws'}://${host}${issued.agentPath}`
}

export function installCommand(issued: IssuedMachine, name: string, origin: string): string {
  const settings = [
    `SCHERFF_HUB_URL=${shellWord(agentUrl(issued, origin))}`,
    `SCHERFF_MACHINE=${shellWord(issued.machineId)}`,
    ...(name === issued.machineId ? [] : [`SCHERFF_NAME=${shellWord(name)}`]),
    `SCHERFF_FOLDER=${DEFAULT_FOLDER}`,
    `SCHERFF_REPOS=${DEFAULT_FOLDER}`,
  ]
  return `curl -fsSL ${INSTALL_URL} | ${settings.join(' ')} sh`
}

export async function addMachine(env: ActionEnv, name: string): Promise<Added> {
  const failed = { text: ui('chat.action_failed'), code: undefined }
  try {
    const result = await env.api.intent({ type: 'perform', action: { type: 'machine.add', name } })
    if (!result.ok) return { failure: { text: notice(env.state.locale, result.code, result.params), code: result.code } }
    return result.issued === undefined ? { failure: failed } : { issued: result.issued }
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    return { failure: failed }
  }
}
