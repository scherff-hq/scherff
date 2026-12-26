import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { data as shown, modelName, ui } from '@scherff/client'
import type { OfferedModel, Shown } from '@scherff/client'
import { connectionError } from '../control/Connections'
import { useAppState } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { AccountModel, useOfferedModel } from './AccountModel'
import type { Target } from './Accounts'
import { Choice } from './Choice'

export interface ModelSource {
  id: string
  label: string
  models: { id: string; label: string }[]
  error?: string | undefined
}

export function usePickedModel(source: ModelSource | undefined): { model: string | undefined; setModel: (id: string) => void } {
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const model = source?.models.some((entry) => entry.id === picked) === true ? picked : source?.models[0]?.id
  return { model, setModel: setPicked }
}

export interface AccountModelPick {
  connections: ModelSource[] | undefined
  connectionId: string | undefined
  models: OfferedModel[] | undefined
  model: string | undefined
  setModel: (id: string) => void
  pickConnected: (connectionId: string, model: string) => void
}

export function useAccountModel(target: Target): AccountModelPick {
  const account = target.accounts.find((entry) => entry.id === target.accountId)
  const connections = target.connected
    ? target.accounts.flatMap((entry) => (entry.api === undefined ? [] : [{ id: entry.id, label: entry.label, ...entry.api }]))
    : undefined
  const paid = usePickedModel(connections?.find((entry) => entry.id === target.accountId))
  const offered = useOfferedModel(account?.models, account?.lastModel)
  return {
    connections,
    connectionId: target.accountId,
    models: account?.models,
    ...(connections === undefined ? offered : paid),
    pickConnected: (connectionId, model) => {
      target.pickAccount(connectionId)
      paid.setModel(model)
    },
  }
}

export function AccountModelChoice({ choice }: { choice: AccountModelPick }): React.JSX.Element | null {
  const { connections, connectionId, models, model, setModel, pickConnected } = choice
  if (connections !== undefined)
    return <ModelChoice sources={connections} sourceId={connectionId} model={model} pick={pickConnected} empty={ui('models.no_models')} />
  return models === undefined ? null : <AccountModel models={models} model={model} setModel={setModel} />
}

interface ModelChoiceProps {
  sources: ModelSource[]
  sourceId: string | undefined
  model: string | undefined
  pick: (sourceId: string, model: string) => void
  empty: Shown
}

const keyOf = (sourceId: string | undefined, model: string | undefined): string => JSON.stringify([sourceId, model])

export function ModelChoice({ sources, sourceId, model, pick, empty }: ModelChoiceProps): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const reason = (error: string | undefined): string => (error === undefined ? empty : `${empty} (${connectionError(locale, error)})`)
  const options = sources.flatMap((source) =>
    source.models.length === 0
      ? [{ value: keyOf(source.id, undefined), label: reason(source.error), group: source.label, disabled: true }]
      : source.models.map((entry) => ({ value: keyOf(source.id, entry.id), label: modelName(entry), group: source.label })),
  )
  if (sources.every((source) => source.models.length === 0))
    return (
      <Txt testID="ns-no-models" style={styles.reason}>
        {shown(sources.map((source) => `${source.label}: ${reason(source.error)}`).join('\n'))}
      </Txt>
    )
  return (
    <Choice
      id="ns-model"
      label={ui('models.field')}
      options={options}
      value={keyOf(sourceId, model)}
      onChange={(value) => {
        const source = sources.find((entry) => entry.models.some((item) => keyOf(entry.id, item.id) === value))
        const entry = source?.models.find((item) => keyOf(source.id, item.id) === value)
        if (source !== undefined && entry !== undefined) pick(source.id, entry.id)
      }}
    />
  )
}

const styles = StyleSheet.create({
  reason: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
