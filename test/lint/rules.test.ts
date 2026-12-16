import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ESLint } from 'eslint'

const root = join(import.meta.dir, '..', '..')
const timeout = 30_000
const fixtures = join(import.meta.dir, 'fixtures')

const eslint = new ESLint({
  cwd: root,
  ignore: false,
  overrideConfig: {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['packages/*/src/*.ts', 'packages/*/test/*.ts'],
          defaultProject: 'tsconfig.json',
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 100,
        },
      },
    },
  },
})

async function ruleIds(fixture: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(readFileSync(join(fixtures, fixture), 'utf8'), { filePath: join(root, filePath) })
  return (result?.messages ?? []).map((message) => message.ruleId ?? `fatal: ${message.message}`)
}

const cases: [string, string, string][] = [
  ['any.ts', 'packages/core/src/any.ts', '@typescript-eslint/no-explicit-any'],
  ['long.ts', 'packages/core/src/long.ts', 'max-lines'],
  ['long-function.ts', 'packages/core/src/fn.ts', 'max-lines-per-function'],
  ['branchy.ts', 'packages/core/src/branchy.ts', 'complexity'],
  ['core-imports-adapter.ts', 'packages/core/src/bad-import.ts', 'boundaries/dependencies'],
  ['agent-imports-core.ts', 'packages/agent/src/bad-import.ts', 'boundaries/dependencies'],
  ['protocol-imports-sdk.ts', 'packages/protocol/src/bad-import.ts', 'boundaries/dependencies'],
  ['sdk-imports-core.ts', 'packages/sdk/src/bad-import.ts', 'boundaries/dependencies'],
  ['core-test-imports-adapter.ts', 'packages/core/test/x.test.ts', 'boundaries/dependencies'],
  ['adapter-relative-agent.ts', 'packages/adapter-web/src/bad-import.ts', 'boundaries/dependencies'],
  ['sdk-reexports-core.ts', 'packages/sdk/src/bad-export.ts', 'boundaries/dependencies'],
  ['agent-dynamic-core.ts', 'packages/agent/src/bad-dynamic.ts', 'boundaries/dependencies'],
  ['newpkg-imports-core.ts', 'packages/newpkg/src/index.ts', 'boundaries/no-unknown-files'],
]

for (const [fixture, filePath, rule] of cases) {
  test(
    `${fixture} reports only ${rule}`,
    async () => {
      expect(await ruleIds(fixture, filePath)).toEqual([rule])
    },
    timeout,
  )
}

test(
  'adapter-web may import sdk',
  async () => {
    expect(await ruleIds('adapter-web-imports-sdk.ts', 'packages/adapter-web/src/ok.ts')).toEqual([])
  },
  timeout,
)
