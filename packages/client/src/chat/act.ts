import type { ActionButton } from '@scherff/sdk/browser'
import type { ApiClient } from '../api-client'
import { ApiFailure } from '../api-client'
import type { Shown } from '../dom'
import { notice } from '../format'
import { ui } from '../i18n/ui'
import { openLoginFor } from '../login-flow'
import type { State } from '../state'

export interface ActEnv {
  api: ApiClient
  toast: (text: Shown) => void
  state: State
}

export async function invokeAction(env: ActEnv, button: ActionButton): Promise<void> {
  try {
    const result = await env.api.intent({ type: 'invokeAction', actionId: button.id })
    if (result.ok) openLoginFor(env.state, button.action)
    else env.toast(notice(env.state.locale, result.code, result.params))
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    env.toast(ui('chat.action_failed'))
  }
}
