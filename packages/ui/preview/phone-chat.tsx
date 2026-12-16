import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { COMMANDS, CONVS } from './phone-data'
import type { Conv } from './phone-data'
import { tokens } from '../src/theme/tokens'
import { Anim, Avatar, Btn, Icon, IconBtn, T, c, useUi } from './phone-kit'
import type { Nav } from './phone-app'

function Tools({ own, onReply, onEdit }: { own: boolean; onReply: () => void; onEdit: () => void }) {
  return (
    <View style={{ justifyContent: 'flex-end', gap: 4, flexDirection: own ? 'row-reverse' : 'row' }}>
      <IconBtn name="reply" label="Reply" onPress={onReply} size={40} bg={c.glass} />
      {own ? <IconBtn name="edit" label="Edit" onPress={onEdit} size={40} bg={c.glass} /> : null}
    </View>
  )
}

function Bubble({
  own,
  children,
  meta,
  onReply,
  onEdit,
  wide,
}: {
  own?: boolean
  children: ReactNode
  meta: string
  onReply: () => void
  onEdit: () => void
  wide?: boolean
}) {
  return (
    <View style={{ flexDirection: own === true ? 'row-reverse' : 'row', alignItems: 'flex-end', gap: 2, marginBottom: 6, maxWidth: '100%' }}>
      <View
        style={{
          maxWidth: wide === true ? '84%' : '80%',
          borderRadius: 12,
          paddingHorizontal: 8,
          paddingTop: 6,
          paddingBottom: 4,
          backgroundColor: own === true ? c.out : c.in,
          gap: 4,
        }}
      >
        {children}
        <View style={{ alignSelf: 'flex-end', flexDirection: 'row', gap: 4, alignItems: 'center' }}>
          <T s={12} color={own === true ? c.metaOut : c.metaIn}>
            {meta}
          </T>
          {own === true ? <Icon name="check" size={14} color={c.linkOut} /> : null}
        </View>
      </View>
      <Tools own={own === true} onReply={onReply} onEdit={onEdit} />
    </View>
  )
}

function Code({ text }: { text: string }) {
  return (
    <ScrollView horizontal style={{ borderRadius: 8, backgroundColor: c.codeBlock }} contentContainerStyle={{ padding: 8 }}>
      <T s={13} color={c.codeText} style={{ fontFamily: 'ui-monospace, Menlo, monospace', whiteSpace: 'pre' } as never}>
        {text}
      </T>
    </ScrollView>
  )
}

function Cta({ label, onPress, tone }: { label: string; onPress: () => void; tone?: 'accent' }) {
  return (
    <Btn
      onPress={onPress}
      hover={c.kbHover}
      style={{ flex: 1, minHeight: 46, borderRadius: 8, backgroundColor: tone === 'accent' ? c.accent : c.kb, alignItems: 'center', justifyContent: 'center' }}
    >
      <T s={15}>{label}</T>
    </Btn>
  )
}

export function ChatScreen({ conv, nav }: { conv: Conv; nav: Nav }) {
  const { fs, keyboard, setKeyboard } = useUi()
  const [text, setText] = useState('')
  const [bar, setBar] = useState<{ kind: 'reply' | 'edit'; text: string } | null>(null)
  const [verdict, setVerdict] = useState<string | null>(null)
  const [answer, setAnswer] = useState<number | null>(null)
  const [pinned, setPinned] = useState(false)
  const [away, setAway] = useState(false)
  const scroller = useRef<ScrollView>(null)
  useEffect(() => {
    const timer = setTimeout(() => scroller.current?.scrollToEnd({ animated: false }), 30)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (keyboard) scroller.current?.scrollToEnd({ animated: true })
  }, [keyboard])
  const reply = (quoted: string) => () => setBar({ kind: 'reply', text: quoted })
  const edit = (quoted: string) => () => {
    setBar({ kind: 'edit', text: quoted })
    setText(quoted)
  }
  const slash = text.startsWith('/') && bar?.kind !== 'edit' ? COMMANDS.filter(([name]) => (name as string).startsWith(text.split(' ')[0] ?? '')) : []
  const lines = Math.min(8, Math.max(1, text.split('\n').length))
  return (
    <View style={{ flex: 1, backgroundColor: c.chat }}>
      <View
        style={{
          minHeight: 56,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingLeft: 2,
          paddingRight: 4,
          backgroundColor: c.panel,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
        }}
      >
        <IconBtn name="back" label="Back" onPress={nav.back} color={c.text} />
        <Avatar initials={conv.initials} index={conv.color} size={40} />
        <View style={{ flex: 1, minWidth: 0, marginLeft: 6 }}>
          <T w="500" lines={fs > 1.3 ? 2 : 1}>
            {conv.name}
          </T>
          <T s={13} color={c.dim} lines={fs > 1.3 ? 2 : 1}>
            <T s={13} color={c.live}>
              Live
            </T>
            {' · mac · main@x · web'}
          </T>
        </View>
        <IconBtn name="terminal" label="Terminal" onPress={() => nav.push({ k: 'terminal' })} />
        <IconBtn
          name="pin"
          label="Pin"
          color={pinned ? c.accentL : c.dim}
          onPress={() => {
            setPinned(!pinned)
            nav.toast(pinned ? 'Unpinned' : 'Pinned')
          }}
        />
      </View>
      <View style={{ backgroundColor: c.panel, paddingBottom: 6 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 10, gap: 6 }}>
          {['Yes, close', 'Compact', 'Subagents'].map((chip) => (
            <Btn
              key={chip}
              onPress={() => nav.toast(chip)}
              hover={c.hover2}
              style={{ minHeight: 36 * Math.min(fs, 1.3), paddingHorizontal: 14, borderRadius: 18, backgroundColor: c.field, justifyContent: 'center' }}
            >
              <T s={14}>{chip}</T>
            </Btn>
          ))}
          <Btn
            onPress={() => nav.push({ k: 'more' })}
            hover={c.hover2}
            style={{
              minHeight: 36 * Math.min(fs, 1.3),
              minWidth: 44,
              paddingHorizontal: 14,
              borderRadius: 18,
              backgroundColor: c.field,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <T s={14}>⋯</T>
          </Btn>
        </ScrollView>
      </View>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative', backgroundImage: 'url(/pattern.svg)', backgroundSize: '300px' }}>
        <ScrollView
          ref={scroller}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 8, paddingBottom: 12 }}
          scrollEventThrottle={64}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
            setAway(contentSize.height - contentOffset.y - layoutMeasurement.height > 160)
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ alignSelf: 'center', backgroundColor: c.day, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 2, marginVertical: 8 }}>
            <T s={13}>Today</T>
          </View>
          <Bubble meta="01:30 PM" onReply={reply('Here is the plan')} onEdit={edit('')}>
            <T>Here is the plan: run the tests, then fix what fails. Long lines wrap at every width, including the narrowest phone.</T>
            <Code text={'bun test packages/ui\nbun run check'} />
          </Bubble>
          <Bubble meta="01:38 PM" onReply={reply('Bash run the tests')} onEdit={edit('')} wide>
            <T w="500">Bash · run the tests</T>
            <Code text="bun test" />
            {verdict === null ? (
              <>
                <T color={c.warn}>Waiting for your answer</T>
                <View style={{ flexDirection: 'row', gap: 8, paddingVertical: 4 }}>
                  <Cta label="Allow" onPress={() => setVerdict('Allowed once')} />
                  <Cta label="Deny" onPress={() => setVerdict('Denied')} />
                </View>
              </>
            ) : (
              <T color={verdict === 'Denied' ? c.err : c.live}>{verdict}</T>
            )}
          </Bubble>
          <Bubble own meta="01:39 PM" onReply={reply('Please also check the layout')} onEdit={edit('Please also check the layout')}>
            <View
              style={{
                borderLeftWidth: 3,
                borderLeftColor: c.quoteBarOut,
                backgroundColor: c.quoteBg,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 4,
              }}
            >
              <T s={14} lines={1}>
                Here is the plan: run the tests…
              </T>
            </View>
            <T>Please also check the layout at 320 px.</T>
          </Bubble>
          <Bubble meta="01:41 PM" onReply={reply('Which branch?')} onEdit={edit('')} wide>
            <T w="500" color={c.accentL}>
              Which branch should I use?
            </T>
            {['main', 'react-ui-phone'].map((option, index) => (
              <Btn
                key={option}
                onPress={() => setAnswer(index)}
                hover={c.hover2}
                style={{
                  minHeight: 48,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: answer === index ? c.accent : c.ruleSoft,
                  backgroundColor: answer === index ? c.accentBg : undefined,
                  paddingHorizontal: 12,
                  justifyContent: 'center',
                }}
              >
                <T>{option}</T>
              </Btn>
            ))}
          </Bubble>
          <Bubble meta="01:42 PM" onReply={reply('screenshot.png')} onEdit={edit('')}>
            <Btn onPress={() => nav.push({ k: 'viewer' })} style={{ borderRadius: 8 }}>
              <div style={{ width: 220, height: 130, borderRadius: 8, background: 'linear-gradient(135deg,#665fff,#ff516a)' }} />
            </Btn>
            <T s={14} color={c.fileSub}>
              screenshot.png · 214 KB
            </T>
          </Bubble>
          <Bubble meta="01:44 PM" onReply={reply('A table')} onEdit={edit('')} wide>
            <ScrollView horizontal>
              <View>
                {[
                  ['Device', 'Width', 'Result'],
                  ['Galaxy S23', '360', 'fits'],
                  ['iPhone 14', '390', 'fits'],
                  ['Small phone', '320', 'wraps'],
                ].map((row, index) => (
                  <View key={row[0]} style={{ flexDirection: 'row', backgroundColor: index === 0 ? c.th : undefined }}>
                    {row.map((cell) => (
                      <View key={cell} style={{ minWidth: 96, padding: 6, borderBottomWidth: 1, borderBottomColor: c.rule }}>
                        <T s={14} w={index === 0 ? '500' : '400'}>
                          {cell}
                        </T>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          </Bubble>
          <Bubble own meta="01:45 PM" onReply={reply('Looks good')} onEdit={edit('Looks good')}>
            <T>Looks good, go ahead.</T>
          </Bubble>
        </ScrollView>
        {away ? (
          <div style={{ position: 'absolute', right: 14, bottom: 12 }}>
            <Anim name="fade-in">
              <IconBtn name="down" label="Down" onPress={() => scroller.current?.scrollToEnd({ animated: true })} color={c.dim} bg={c.panel} />
            </Anim>
          </div>
        ) : null}
      </div>
      <View style={{ backgroundColor: c.panel, borderTopWidth: 1, borderTopColor: c.line }}>
        {slash.length > 0 ? (
          <Anim name="rise-in" style={{ position: 'absolute', left: 8, right: 8, bottom: '100%', marginBottom: 4 }}>
            <View style={{ backgroundColor: c.menu, borderRadius: 12, overflow: 'hidden' }}>
              {slash.map(([name, description]) => (
                <Btn
                  key={name}
                  onPress={() => setText(`${name as string} `)}
                  hover={c.hover2}
                  style={{ minHeight: 52, paddingHorizontal: 14, paddingVertical: 6, justifyContent: 'center' }}
                >
                  <T w="500" color={c.accentL}>
                    {name}
                  </T>
                  <T s={13} color={c.dim} lines={1}>
                    {description}
                  </T>
                </Btn>
              ))}
            </View>
          </Anim>
        ) : null}
        {bar === null ? null : (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 4, minHeight: 48 }}>
            <View style={{ flex: 1, borderLeftWidth: 3, borderLeftColor: c.accentL, paddingLeft: 8 }}>
              <T s={13} w="500" color={c.accentL}>
                {bar.kind === 'reply' ? 'Replying to' : 'Editing'}
              </T>
              <T s={14} color={c.dim} lines={1}>
                {bar.text === '' ? 'message' : bar.text}
              </T>
            </View>
            <IconBtn
              name="close"
              label="Cancel"
              onPress={() => {
                setBar(null)
                if (bar.kind === 'edit') setText('')
              }}
            />
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, paddingHorizontal: 6, paddingVertical: 6 }}>
          <IconBtn name="attach" label="Attach" onPress={() => nav.push({ k: 'upload' })} />
          <View
            style={{ flex: 1, minHeight: 44 * Math.min(fs, 1.3), borderRadius: 22, backgroundColor: c.search, paddingHorizontal: 14, justifyContent: 'center' }}
          >
            <TextInput
              multiline
              value={text}
              onChangeText={setText}
              placeholder="Message"
              placeholderTextColor={c.dim}
              onFocus={() => setKeyboard(true)}
              onBlur={() => setKeyboard(false)}
              style={
                {
                  color: c.text,
                  fontSize: 16 * fs,
                  lineHeight: 21 * fs,
                  height: lines * 21 * fs + 4,
                  paddingVertical: 2,
                  fontFamily: tokens.font.family,
                  outlineStyle: 'none',
                } as never
              }
            />
          </View>
          <IconBtn
            name="send"
            label="Send"
            color={c.onAccent}
            bg={c.accent}
            onPress={() => {
              if (text.trim() === '') return
              setText('')
              setBar(null)
              nav.toast(bar?.kind === 'edit' ? 'Edited' : 'Sent')
            }}
          />
        </View>
      </View>
    </View>
  )
}

export const convOf = (id: string): Conv => CONVS[id] ?? (CONVS.web as Conv)
