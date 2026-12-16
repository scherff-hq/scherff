export interface MessageRef {
  text: number[]
  files: number[]
}

export function formatMessageRef(ref: MessageRef): string {
  return [...ref.text.map(String), ...ref.files.map((id) => `f${String(id)}`)].join(',')
}

export function parseMessageRef(value: string): MessageRef {
  const ref: MessageRef = { text: [], files: [] }
  for (const entry of value.split(',')) {
    const id = Number(entry.replace(/^f/, ''))
    if (!Number.isInteger(id)) continue
    if (entry.startsWith('f')) ref.files.push(id)
    else ref.text.push(id)
  }
  return ref
}
