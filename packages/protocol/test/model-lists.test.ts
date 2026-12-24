import { expect, test } from 'bun:test'
import { readAnthropicModels, readGeminiModels } from '../src/index'

test('an Anthropic model list gives ids and names and skips broken rows', () => {
  expect(readAnthropicModels([{ id: 'claude-a', display_name: 'Claude A' }, { id: 'claude-b' }, { display_name: 'x' }, 7])).toEqual([
    { id: 'claude-a', label: 'Claude A' },
    { id: 'claude-b', label: 'claude-b' },
  ])
})

test('a Gemini model list keeps only text models with their limits', () => {
  const methods = ['generateContent']
  const rows = [
    { name: 'models/gemini-2', displayName: 'Gemini 2', inputTokenLimit: 1000, outputTokenLimit: 100, supportedGenerationMethods: methods },
    { name: 'models/gemini-embedding', supportedGenerationMethods: methods },
    { name: 'models/other', supportedGenerationMethods: methods },
    { name: 'models/gemini-chat', supportedGenerationMethods: [] },
  ]
  expect(readGeminiModels({ models: rows })).toEqual([{ id: 'gemini-2', label: 'Gemini 2', context: 1000, output: 100 }])
  expect(readGeminiModels('nonsense')).toEqual([])
})
