import { expect } from 'bun:test'
import { HandoffFavorites, Tracker } from '../../src/index'
import { until } from '../support/helpers'
import { agentFor, newLinks } from '../support/links'
import { eachStore } from '../support/stores'

const LIST = [{ label: 'r', path: '/s/r', repo: 'git@github.com:o/r.git' }]

async function parts(env: Parameters<Parameters<typeof eachStore>[1]>[0]) {
  const store = await env.open()
  const tracker = new Tracker(() => undefined)
  const { links } = newLinks()
  const favorites = new HandoffFavorites({ store, links, tracker })
  const stop = favorites.attach()
  return { store, tracker, links, favorites, stop }
}

eachStore('the favorites of a machine are saved on hello and on every favorites message', async (env) => {
  const { store, tracker, links, favorites } = await parts(env)
  const agent = agentFor('srv', { favorites: LIST })
  links.connect(agent.conn)
  await tracker.settled()
  expect(JSON.parse((await store.settings.get('favorites.srv')) ?? 'null')).toEqual(LIST)
  const more = [...LIST, { label: 'z', path: '/s/z' }]
  agent.send({ type: 'favorites', favorites: more })
  await until(async () => (await store.settings.get('favorites.srv'))?.includes('/s/z') === true)
  expect(await favorites.of('srv')).toEqual(more)
})

eachStore('a machine that was never connected since the core started answers with the saved favorites', async (env) => {
  const first = await parts(env)
  first.links.connect(agentFor('srv', { favorites: LIST }).conn)
  await first.tracker.settled()
  const second = new HandoffFavorites({ store: first.store, links: newLinks().links, tracker: new Tracker(() => undefined) })
  expect(await second.of('srv')).toEqual(LIST)
  expect(await second.of('unknown')).toEqual([])
})

eachStore('a connected machine is authoritative even with an empty list and a dropped one keeps its last list', async (env) => {
  const { store, tracker, links, favorites } = await parts(env)
  await store.settings.set('favorites.srv', JSON.stringify(LIST))
  const agent = agentFor('srv', { favorites: [] })
  links.connect(agent.conn)
  await tracker.settled()
  expect(await favorites.of('srv')).toEqual([])
  const keep = agentFor('mac', { favorites: LIST })
  links.connect(keep.conn)
  await tracker.settled()
  keep.side.close()
  await until(() => !links.isOnline('mac'))
  expect(await favorites.of('mac')).toEqual(LIST)
})

eachStore('a damaged saved list is ignored', async (env) => {
  const { store, favorites } = await parts(env)
  await store.settings.set('favorites.srv', '{not json')
  expect(await favorites.of('srv')).toEqual([])
  await store.settings.set('favorites.srv', JSON.stringify([{ label: 1 }]))
  expect(await favorites.of('srv')).toEqual([])
})
