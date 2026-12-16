import type { Block } from '@scherff/sdk'
import type { AskQuestion } from './interaction-store'

export interface ParsedAsk {
  questions: AskQuestion[]
  previews: string[]
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export function parseQuestions(input: unknown): ParsedAsk | undefined {
  if (!isObject(input) || !Array.isArray(input.questions) || input.questions.length === 0) return undefined
  const questions: AskQuestion[] = []
  const previews: string[] = []
  for (const raw of input.questions as unknown[]) {
    if (!isObject(raw) || typeof raw.question !== 'string' || !Array.isArray(raw.options)) return undefined
    const options: AskQuestion['options'] = []
    const shown: string[] = []
    for (const o of raw.options as unknown[]) {
      if (!isObject(o) || typeof o.label !== 'string') return undefined
      if (typeof o.preview === 'string') shown.push(o.preview)
      options.push(typeof o.description === 'string' ? { label: o.label, description: o.description } : { label: o.label })
    }
    questions.push({
      question: raw.question,
      options,
      multiSelect: raw.multiSelect === true,
      ...(typeof raw.header === 'string' ? { header: raw.header } : {}),
      ...(shown.length > 0 ? { preview: true as const } : {}),
    })
    previews.push(shown.join('\n\n'))
  }
  return { questions, previews }
}

export function questionBlock(
  askId: string,
  index: number,
  q: AskQuestion,
  preview: string,
  selected: number[],
  answer: string | undefined,
): Extract<Block, { type: 'question' }> {
  return {
    type: 'question',
    askId,
    index,
    question: q.question,
    ...(q.header === undefined ? {} : { header: q.header }),
    options: q.options,
    multiSelect: q.multiSelect === true,
    preview,
    selected,
    ...(answer === undefined ? {} : { answer }),
  }
}

export function multiAnswer(q: AskQuestion, selected: number[]): string {
  return [...selected]
    .sort((a, b) => a - b)
    .map((i) => q.options[i]?.label ?? '')
    .join(', ')
}
