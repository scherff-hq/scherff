import { useCallback, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { ApiFailure, ui } from '@scherff/client'
import type { VoiceConfigView } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { useSession } from '../session'
import { failureLine } from '../write/voice-control'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn } from './parts'

type Guard = (run: () => Promise<void>) => Promise<void>
type Server = VoiceConfigView['servers'][number]

function useGuard(): Guard {
  const { toast, state } = useSession()
  return useCallback(
    async (run) => {
      try {
        await run()
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error
        toast(failureLine(state.locale, error))
      }
    },
    [toast, state],
  )
}

function ServerRow({
  server,
  ids,
  first,
  last,
  result,
  guard,
  apply,
  shown,
}: {
  server: Server
  ids: string[]
  first: boolean
  last: boolean
  result: string | undefined
  guard: Guard
  apply: (next: VoiceConfigView) => void
  shown: (id: string, text: string) => void
}): React.JSX.Element {
  const { api } = useSession()
  const move = (by: number) => () =>
    guard(async () => {
      const order = ids.filter((id) => id !== server.id)
      order.splice(ids.indexOf(server.id) + by, 0, server.id)
      apply(await api.patchVoiceConfig({ order }))
    })
  const test = () =>
    guard(async () => {
      const done = await api.testVoiceServer(server.id)
      shown(server.id, String(ui('voice.tested', { ms: String(done.ms), text: done.text })))
    })
  const remove = () =>
    guard(async () => {
      apply(await api.removeVoiceServer(server.id))
    })
  return (
    <View testID="voice-server" {...data({ id: server.id })} style={styles.row}>
      <Txt testID="voice-server-label">{server.label}</Txt>
      <Txt testID="voice-server-url" style={styles.dim}>
        {server.url}
      </Txt>
      {server.keyHint === null ? null : (
        <Txt testID="voice-server-key" style={styles.dim}>
          {server.keyHint}
        </Txt>
      )}
      {result === undefined ? null : <Txt testID="voice-server-result">{result}</Txt>}
      <View style={styles.buttons}>
        <Dbtn small testID="voice-up" label={ui('voice.up')} disabled={first} onPress={move(-1)} />
        <Dbtn small testID="voice-down" label={ui('voice.down')} disabled={last} onPress={move(1)} />
        <Dbtn small testID="voice-test" label={ui('voice.test')} onPress={test} />
        <Dbtn small danger testID="voice-remove" label={ui('voice.remove')} onPress={remove} />
      </View>
    </View>
  )
}

function AddForm({ guard, apply }: { guard: Guard; apply: (next: VoiceConfigView) => void }): React.JSX.Element {
  const { api } = useSession()
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const add = () =>
    guard(async () => {
      const next = await api.addVoiceServer({ label: label.trim(), url: url.trim(), ...(key === '' ? {} : { apiKey: key }) })
      setLabel('')
      setUrl('')
      setKey('')
      apply(next)
    })
  return (
    <View testID="voice-add" style={styles.form}>
      <Field testID="voice-label" aria-label={ui('voice.label')} placeholder={String(ui('voice.label'))} value={label} onChangeText={setLabel} />
      <Field testID="voice-url" aria-label={ui('voice.url')} placeholder="https://…" inputMode="url" value={url} onChangeText={setUrl} />
      <Field testID="voice-key" aria-label={ui('voice.key')} placeholder={String(ui('voice.key'))} secureTextEntry value={key} onChangeText={setKey} />
      <Dbtn small testID="voice-add-button" label={ui('voice.add')} disabled={label.trim() === '' || url.trim() === ''} onPress={add} />
    </View>
  )
}

function Options({ config, guard, apply }: { config: VoiceConfigView | undefined; guard: Guard; apply: (next: VoiceConfigView) => void }): React.JSX.Element {
  const { api } = useSession()
  const [language, setLanguage] = useState<string | undefined>(undefined)
  const [prompt, setPrompt] = useState<string | undefined>(undefined)
  const save = () =>
    guard(async () => {
      apply(await api.patchVoiceConfig({ ...(language === undefined ? {} : { language }), ...(prompt === undefined ? {} : { prompt }) }))
      setLanguage(undefined)
      setPrompt(undefined)
    })
  return (
    <View style={styles.form}>
      <Field
        testID="voice-language"
        aria-label={ui('voice.language')}
        placeholder={String(ui('voice.language'))}
        value={language ?? config?.language ?? ''}
        onChangeText={setLanguage}
      />
      <Field
        testID="voice-prompt"
        aria-label={ui('voice.words')}
        placeholder={String(ui('voice.words'))}
        multiline
        value={prompt ?? config?.prompt ?? ''}
        onChangeText={setPrompt}
      />
      <Dbtn small testID="voice-save" label={ui('voice.save')} disabled={language === undefined && prompt === undefined} onPress={save} />
    </View>
  )
}

export function VoiceServers(): React.JSX.Element {
  const { api } = useSession()
  const guard = useGuard()
  const [config, setConfig] = useState<VoiceConfigView | undefined>(undefined)
  const [results, setResults] = useState<Record<string, string>>({})
  useEffect(() => {
    void guard(async () => {
      setConfig(await api.voiceConfig())
    })
  }, [api, guard])
  const servers = config?.servers ?? []
  return (
    <View testID="voice-servers" style={styles.box}>
      <Txt style={styles.title}>{ui('voice.servers')}</Txt>
      {config !== undefined && servers.length === 0 ? (
        <Txt testID="voice-none" style={styles.dim}>
          {ui('voice.none')}
        </Txt>
      ) : null}
      {servers.map((server, index) => (
        <ServerRow
          key={server.id}
          server={server}
          ids={servers.map((item) => item.id)}
          first={index === 0}
          last={index === servers.length - 1}
          result={results[server.id]}
          guard={guard}
          apply={setConfig}
          shown={(id, text) => {
            setResults((current) => ({ ...current, [id]: text }))
          }}
        />
      ))}
      <AddForm guard={guard} apply={setConfig} />
      <Options config={config} guard={guard} apply={setConfig} />
      <Txt testID="voice-privacy" style={styles.dim}>
        {ui('voice.privacy')}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { gap: 10, width: '100%' },
  title: { fontSize: 14, fontWeight: '600' },
  dim: { fontSize: 13, color: tokens.color.dim },
  row: { gap: 4, backgroundColor: tokens.color.field, borderRadius: 12, padding: 10 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  form: { gap: 8 },
})
