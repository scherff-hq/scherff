import { expect, test } from 'bun:test'
import { renderUi } from '../render'

test('the animated wrapper grows and shrinks so flex children of the outer view keep their height', async () => {
  const { fillOf } = await import('../../src/ui/Animate.native')
  expect(fillOf({ flex: 1 })).toMatchObject({ flexGrow: 1, flexShrink: 1 })
  expect(fillOf(undefined)).toMatchObject({ flexGrow: 1, flexShrink: 1 })
})

test('the animated wrapper repeats the flex layout of the outer view', async () => {
  const { fillOf } = await import('../../src/ui/Animate.native')
  const fill = fillOf([{ flexDirection: 'row' }, { alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }])
  expect(fill).toMatchObject({ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' })
})

test('the native Animate renders its children inside the wrapper', async () => {
  const { Animate } = await import('../../src/ui/Animate.native')
  const view = renderUi(
    <Animate name="dialogFade" testID="anim" style={{ flex: 1 }}>
      <span data-testid="child">x</span>
    </Animate>,
  )
  expect(view.getByTestId('child').textContent).toBe('x')
})
