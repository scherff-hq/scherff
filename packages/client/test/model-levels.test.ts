import { afterEach, expect, test } from 'bun:test'
import { modelGroups, modelTitle, nearestLevel, setUiLocale } from '../src/index'

afterEach(() => {
  setUiLocale('en')
})

const MODELS = [
  { id: 'helium-high', label: 'Helium (High)' },
  { id: 'helium-low', label: 'Helium (Low)' },
  { id: 'helium-medium', label: 'Helium (Medium)' },
  { id: 'nova', label: 'Nova (Preview)' },
  { id: 'plain', label: '' },
]

test('models that differ only in their level become one model with ordered levels', () => {
  expect(modelGroups(MODELS)).toEqual([
    {
      name: 'Helium',
      levels: [
        { id: 'helium-low', level: 'low' },
        { id: 'helium-medium', level: 'medium' },
        { id: 'helium-high', level: 'high' },
      ],
    },
    { name: 'Nova (Preview)', levels: [{ id: 'nova', level: undefined }] },
    { name: 'plain', levels: [{ id: 'plain', level: undefined }] },
  ])
})

test('changing the model keeps the level when it exists, else takes the middle one', () => {
  const [helium, nova] = modelGroups(MODELS)
  if (helium === undefined || nova === undefined) throw new Error('two models expected')
  expect(nearestLevel(helium, 'low')).toBe('helium-low')
  expect(nearestLevel(helium, 'max')).toBe('helium-medium')
  expect(nearestLevel(nova, 'low')).toBe('nova')
})

test('a model is named with its level in the chosen language, an unlisted one by its id', () => {
  setUiLocale('tr')
  expect(String(modelTitle(MODELS, 'helium-low'))).toBe('Helium · düşük')
  expect(String(modelTitle(MODELS, 'nova'))).toBe('Nova (Preview)')
  expect(String(modelTitle(MODELS, 'gone'))).toBe('gone')
})
