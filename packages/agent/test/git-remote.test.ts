import { describe, expect, test } from 'bun:test'
import { githubRepoName, normalizeRemote, sameRemote, validSessionId, wipRef } from '../src/index'
import { SID, SID8 } from './support/git'

describe('remote addresses', () => {
  test('remote urls compare across ssh and https forms', () => {
    expect(normalizeRemote('git@github.com:e/demo.git')).toBe('github.com/e/demo')
    expect(sameRemote('git@github.com:e/demo.git', 'https://github.com/e/demo')).toBe(true)
    expect(sameRemote('ssh://git@GitHub.com:22/e/demo.git', 'https://token@github.com/e/demo.git/')).toBe(true)
    expect(sameRemote('git@github.com:e/demo.git', 'git@github.com:e/blog.git')).toBe(false)
    expect(sameRemote('/tmp/x/remote.git', 'file:///tmp/x/remote.git')).toBe(true)
  })

  test('only plain github addresses give a repository name', () => {
    expect(githubRepoName('https://github.com/o/demo.git')).toBe('demo')
    expect(githubRepoName('git@github.com:o/demo')).toBe('demo')
    expect(githubRepoName('https://gitlab.com/o/demo')).toBeUndefined()
    expect(githubRepoName('https://github.com/o/..')).toBeUndefined()
    expect(githubRepoName('https://github.com/o/-x')).toBeUndefined()
    expect(githubRepoName('https://github.com/o/a/b')).toBeUndefined()
  })

  test('session ids must be uuids and the wip ref uses the first eight characters', () => {
    expect(validSessionId(SID)).toBe(true)
    expect(validSessionId('../../etc/passwd')).toBe(false)
    expect(wipRef(SID)).toBe(`scherff/wip/${SID8}`)
  })
})
