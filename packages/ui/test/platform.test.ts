import { expect, test } from 'bun:test'
import { flavour } from './fixtures/variant'
import { webSpecifiers } from '../web/resolve'

test('a sibling web file wins over the plain file when a test imports a platform split module', () => {
  expect(flavour).toBe('web')
})

test('only relative imports that have a web sibling are rewritten', () => {
  const source = "import { a } from './variant'\nimport { b } from './missing'\nimport c from 'react'\nexport * from './variant'\n"
  const rewritten = webSpecifiers(source, `${import.meta.dir}/fixtures/user.ts`)
  expect(rewritten).toContain("from './variant.web'")
  expect(rewritten).toContain("from './missing'")
  expect(rewritten).toContain("from 'react'")
  expect(rewritten.match(/variant\.web/g)).toHaveLength(2)
})
