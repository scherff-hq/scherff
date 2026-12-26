import { quote } from './quote'

interface Side {
  host?: string
  path: string
}

export type TransferScript = { ok: true; script: string } | { ok: false; detail: string }

const SSH_HOST = /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/
const HOME_PREFIX = /^~[A-Za-z0-9._-]*(?:\/|$)/

function side(value: string): Side | undefined {
  const colon = value.indexOf(':')
  const slash = value.indexOf('/')
  if (colon === -1 || (slash !== -1 && slash < colon)) return { path: value }
  const host = value.slice(0, colon)
  const path = value.slice(colon + 1)
  const daemon = path.startsWith(':') || (host === 'rsync' && path.startsWith('//'))
  return daemon || !SSH_HOST.test(host) ? undefined : { host, path }
}

const plain = (path: string): string => (path.startsWith('-') ? `./${path}` : path)

function forShell(path: string): string {
  const home = HOME_PREFIX.exec(path)?.[0] ?? ''
  const rest = path.slice(home.length)
  return `${home}${rest === '' ? '' : quote(rest)}`
}

const argument = ({ host, path }: Side): string => (host === undefined ? plain(path) : `${host}:${plain(path)}`)

function assigned(place: Side): string {
  return place.host === undefined && HOME_PREFIX.test(place.path) ? forShell(place.path) : quote(argument(place))
}

function escaped(name: string, { host, path }: Side): string[] {
  return host === undefined ? [] : [`    ${name}=${quote(`${host}:${forShell(plain(path))}`)}`]
}

function script(from: Side, to: Side): string {
  return [
    'export LC_ALL=C',
    "export RSYNC_RSH='ssh -o BatchMode=yes'",
    'unset RSYNC_OLD_ARGS RSYNC_PROTECT_ARGS',
    `from=${assigned(from)}`,
    `to=${assigned(to)}`,
    'flags=',
    'case $(rsync --help 2>&1 </dev/null) in',
    '  *--old-args*) ;;',
    '  *--protect-args*) flags=-s ;;',
    '  *)',
    ...escaped('from', from),
    ...escaped('to', to),
    '    ;;',
    'esac',
    `list=$(rsync -an $flags --out-format='%i %l' -- "$from" "$to") || exit $?`,
    `printf '%s\\n' "$list" | awk '$1 ~ /^[<>]f/ { gsub(/[^0-9]/, "", $2); sum += $2 } END { printf "%.0f\\n", sum }' >"$1/total"`,
    'exec rsync -a $flags --partial --progress -- "$from" "$to"',
    '',
  ].join('\n')
}

export function transferScript(transfer: { from: string; to: string }): TransferScript {
  const from = side(transfer.from)
  const to = side(transfer.to)
  if (from === undefined || to === undefined) return { ok: false, detail: 'a remote side is written as host:path or user@host:path' }
  if (from.host !== undefined && to.host !== undefined) {
    return { ok: false, detail: 'one side of a transfer must be on the machine that runs it' }
  }
  return { ok: true, script: script(from, to) }
}
