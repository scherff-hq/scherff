import { expect } from 'bun:test'
import { actionSchema } from '@scherff/sdk'
import { PermissionGuard, createConnectionSecrets, createGuardSecrets, createPluginActions } from '../../src/index'
import { moduleActions } from '../../src/assemble'
import { eachStore } from '../support/stores'
import { alarmRig } from '../alarms/support'
import { ready } from '../jobs/support'

const noop = (): void => undefined

const types = (): string[] => actionSchema.options.map((option) => option.shape.type.value)

eachStore('every action has exactly one handler', async (env) => {
  const r = await alarmRig(env)
  const j = await ready(env)
  const maps = moduleActions({
    input: r.input,
    interactions: r.interactions,
    guard: {
      actions: new PermissionGuard({
        settings: r.store.settings,
        secrets: createGuardSecrets(env.home),
        connectionSecrets: createConnectionSecrets(env.home),
        directory: r.directory,
        log: noop,
      }).actions(),
    },
    control: r.control,
    alarms: r.alarms,
    jobs: j.jobs,
    plugins: createPluginActions(() => noop),
  })
  const handled = maps.flatMap((m) => Object.keys(m))
  expect(handled.filter((type, i) => handled.indexOf(type) !== i)).toEqual([])
  expect(types().filter((type) => !handled.includes(type))).toEqual([])
  expect(handled.filter((type) => !types().includes(type))).toEqual([])
})
