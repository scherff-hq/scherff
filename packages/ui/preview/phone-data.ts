export interface Conv {
  id: string
  name: string
  initials: string
  color: number
  sub: string
  time: string
  unread: number
  live: boolean
  draft?: string
}

export interface Folder {
  id: string
  name: string
  unread: number
  muted?: boolean
  children: (Folder | Conv)[]
}

export const CONVS: Record<string, Conv> = {
  long: { id: 'long', name: 'Long history', initials: 'LH', color: 2, sub: 'Message 1999 about a failing d…', time: '03:00 PM', unread: 0, live: true },
  gem: {
    id: 'gem',
    name: 'Gemini · Gemini notes',
    initials: 'GN',
    color: 1,
    sub: 'Here is the summary in three bu…',
    time: '02:30 PM',
    unread: 99,
    live: true,
  },
  api: { id: 'api', name: 'API refactor', initials: 'AR', color: 4, sub: 'Done, and the tests pass.', time: '03:10 PM', unread: 3, live: true },
  web: {
    id: 'web',
    name: 'Scherff web panel',
    initials: 'SW',
    color: 3,
    sub: 'This one is the reply target.',
    time: '03:20 PM',
    unread: 0,
    live: true,
    draft: 'Can you also check the',
  },
  lab: { id: 'lab', name: 'Lab experiments', initials: 'LE', color: 6, sub: 'Started, 12 workers running.', time: '02:50 PM', unread: 12, live: true },
  pr: { id: 'pr', name: 'Pull requests', initials: 'PR', color: 5, sub: 'Live', time: '02:20 PM', unread: 0, live: true },
  iss: { id: 'iss', name: 'Issues', initials: 'IS', color: 3, sub: 'Live', time: '02:10 PM', unread: 0, live: true },
}

export const PINNED = ['long', 'gem']

export const TREE: Folder[] = [
  {
    id: 'work',
    name: 'Work',
    unread: 3,
    children: [
      { id: 'f-api', name: 'api', unread: 3, children: [CONVS.api as Conv] },
      { id: 'f-web', name: 'web', unread: 0, children: [CONVS.web as Conv] },
    ],
  },
  { id: 'lab', name: 'Lab', unread: 12, muted: true, children: [CONVS.lab as Conv] },
]

export const PLUGIN: Folder = { id: 'github', name: 'github', unread: 0, children: [CONVS.pr as Conv, CONVS.iss as Conv] }

export const COMMANDS = [
  ['/compact', 'Summarise the conversation to free context'],
  ['/clear', 'Start over with an empty context'],
  ['/model', 'Pick the model for this session'],
  ['/cost', 'Show what this session used'],
]

export const PAST = [
  ['Fix flaky login test', 'work/api', '2h ago'],
  ['Pi camera notes', 'lab', 'Yesterday'],
  ['Release checklist', 'work/web', 'Mon'],
  ['Cleanup old branches', 'github', '3 Dec'],
]

export const QUOTA = [
  {
    machine: 'mac',
    online: true,
    accounts: [
      { label: 'main@x', tags: ['default', 'signed in', 'Max'], session: 42, weekly: 91, resetS: 'resets 17:05', resetW: 'resets Tue 15:30' },
      { label: 'work@x', tags: [], session: 100, weekly: 12, resetS: 'resets 16:00', resetW: '' },
    ],
  },
  { machine: 'pi', online: true, accounts: [{ label: 'pi@x', tags: ['default'], session: 8, weekly: 3, resetS: '', resetW: '' }] },
  { machine: 'old', online: false, accounts: [] },
]
