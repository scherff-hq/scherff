import { stdioLaunchPlan } from './stdio'
import { scherffHome } from '../config/home'

export async function runToolkitExec(name: string | undefined, env: Record<string, string | undefined>): Promise<number> {
  if (name === undefined) {
    process.stderr.write('usage: toolkit-exec.ts <name>\n')
    return 2
  }
  let plan
  try {
    plan = stdioLaunchPlan(scherffHome(env), name, env)
  } catch (e) {
    process.stderr.write(`toolkit-exec: cannot start ${name}: ${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
  const child = Bun.spawn(plan.cmd, { env: plan.env, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => {
      child.kill(signal)
    })
  return await child.exited
}
