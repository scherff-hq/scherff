import { useState } from 'react'
import { ui } from '@scherff/client'
import type { ServerConnection } from '@scherff/client'
import { PaidNote } from './Accounts'
import { ModelChoice, usePickedModel } from './ModelChoice'

export interface ServerPick {
  connection: ServerConnection | undefined
  model: string | undefined
  pick: (connectionId: string, model: string) => void
}

export function useServerPick(connections: ServerConnection[]): ServerPick {
  const [picked, setConnection] = useState<string | undefined>(undefined)
  const connection = connections.find((entry) => entry.id === picked) ?? connections.find((entry) => entry.models.length > 0) ?? connections[0]
  const { model, setModel } = usePickedModel(connection)
  return {
    connection,
    model,
    pick: (connectionId, next) => {
      setConnection(connectionId)
      setModel(next)
    },
  }
}

export function ServerFields({ connections, server }: { connections: ServerConnection[]; server: ServerPick }): React.JSX.Element {
  return (
    <>
      <ModelChoice sources={connections} sourceId={server.connection?.id} model={server.model} pick={server.pick} empty={ui('server.no_models')} />
      <PaidNote testID="ns-paid" text={ui('server.paid')} />
    </>
  )
}
