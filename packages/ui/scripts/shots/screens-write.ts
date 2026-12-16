import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API, WEB } from '../ids'
import { chatSel, holdRoute, newest, openChat, row } from './helpers'
import type { Screen, Shot } from './session'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

function sample(name: string, body: Buffer | string): string {
  const file = join(tmpdir(), name)
  writeFileSync(file, body)
  return file
}

const ids = (s: Shot) =>
  s.next
    ? {
        input: '[data-testid=composer-input]',
        dialog: '[data-testid=senddlg]',
        ok: '[data-testid=sd-ok]',
        uploading: '[data-testid=uploading]',
        cmds: '[data-testid=cmdlist]',
        cancel: '[data-testid=ctx-cancel]',
        back: '[data-testid=chat-back]',
        reply: '[data-testid=tool-reply]',
        edit: '[data-testid=tool-edit]',
        pane: '[data-testid=dropzone]',
      }
    : {
        input: '.crow textarea',
        dialog: '#senddlg',
        ok: '.sd-ok',
        uploading: '#uploading:not([hidden])',
        cmds: '#cmds:not([hidden])',
        cancel: '#ctx .cancel',
        back: '.hd .back',
        reply: '.tools .reply',
        edit: '.tools .edit',
        pane: '#pane',
      }

async function attach(s: Shot, files: string[]): Promise<void> {
  if (s.next) {
    const [chooser] = await Promise.all([s.page.waitForEvent('filechooser'), s.page.locator('[data-testid=composer-attach]').click()])
    await chooser.setFiles(files)
  } else await s.page.locator('.compose input[type=file]').setInputFiles(files)
  await s.page.waitForSelector(ids(s).dialog)
}

export const writeScreens: Screen[] = [
  {
    group: 'write',
    name: 'composer',
    async run(s) {
      await openChat(s, WEB)
      await s.page.fill(ids(s).input, 'A short message in the composer')
      await s.snap('composer-text')
      await s.page.fill(
        ids(s).input,
        'Line one of a long message\nLine two\nLine three\nLine four\nLine five\nLine six\nLine seven\nLine eight\nLine nine\nLine ten',
      )
      await s.snap('composer-grown')
    },
  },
  {
    group: 'write',
    name: 'reply-edit',
    async run(s) {
      await openChat(s, WEB)
      await s.page.waitForTimeout(600)
      const incoming = newest(s, chatSel(s).incoming)
      await incoming.hover()
      await s.page.locator(ids(s).reply).first().waitFor({ state: 'attached' })
      await incoming.locator(ids(s).reply).click({ force: true })
      await s.snap('reply-bar')
      await s.page.locator(ids(s).cancel).click()
      const outgoing = newest(s, chatSel(s).outgoing)
      await outgoing.hover()
      await outgoing.locator(ids(s).edit).click({ force: true })
      await s.snap('edit-bar')
    },
  },
  {
    group: 'write',
    name: 'commands',
    async run(s) {
      await openChat(s, WEB)
      await s.page.locator(ids(s).input).pressSequentially('/')
      await s.page.waitForSelector(ids(s).cmds)
      await s.snap('commands-open')
      await s.page.keyboard.press('ArrowDown')
      await s.page.keyboard.press('ArrowDown')
      await s.snap('commands-second')
      await s.page.locator(ids(s).input).pressSequentially('c')
      await s.snap('commands-filtered')
    },
  },
  {
    group: 'write',
    name: 'attach',
    async run(s) {
      await openChat(s, WEB)
      await attach(s, [sample('shot-one.png', PNG)])
      await s.snap('attach-one-image')
      await s.page.keyboard.press('Escape')
      await attach(s, [sample('shot-note.txt', 'note'), sample('shot-two.png', PNG), sample('shot-three.png', PNG)])
      await s.snap('attach-many')
    },
  },
  {
    group: 'write',
    name: 'attach-single-file',
    async run(s) {
      await openChat(s, WEB)
      await attach(s, [sample('shot-doc.txt', 'a document')])
      await s.snap('attach-one-file')
    },
  },
  {
    group: 'write',
    name: 'uploading',
    async run(s) {
      await openChat(s, WEB)
      const release = await holdRoute(s, '**/api/files')
      await attach(s, [sample('shot-up.png', PNG)])
      await s.page.locator(ids(s).ok).click()
      await s.page.waitForSelector(ids(s).uploading)
      await s.snap('uploading-pill')
      release()
    },
  },
  {
    group: 'write',
    name: 'drop-overlay',
    async run(s) {
      await openChat(s, WEB)
      await s.page.evaluate((selector) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File(['x'], 'x.txt'))
        document.querySelector(selector)?.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }))
      }, ids(s).pane)
      await s.snap('drop-overlay')
    },
  },
  {
    group: 'write',
    name: 'draft-in-list',
    async run(s) {
      await openChat(s, WEB)
      await s.page.fill(ids(s).input, 'unsent words')
      if (s.narrow) await s.page.locator(ids(s).back).click()
      await row(s, API).click()
      await s.page.waitForSelector(chatSel(s).msg)
      if (s.narrow) await s.page.locator(ids(s).back).click()
      await s.snap('draft-in-list')
    },
  },
]
