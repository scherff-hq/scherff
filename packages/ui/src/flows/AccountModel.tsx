import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { levelName, modelGroups, nearestLevel, ui } from '@scherff/client'
import type { OfferedModel } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Choice } from './Choice'

const DEFAULT = ''

export function useOfferedModel(models: OfferedModel[] | undefined, last: string | undefined): { model: string | undefined; setModel: (id: string) => void } {
  const [picked, setModel] = useState<string | undefined>(undefined)
  const offered = (id: string | undefined): string | undefined => (models?.some((entry) => entry.id === id) === true ? id : undefined)
  return { model: picked === DEFAULT ? undefined : (offered(picked) ?? offered(last)), setModel }
}

export function AccountModel({
  models,
  model,
  setModel,
}: {
  models: OfferedModel[]
  model: string | undefined
  setModel: (id: string) => void
}): React.JSX.Element {
  const groups = modelGroups(models)
  const group = groups.find((entry) => entry.levels.some((item) => item.id === model))
  const level = group?.levels.find((item) => item.id === model)?.level
  const levels = (group?.levels ?? []).flatMap((item) => (item.level === undefined ? [] : [{ value: item.id, label: levelName(item.level) }]))
  return (
    <>
      <Choice
        id="ns-model"
        label={ui('models.field')}
        options={[{ value: DEFAULT, label: ui('models.default') }, ...groups.map((entry) => ({ value: entry.name, label: entry.name }))]}
        value={group?.name ?? DEFAULT}
        onChange={(name) => {
          const next = groups.find((entry) => entry.name === name)
          setModel(next === undefined ? DEFAULT : (nearestLevel(next, level) ?? DEFAULT))
        }}
      />
      {levels.length < 2 ? null : (
        <>
          <Choice id="ns-level" label={ui('models.level')} options={levels} value={model ?? ''} onChange={setModel} />
          <Txt testID="ns-level-hint" style={styles.hint}>
            {ui('models.level_hint')}
          </Txt>
        </>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
})
