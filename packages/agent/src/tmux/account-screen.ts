export interface AccountScreenStep {
  screen: string
  key: 'Up' | 'Down' | 'Enter'
}

interface AccountScreen {
  title: RegExp
  footer: RegExp
  choice: RegExp
}

const SCREENS: AccountScreen[] = [
  { title: /^This session belongs to another account$/, footer: /^enter to confirm\s*·\s*esc to exit$/i, choice: /^Copy to / },
  { title: /^Copy this session to .+\?$/, footer: /^enter to confirm\s*·\s*esc to cancel$/i, choice: /^Continue$/ },
]

const CURSOR = /^❯\s*/

function stepOn({ title, footer, choice }: AccountScreen, lines: string[]): AccountScreenStep | undefined {
  const top = lines.findLastIndex((line) => title.test(line))
  if (top < 0 || !footer.test(lines.at(-1) ?? '')) return undefined
  const dialog = lines.slice(top)
  const selected = dialog.findLastIndex((line) => CURSOR.test(line))
  const wanted = dialog.findLastIndex((line) => choice.test(line.replace(CURSOR, '')))
  if (selected < 0 || wanted < 0) return undefined
  const key = selected === wanted ? 'Enter' : selected < wanted ? 'Down' : 'Up'
  return { screen: dialog[0] ?? '', key }
}

export function accountScreenStep(pane: string): AccountScreenStep | undefined {
  const lines = pane
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  for (const screen of SCREENS) {
    const step = stepOn(screen, lines)
    if (step !== undefined) return step
  }
  return undefined
}
