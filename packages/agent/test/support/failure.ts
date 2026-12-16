import { AgentFailure } from '../../src/index'

export async function failureOf(promise: Promise<unknown>): Promise<AgentFailure> {
  try {
    await promise
  } catch (e) {
    if (e instanceof AgentFailure) return e
    throw e
  }
  throw new Error('expected the promise to reject')
}
