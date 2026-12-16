import { expect, test } from 'bun:test'
import { multiAnswer, parseQuestions } from '../../src/index'

test('a question with previews keeps the flag and the preview text, one without has neither', () => {
  const parsed = parseQuestions({
    questions: [
      {
        question: 'Layout?',
        options: [
          { label: 'A', preview: 'x' },
          { label: 'B', preview: 'y' },
        ],
      },
      { question: 'Q?', options: [{ label: 'A' }] },
    ],
  })
  expect(parsed?.questions[0]?.preview).toBe(true)
  expect(parsed?.questions[1]?.preview).toBeUndefined()
  expect(parsed?.previews).toEqual(['x\n\ny', ''])
})

test('header, description and multiSelect are carried over and multiSelect defaults to false', () => {
  const parsed = parseQuestions({
    questions: [
      { question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a', extra: 1 }, { label: 'B' }] },
      { question: 'R?', options: [] },
    ],
  })
  expect(parsed?.questions).toEqual([
    { question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a' }, { label: 'B' }] },
    { question: 'R?', multiSelect: false, options: [] },
  ])
})

test('anything that is not a non-empty list of well formed questions is refused', () => {
  for (const input of [
    undefined,
    null,
    'x',
    {},
    { questions: [] },
    { questions: 'x' },
    { questions: [{ options: [] }] },
    { questions: [{ question: 'Q?' }] },
    { questions: [{ question: 'Q?', options: [{}] }] },
    { questions: [{ question: 'Q?', options: [{ label: 'A' }] }, 5] },
  ]) {
    expect(parseQuestions(input)).toBeUndefined()
  }
})

test('a multi answer lists the labels of the selected options in order', () => {
  const q = { question: 'Q?', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], multiSelect: true }
  expect(multiAnswer(q, [2, 0])).toBe('A, C')
  expect(multiAnswer(q, [])).toBe('')
})
