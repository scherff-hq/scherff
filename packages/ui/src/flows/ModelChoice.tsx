import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { data as shown, modelName, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { connectionError } from '../control/Connections'
import { useAppState } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import type { Target } from './Accounts'
import { Choice } from './Choice'

export interface ModelSource {
  models: { id: string; label: string }[]
  error?: string | undefined
}

export function usePickedModel(source: ModelSource | undefined): { model: string | undefined; setModel: (id: string) => void } {
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const model = source?.models.some((entry) => entry.id === picked) === true ? picked : source?.models[0]?.id
  return { model, setModel: setPicked }
}

export function useAccountModel(target: Target): {
  api: NonNullable<Target['accounts'][number]['api']> | undefined
  model: string | undefined
  setModel: (id: string) => void
} {
  const api = target.accounts.find((entry) => entry.id === target.accountId)?.api
  return { api, ...usePickedModel(api) }
}

export function ModelChoice({
  source,
  model,
  setModel,
  empty,
}: {
  source: ModelSource
  model: string | undefined
  setModel: (id: string) => void
  empty: Shown
}): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  return (
    <>
      {source.models.length === 0 ? null : (
        <Choice
          id="ns-model"
          label={ui('models.field')}
          options={source.models.map((entry) => ({ value: entry.id, label: modelName(entry) }))}
          value={model ?? ''}
          onChange={setModel}
        />
      )}
      {model === undefined ? (
        <Txt testID="ns-no-models" style={styles.reason}>
          {shown(source.error === undefined ? empty : `${empty} (${connectionError(locale, source.error)})`)}
        </Txt>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  reason: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
