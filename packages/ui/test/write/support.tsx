import { fireEvent } from '@testing-library/react'
import { act, chatRig, CONV, flush, message, ulid } from '../chat/support'

export { act, CONV, flush, message, ulid }

type Rig = ReturnType<typeof chatRig>

export function input(rig: Rig): HTMLTextAreaElement {
  return rig.view.getByTestId('composer-input') as HTMLTextAreaElement
}

export function type(rig: Rig, text: string): void {
  act(() => {
    fireEvent.change(input(rig), { target: { value: text } })
  })
}

export function key(rig: Rig, name: string, extra: { shiftKey?: boolean } = {}): void {
  act(() => {
    fireEvent.keyDown(input(rig), { key: name, ...extra })
  })
}

export function click(node: Element | null): void {
  if (node === null) throw new Error('missing node')
  act(() => {
    fireEvent.click(node)
  })
}

export async function tool(rig: Rig, id: string, name: 'tool-reply' | 'tool-edit'): Promise<void> {
  const row = rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id') === id)
  if (row === undefined) throw new Error('missing row')
  act(() => {
    fireEvent.mouseEnter(row)
  })
  await flush()
  click(row.querySelector(`[data-testid="${name}"]`))
}

export const intentsOf = (rig: Rig) => rig.intents().map((call) => call.body as Record<string, unknown>)
