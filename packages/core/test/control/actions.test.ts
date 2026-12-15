import { expect } from 'bun:test'
import { actionSchema } from '@scherff/sdk'
import { createPluginActions } from '../../src/index'
import { eachStore } from '../support/stores'
import { alarmRig } from '../alarms/support'

const noop = (): void => undefined

const types = (): string[] => actionSchema.options.map((option) => option.shape.type.value)

eachStore('every action has exactly one handler', async (env) => {
  const r = await alarmRig(env)
  const maps = [r.input.actions, r.interactions.actions, r.control.actions, r.alarms.actions, createPluginActions(() => noop).handlers]
  const handled = maps.flatMap((m) => Object.keys(m))
  expect(handled.filter((type, i) => handled.indexOf(type) !== i)).toEqual([])
  expect(types().filter((type) => !handled.includes(type))).toEqual([])
  expect(handled.filter((type) => !types().includes(type))).toEqual([])
})
