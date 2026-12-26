import type { Exec } from '../util/exec'

const TITLE = 'Teach auto mode about your environment?'
const FOOTER = /^enter to confirm\s*·\s*esc to cancel$/i
const RULE = /^─{8,}/
const PRESS_ATTEMPTS = 3
const CLOSE_POLLS = 10
const CLOSE_POLL_MS = 100

function isSetupOffer(screen: string): boolean {
  const lines = screen
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  const footer = lines.findLastIndex((line) => FOOTER.test(line))
  return lines.lastIndexOf(TITLE, footer) >= 0 && RULE.test(lines[footer + 1] ?? '')
}

export async function closeSetupOffer(exec: Exec, sleep: (ms: number) => Promise<void>, pane: string): Promise<void> {
  const isShown = async (): Promise<boolean> => {
    const r = await exec(['tmux', 'capture-pane', '-p', '-t', pane])
    return r.code === 0 && isSetupOffer(r.out)
  }
  let shown = await isShown()
  for (let attempt = 0; attempt < PRESS_ATTEMPTS && shown; attempt++) {
    await exec(['tmux', 'send-keys', '-t', pane, 'Escape'])
    for (let poll = 0; poll < CLOSE_POLLS && shown; poll++) {
      await sleep(CLOSE_POLL_MS)
      shown = await isShown()
    }
  }
}
