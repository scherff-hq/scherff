import { expect, test } from 'bun:test'
import { controlSpawner } from '../src/index'

test('writing to a control process that already exited does not raise an unhandled rejection', async () => {
  const seen: unknown[] = []
  const on = (reason: unknown): void => {
    seen.push(reason)
  }
  process.on('unhandledRejection', on)
  try {
    const proc = controlSpawner(['sh', '-c', 'exit 0', 'sh'])('s')
    await proc.exited
    for (let i = 0; i < 20; i++) proc.write('send-keys -t s -H 61\n')
    await Bun.sleep(100)
    expect(seen).toEqual([])
  } finally {
    process.off('unhandledRejection', on)
  }
})

test('a failed write kills the control process', async () => {
  const proc = controlSpawner(['sh', '-c', 'exec 0<&-; sleep 5', 'sh'])('s')
  await Bun.sleep(100)
  for (let i = 0; i < 5; i++) proc.write('x'.repeat(100_000))
  const result = await Promise.race([proc.exited.then(() => 'exited'), Bun.sleep(2000).then(() => 'alive')])
  proc.kill()
  expect(result).toBe('exited')
})
