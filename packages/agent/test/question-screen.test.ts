import { describe, expect, test } from 'bun:test'
import { REVIEW_NEEDLES, answerKeys, findQuestion, questionScreen, type Question } from '../src/index'

const Q = (question: string, labels: string[], multiSelect = false): Question => ({ question, options: labels.map((label) => ({ label })), multiSelect })
const color = Q('Which color?', ['Red', 'Blue', 'Green'])
const fruits = Q('Which fruits?', ['Apple', 'Pear', 'Banana'], true)
const city = Q('Which city?', ['Paris', 'Rome'])

test('single question single select is one digit', () => {
  expect(answerKeys([city], [{ option: 1 }])).toEqual([{ keys: ['2'] }])
})
test('two questions: digit, toggles, Right, then submit', () => {
  expect(answerKeys([color, fruits], [{ option: 1 }, { options: [0, 2] }])).toEqual([
    { keys: ['2'] },
    { keys: ['1'] },
    { keys: ['3'] },
    { keys: ['Right'] },
    { keys: ['1'] },
  ])
})
test('single multi-select question still confirms on the review screen', () => {
  expect(answerKeys([fruits], [{ options: [0, 2] }])).toEqual([{ keys: ['1'] }, { keys: ['3'] }, { keys: ['Right'] }, { keys: ['1'] }])
})
test('free text picks the Type something row, types literally, then Enter', () => {
  expect(answerKeys([city], [{ text: 'Springfield a;b' }])).toEqual([{ keys: ['3'] }, { literal: 'Springfield a;b' }, { keys: ['Enter'] }])
})
test('screen states', () => {
  const open = 'Which city?\n❯ 1. Paris\n  2. Rome\n  3. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel'
  expect(questionScreen(open, [city])).toBe('open')
  expect(questionScreen(open.replace('  3. Type something.', '❯ 3. Old'), [city])).toBe('typing')
  expect(questionScreen('⏺ Answer: Springfield\n❯ ', [city])).toBe('closed')
})

const longQ = Q('This is a very long question text that will certainly wrap onto more than one line in an eighty column terminal, will it not?', ['Yes', 'No'])
const LONG_OPEN = [
  '────────────────────────────────────────────────────────────────────────────────',
  ' ☐ Long',
  '',
  'This is a very long question text that will certainly wrap onto more than',
  'one line in an eighty column terminal, will it not?',
  '',
  '│ ❯ 1. Yes',
  '│   2. No',
  '│   3. Type something.',
  '',
  'Enter to select · ↑/↓ to navigate · Esc to cancel',
].join('\n')
const REVIEW = 'Review your answers\n\n ● Which fruits?\n   → Apple, Banana\n\nReady to submit your answers?\n\n❯ 1. Submit answers\n  2. Cancel'

test('a question wrapped over several lines with box drawing is open', () => {
  expect(questionScreen(LONG_OPEN, [longQ])).toBe('open')
  expect(questionScreen(LONG_OPEN.replace('│   3. Type something.', '│ ❯ 3. Yes but').replace('│ ❯ 1. Yes', '│   1. Yes'), [longQ])).toBe('typing')
})
test('the review page is never closed', () => {
  for (const needle of REVIEW_NEEDLES) expect(REVIEW).toContain(needle)
  expect(questionScreen(REVIEW, [fruits])).toBe('review')
  expect(questionScreen('Ready to submit your answers?\n❯ 1. Submit answers', [color, fruits])).toBe('review')
})
test('an old review page in the scrollback does not hide a new open question', () => {
  const open = 'Which city?\n❯ 1. Paris\n  2. Rome\n  3. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel'
  expect(questionScreen(`${REVIEW}\n\n⏺ Done, submitted.\n\n${open}`, [city])).toBe('open')
  const fruitsOpen = 'Which fruits?\n❯ 1. [ ] Apple\n  2. [ ] Pear\n  3. [ ] Banana\n  4. Type something.\nEnter to select · Esc to cancel'
  expect(questionScreen(`${fruitsOpen}\n\n${REVIEW}`, [fruits])).toBe('review')
  expect(questionScreen(`${REVIEW}\n\n${fruitsOpen}`, [fruits])).toBe('open')
})
test('without footer or question text only the last 30 lines are searched for review', () => {
  const filler = Array.from({ length: 30 }, (_, i) => `line ${String(i)}`).join('\n')
  expect(questionScreen(`Ready to submit your answers?\n${filler}`, [color])).toBe('closed')
  expect(questionScreen(`${filler}\nReady to submit your answers?`, [color])).toBe('review')
})
test('a later question of a set on screen is moved, the first one is open', () => {
  const q2Screen =
    '☐ Color  ☐ Fruit  ✔ Submit\n\nWhich fruits?\n❯ 1. [ ] Apple\n  2. [ ] Pear\n  3. [ ] Banana\n  4. Type something.\nTab/Arrow keys to navigate · Esc to cancel'
  expect(questionScreen(q2Screen, [color, fruits])).toBe('moved')
  const q1Screen =
    'earlier: Which fruits? Which color? I will ask\n☐ Color  ☐ Fruit  ✔ Submit\n\nWhich color?\n❯ 1. Red\n  2. Blue\n  3. Green\n  4. Type something.\nTab/Arrow keys to navigate · Esc to cancel'
  expect(questionScreen(q1Screen, [color, fruits])).toBe('open')
})
test('free text is sanitised for tmux and the step equals what is sent', () => {
  expect(answerKeys([city], [{ text: '-R foo' }])[1]).toEqual({ literal: '-R foo' })
  expect(answerKeys([city], [{ text: 'abc;' }])[1]).toEqual({ literal: 'abc\\;' })
  expect(answerKeys([city], [{ text: 'a\nb' }])[1]).toEqual({ literal: 'a b' })
  expect(answerKeys([city], [{ text: 'a\r\n\r\nb;c' }])[1]).toEqual({ literal: 'a b;c' })
})

test('a question wrapped mid-word in a narrow pane, with a side bar and markdown left raw, is still found', async () => {
  const pane = await Bun.file(new URL('./fixtures/ask-narrow-wrap.txt', import.meta.url)).text()
  const q: Question = {
    question:
      'Should `player_data.json` be **migrated** to the new store (see https://example.com/a/very/long/path/that/keeps/going/and/going/for-a-while) now?',
    options: [{ label: 'Yes' }, { label: 'No' }],
  }
  expect(questionScreen(pane, [q])).toBe('open')
  expect(questionScreen(pane.replace('Esc to cancel', ''), [q])).toBe('closed')
  expect(questionScreen(pane, [{ question: 'Should the **old** store be dropped?', options: [{ label: 'Drop' }, { label: 'Keep' }] }])).toBe('closed')
  const rendered = pane.replace('`player_data.json`', 'player_data.json').replace('**migrated**', 'migrated')
  expect(questionScreen(rendered, [q])).toBe('open')
})

test('a pane too short to show the question text is recognised by the option under the cursor', async () => {
  const pane = await Bun.file(new URL('./fixtures/ask-short-pane.txt', import.meta.url)).text()
  const where = Q('Where should the files be versioned? Scripts, configs and label tables go to the private repository in every option.', [
    'Hosted private store (Recommended)',
    'Self hosted storage',
    'Large file extension',
  ])
  const repo = Q('What should the repository be called?', ['data-hub', 'training'])
  const noText = pane.split('\n').slice(1).join('\n')
  expect(questionScreen(noText, [where, repo])).toBe('open')
  expect(questionScreen(noText.replace('❯ 1. Hosted private store (Recommended)', '❯ 1. data-hub'), [where, repo])).toBe('moved')
  expect(questionScreen(noText.replace('Esc to cancel', ''), [where, repo])).toBe('closed')
  expect(questionScreen(noText, [repo, city])).toBe('closed')
})

test('the latest occurrence of each question decides the order, so an earlier mention of a later question does not make the first one moved', () => {
  const footer = 'Tab/Arrow keys to navigate · Esc to cancel'
  const mention = 'earlier: Which color? then Which fruits? I will ask'
  const first = `${mention}\n☐ Color  ☐ Fruit  ✔ Submit\n\nWhich color?\n❯ 1. Red\n  2. Blue\n  3. Green\n  4. Type something.\n${footer}`
  expect(questionScreen(first, [color, fruits])).toBe('open')
  const second = `${mention}\n☐ Color  ☐ Fruit  ✔ Submit\n\nWhich fruits?\n❯ 1. [ ] Apple\n  2. [ ] Pear\n  3. [ ] Banana\n  4. Type something.\n${footer}`
  expect(questionScreen(second, [color, fruits])).toBe('moved')
})

describe('findQuestion', () => {
  const open = 'Which city?\n❯ 1. Paris\n  2. Rome\n  3. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel'
  test('reports whether the question is still open, was replaced by another one, or is gone', () => {
    expect(findQuestion(open, [city])).toBe('open')
    expect(findQuestion(open.replace('  3. Type something.', '❯ 3. Old'), [city])).toBe('open')
    expect(findQuestion(REVIEW, [fruits])).toBe('moved')
    expect(findQuestion('⏺ Answer: Springfield\n❯ ', [city])).toBe('closed')
  })
})

describe('question screens with Turkish text, emoji and wide characters', () => {
  const asked = Q("İstanbul'a ışık 🙂 東京タワー için ÇÖĞÜŞ mı gidelim?", ['Evet 🙂', 'Hayır'])
  const other = Q('Another question entirely?', ['Maybe', 'Never'])
  const footer = 'Enter to select · ↑/↓ to navigate · Esc to cancel'
  const open = (selected: number) =>
    [
      " İstanbul'a ışık 🙂 東京タワー için",
      ' ÇÖĞÜŞ mı gidelim?',
      '',
      `${selected === 1 ? '❯' : ' '} 1. Evet 🙂`,
      `${selected === 2 ? '❯' : ' '} 2. Hayır`,
      '  3. Type something.',
      '',
      footer,
    ].join('\n')

  test('is open when the text wraps between wide characters, and fingerprints survive case folding of I and İ', () => {
    expect(questionScreen(open(1), [asked])).toBe('open')
    expect(questionScreen(open(1).toUpperCase().replace('ESC TO CANCEL', 'Esc to cancel'), [asked])).toBe('open')
    expect(questionScreen(open(1).replace(footer, ''), [asked])).toBe('closed')
    expect(questionScreen(open(1), [other])).toBe('closed')
  })

  test('is told apart from the same labels of another question by the cursor option when the text is out of view', () => {
    const noText = open(2).split('\n').slice(3).join('\n')
    expect(questionScreen(noText, [asked])).toBe('open')
    expect(questionScreen(noText, [other, asked])).toBe('moved')
  })

  test('questions that differ only in Turkish letters are told apart from the one on screen', () => {
    const lettersOnly = Q('ĞŞÇ ığ?', ['Maybe', 'Never'])
    expect(questionScreen(open(1), [lettersOnly])).toBe('closed')
  })

  test('typing in the free text row is detected with a wide label', () => {
    expect(questionScreen(open(1).replace('  3. Type something.', '❯ 3. 東京 🙂'), [asked])).toBe('typing')
  })

  test('keys for free text keep emoji and wide characters intact', () => {
    expect(answerKeys([asked], [{ text: '東京 🙂 ışık;' }])[1]).toEqual({ literal: '東京 🙂 ışık\\;' })
  })
})
