import { data, modelName, notice, perform, serverAction, serverChatOf, ui } from '@scherff/client'
import type { ActionEnv, ServerChat, Shown } from '@scherff/client'
import type { MenuApi, MenuItem } from '../list/menuTypes'
import type { Point } from '../list/press'

export interface ServerMenuDeps {
  env: ActionEnv
  menu: MenuApi
  confirm: (text: Shown, action: Shown) => Promise<boolean>
  move: ((conversationId: string) => void) | undefined
}

function modelItems({ env }: ServerMenuDeps, chat: ServerChat): MenuItem[] {
  const { conversationId } = chat
  return (env.state.dashboard?.chat?.connections ?? []).flatMap((connection): MenuItem[] => {
    if (connection.models.length === 0) return [{ label: data(`${connection.label} · ${ui('server.no_models')}`), disabled: true, run: () => undefined }]
    return connection.models.map((model) => ({
      label: data(`${connection.label} · ${modelName(model)}`),
      current: connection.id === chat.connectionId && model.id === chat.model,
      run: () => void perform(env, serverAction('model', { conversationId, connectionId: connection.id, model: model.id })),
    }))
  })
}

async function close(deps: ServerMenuDeps, chat: ServerChat): Promise<void> {
  const question = ui(chat.answering ? 'server.close_confirm_busy' : 'server.close_confirm')
  if (await deps.confirm(question, notice(deps.env.state.locale, 'button_close'))) {
    await perform(deps.env, serverAction('close', { conversationId: chat.conversationId }))
  }
}

export function serverChatItems(deps: ServerMenuDeps, conversationId: string, at: Point, back: () => void): MenuItem[] {
  const { env, menu, move } = deps
  const chat = serverChatOf(env.state, conversationId)
  if (chat === undefined) return []
  const change: MenuItem = {
    label: ui('server.change_model'),
    keep: true,
    run: () => {
      menu.show(at, ui('server.change_model'), modelItems(deps, chat), { back })
    },
  }
  const moving: MenuItem[] =
    move === undefined
      ? []
      : [
          {
            label: ui('server.move'),
            disabled: chat.answering,
            run: () => {
              move(conversationId)
            },
          },
        ]
  const stop: MenuItem[] = chat.answering ? [{ label: ui('server.stop'), run: () => void perform(env, serverAction('stop', { conversationId })) }] : []
  return [change, ...moving, ...stop, { label: ui('server.close'), danger: true, run: () => void close(deps, chat) }]
}
