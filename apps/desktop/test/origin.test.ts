import { expect, test } from 'bun:test'
import { withoutOrigin } from '../src/fetch'
import type { Fetcher } from '../src/fetch'

function recorder(): { fetcher: Fetcher; seen: Headers[] } {
  const seen: Headers[] = []
  const fetcher: Fetcher = (_input, init) => {
    seen.push(new Headers(init?.headers))
    return Promise.resolve(new Response('ok'))
  }
  return { fetcher, seen }
}

test('every hub request sent through the plugin carries an empty Origin', async () => {
  const { fetcher, seen } = recorder()
  const guarded = withoutOrigin(fetcher)
  await guarded('https://hub.example.test/pair', { method: 'POST', headers: { 'content-type': 'application/json' } })
  await guarded('https://hub.example.test/api/files/1', { headers: new Headers({ authorization: 'Bearer t', origin: 'tauri://localhost' }) })
  await guarded('https://hub.example.test/api/x', { headers: [['origin', 'tauri://localhost']] })
  await guarded('https://hub.example.test/api/y')
  await guarded(new Request('https://hub.example.test/api/z', { headers: { authorization: 'Bearer t' } }))
  expect(seen).toHaveLength(5)
  for (const headers of seen) expect(headers.get('origin')).toBe('')
  expect(seen[0]?.get('content-type')).toBe('application/json')
  expect(seen[1]?.get('authorization')).toBe('Bearer t')
  expect(seen[4]?.get('authorization')).toBe('Bearer t')
})
