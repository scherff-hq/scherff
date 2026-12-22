import { describe, expect, test } from 'bun:test'
import { chooseConnectionModel, type AccountApi, type ConnectionModel } from '../src/index'

const BIG: ConnectionModel = { id: 'big', label: 'Big' }
const SMALL: ConnectionModel = { id: 'small', label: 'Small' }
const gemini = (models: ConnectionModel[], error?: string): AccountApi => ({ kind: 'gemini', models, ...(error === undefined ? {} : { error }) })

describe('chooseConnectionModel', () => {
  test('has no say for ordinary and anthropic accounts', () => {
    expect(chooseConnectionModel(undefined, 'big')).toBeUndefined()
    expect(chooseConnectionModel({ kind: 'anthropic', models: [] }, 'big')).toBeUndefined()
    expect(chooseConnectionModel({ kind: '', models: [BIG] }, 'big')).toBeUndefined()
  })

  test('takes the wanted model when offered, else the only one', () => {
    expect(chooseConnectionModel(gemini([BIG, SMALL]), 'small')).toEqual({ model: SMALL })
    expect(chooseConnectionModel({ kind: 'openai', models: [SMALL] }, 'gone')).toEqual({ model: SMALL })
    expect(chooseConnectionModel(gemini([SMALL], 'connection_unreachable'), undefined)).toEqual({ model: SMALL })
  })

  test('refuses with the error of the list when there is none, else asks for a model', () => {
    expect(chooseConnectionModel(gemini([BIG, SMALL]), 'gone')).toEqual({ refusal: 'connection_model_required' })
    expect(chooseConnectionModel(gemini([BIG, SMALL], 'connection_key_rejected'), undefined)).toEqual({ refusal: 'connection_model_required' })
    expect(chooseConnectionModel(gemini([]), 'big')).toEqual({ refusal: 'connection_model_required' })
    expect(chooseConnectionModel(gemini([], 'connection_key_rejected'), 'big')).toEqual({ refusal: 'connection_key_rejected' })
    expect(chooseConnectionModel(gemini([], 'something new'), 'big')).toEqual({ refusal: 'connection_model_required' })
  })
})
