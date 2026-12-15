import { API, CLOSED, LAB, LONG, WEB } from '../ids'
import { chatSel, contextMenu, holdRoute, newest, openChat, row, scrollMessage, scrollToOldest, scrollUp } from './helpers'
import type { Screen } from './session'

const BLOCK_STOPS: [string, number][] = [
  ['blocks-markdown', 3],
  ['blocks-table', 5],
  ['blocks-status', 7],
  ['blocks-question', 8],
  ['blocks-permission', 9],
  ['blocks-notice-context', 11],
  ['blocks-subagents-held', 12],
  ['blocks-files', 14],
  ['blocks-authors', 18],
]

export const readScreens: Screen[] = [
  {
    group: 'read',
    name: 'chat-bottom',
    async run(s) {
      await openChat(s, WEB)
      await s.snap('chat-bottom')
    },
  },
  {
    group: 'read',
    name: 'blocks',
    async run(s) {
      await openChat(s, WEB)
      for (const [name, index] of BLOCK_STOPS) {
        await scrollMessage(s, index)
        await s.snap(name)
      }
    },
  },
  {
    group: 'read',
    name: 'chat-skeleton',
    async run(s) {
      await s.open()
      const release = await holdRoute(s, '**/api/messages*')
      await row(s, LAB).click()
      await s.page.waitForSelector(chatSel(s).skeleton)
      await s.snap('chat-skeleton')
      release()
    },
  },
  {
    group: 'read',
    name: 'chat-closed',
    async run(s) {
      await openChat(s, CLOSED)
      await s.snap('chat-closed')
    },
  },
  {
    group: 'read',
    name: 'chat-header-more',
    async run(s) {
      await openChat(s, WEB)
      await s.page.locator(s.next ? '[data-testid=head-chip][data-kind=more]' : '.hact .hbtn[data-kind=more]').click()
      await s.snap('header-more-menu')
    },
  },
  {
    group: 'read',
    name: 'tools-hover',
    desktopOnly: true,
    async run(s) {
      await openChat(s, WEB)
      await newest(s, chatSel(s).incoming).hover()
      await s.snap('tools-hover')
    },
  },
  {
    group: 'read',
    name: 'quote-jump',
    async run(s) {
      await openChat(s, WEB)
      await s.page.locator(chatSel(s).quote).first().click()
      await s.snap('quote-flash')
    },
  },
  {
    group: 'read',
    name: 'down-button',
    async run(s) {
      await openChat(s, LONG)
      await scrollUp(s, 1500)
      await s.post('post', { conversationId: LONG, text: 'A new reply arrives while you read older messages.' })
      await s.page.waitForSelector(chatSel(s).down)
      await s.snap('down-button')
    },
  },
  {
    group: 'read',
    name: 'older-loading',
    async run(s) {
      await openChat(s, LONG)
      const release = await holdRoute(s, '**/api/messages*before*')
      await scrollToOldest(s)
      await s.page.waitForTimeout(300)
      await s.snap('older-loading')
      release()
    },
  },
  {
    group: 'read',
    name: 'pending',
    async run(s) {
      await openChat(s, API)
      await s.page.route('**/api/intent', (route) => route.abort())
      await s.page.fill('.crow textarea', 'This message cannot be sent')
      await s.page.keyboard.press('Enter')
      await s.page.waitForSelector('.msg.pending')
      await s.snap('pending-failed')
    },
  },
  {
    group: 'read',
    name: 'row-menu-in-chat',
    desktopOnly: true,
    async run(s) {
      await openChat(s, API)
      await contextMenu(s, row(s, API))
      await s.snap('row-menu-over-chat')
    },
  },
]
