import { expect, test } from 'bun:test'
import { pageNavigation } from '../../src/terminal/navigation'

test('the terminal page keeps its own document and sends web links out of the view', () => {
  expect(pageNavigation('about:blank')).toBe('stay')
  expect(pageNavigation('data:text/html;base64,AAAA')).toBe('stay')
  expect(pageNavigation('https://evil.example/x')).toBe('external')
  expect(pageNavigation('HTTP://evil.example/x')).toBe('external')
  expect(pageNavigation('intent://x#Intent;end')).toBe('block')
  expect(pageNavigation('javascript:alert(1)')).toBe('block')
})
