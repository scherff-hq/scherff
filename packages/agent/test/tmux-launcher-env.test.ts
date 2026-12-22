import { describe, expect, test } from 'bun:test'
import { READY_NEEDLE } from '../src/index'
import { argv } from './support/exec'
import { TAG, setup } from './support/launcher'

describe('launcher account and resume argv', () => {
  test('passes SCHERFF_ACCOUNT for any chosen account, including the default one', async () => {
    const a = setup([READY_NEEDLE])
    await a.launcher.startNew('/x/demo', 'feat', 'w1')
    expect(a.calls[0]).toEqual([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '200',
      '-y',
      '50',
      '-s',
      'scherff-abcd1234',
      '-c',
      '/x/demo',
      '-e',
      'SCHERFF_ACCOUNT=w1',
      '-e',
      `SCHERFF_TAG=${TAG}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      'SCHERFF_DIR=/h/scherff',
      '/w/claude-scherff',
      '-n',
      'feat',
    ])
    const r = setup([READY_NEEDLE])
    await r.launcher.resume('/x/demo', 'sess-1', 'h2')
    expect(r.calls[0]).toEqual([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '200',
      '-y',
      '50',
      '-s',
      'scherff-abcd1234',
      '-c',
      '/x/demo',
      '-e',
      'SCHERFF_ACCOUNT=h2',
      '-e',
      `SCHERFF_TAG=${TAG}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      'SCHERFF_DIR=/h/scherff',
      '/w/claude-scherff',
      '--resume',
      'sess-1',
    ])
    const d = setup([READY_NEEDLE])
    await d.launcher.resume('/x/demo', 'sess-1', 'default')
    expect(d.calls[0]).toContain('SCHERFF_ACCOUNT=default')
    expect(d.launcher.expected.get(TAG)).toEqual({ sessionId: 'sess-1', account: 'default' })
    const n = setup([READY_NEEDLE])
    await n.launcher.resume('/x/demo', 'sess-1')
    expect(argv(n.calls).some((c) => c.startsWith('SCHERFF_ACCOUNT'))).toBe(false)
  })

  test('resume passes --resume and no name', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.resume('/x/demo', 'sess-1')
    expect(calls[0]).toEqual([
      'tmux',
      'new-session',
      '-d',
      '-x',
      '200',
      '-y',
      '50',
      '-s',
      'scherff-abcd1234',
      '-c',
      '/x/demo',
      '-e',
      `SCHERFF_TAG=${TAG}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      'SCHERFF_DIR=/h/scherff',
      '/w/claude-scherff',
      '--resume',
      'sess-1',
    ])
  })

  test('resume with a name passes it as -n and remembers it for the pane', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.resume('/x/demo', 'sess-1', undefined, 'plan 2')
    expect(calls[0]?.slice(-4)).toEqual(['--resume', 'sess-1', '-n', 'plan 2'])
    expect(launcher.expected.get(TAG)).toEqual({ sessionId: 'sess-1', name: 'plan 2' })
  })
})

describe('launcher model', () => {
  const tail = (call: string[] | undefined) => call?.slice(call.indexOf('/w/claude-scherff') + 1)
  const modelVars = (call: string[] | undefined) => call?.filter((a) => a.startsWith('SCHERFF_MODEL_'))

  test('resume passes the model and what is known about it', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.resume('/x/demo', 'sess-1', 'c1', 'plan', { id: 'm1', context: 64000, output: 8000 })
    expect(tail(calls[0])).toEqual(['--resume', 'sess-1', '-n', 'plan', '--model', 'm1'])
    expect(modelVars(calls[0])).toEqual(['SCHERFF_MODEL_CONTEXT=64000', 'SCHERFF_MODEL_OUTPUT=8000'])
  })

  test('startNew passes only the known limits', async () => {
    const { launcher, calls } = setup([READY_NEEDLE])
    await launcher.startNew('/x/demo', undefined, 'c1', { id: 'm1', output: 8000 })
    expect(tail(calls[0])).toEqual(['--model', 'm1'])
    expect(modelVars(calls[0])).toEqual(['SCHERFF_MODEL_OUTPUT=8000'])
  })
})
