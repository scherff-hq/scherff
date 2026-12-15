import { Launcher, type LauncherOptions } from '../../src/index'
import { execOf, stepClock } from './exec'

export const TAG = 'abcd1234-5678-4abc-9def-0123456789ab'

export function setup(panes: string[], registered?: (tag: string) => boolean, path?: string) {
  const calls: string[][] = []
  let i = 0
  const exec = execOf((cmd) => {
    calls.push(cmd)
    if (cmd[1] === 'capture-pane') return { code: 0, out: panes[Math.min(i++, panes.length - 1)] ?? '' }
    return { code: 0, out: '' }
  })
  const clock = stepClock()
  const options: LauncherOptions = { sleep: clock.sleep, now: clock.now, newId: () => TAG, home: '/h/scherff' }
  if (registered) options.registered = registered
  if (path) options.path = path
  const launcher = new Launcher(exec, '/w/claude-scherff', options)
  return { launcher, calls, time: clock.time }
}

export const keys = (calls: string[][]) => calls.filter((c) => c[1] === 'send-keys').map((c) => c.slice(4))
