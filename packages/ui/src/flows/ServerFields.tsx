import { useState } from 'react'
import { ui } from '@scherff/client'
import type { ServerConnection } from '@scherff/client'
import { PaidNote } from './Accounts'
import { Choice } from './Choice'
import { ModelChoice, usePickedModel } from './ModelChoice'

export interface ServerPick {
  connection: ServerConnection | undefined
  model: string | undefined
  setModel: (id: string) => void
  setConnection: (id: string) => void
}

export function useServerPick(connections: ServerConnection[]): ServerPick {
  const [picked, setConnection] = useState<string | undefined>(undefined)
  const connection = connections.find((entry) => entry.id === picked) ?? connections[0]
  return { connection, setConnection, ...usePickedModel(connection) }
}

export function ServerFields({ connections, pick }: { connections: ServerConnection[]; pick: ServerPick }): React.JSX.Element {
  const { connection, model, setModel, setConnection } = pick
  return (
    <>
      <Choice
        id="ns-connection"
        label={ui('server.connection')}
        options={connections.map((entry) => ({ value: entry.id, label: entry.label }))}
        value={connection?.id ?? ''}
        onChange={setConnection}
      />
      {connection === undefined ? null : <ModelChoice source={connection} model={model} setModel={setModel} empty={ui('server.no_models')} />}
      <PaidNote testID="ns-paid" text={ui('server.paid')} />
    </>
  )
}
