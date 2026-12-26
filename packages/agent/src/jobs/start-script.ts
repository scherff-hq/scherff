import { quote } from './quote'

export interface ReportPace {
  report: number
  slow: number
  slowAfter: number
  giveUp: number
}

export interface StartScript {
  id: string
  token: string
  url: string
  command: string
  cwd?: string
  delimiter: string
  transfer?: boolean
  pace?: ReportPace
}

export const START_EXIT = { noCurl: 41, noReport: 42, noFolder: 43 } as const

const REPORT_PACE: ReportPace = { report: 15, slow: 60, slowAfter: 600, giveUp: 604_800 }
const SAFE_ID = /^[A-Za-z0-9-]+$/
const SAFE_TOKEN = /^[A-Za-z0-9._~+/=-]+$/

const MONITOR = String.raw`log="$dir/log"
: >>"$log"
if [ "$transfer" -eq 1 ]; then
  (umask "$mask"; exec sh "$dir/command" "$dir") </dev/null >>"$log" 2>&1 &
else
  (umask "$mask"; exec "\${SHELL:-/bin/sh}" -l "$dir/command") </dev/null >>"$log" 2>&1 &
fi
child=$!
export LC_ALL=C
offset=0 torn=0 done_n=0 fail_n=0 size=0 now_text= reporting=1
chunk_max=1048576

bytes=0 current=0
framing='{ end = used + length($0) + 1
  if (end > n) { if (!final) exit; end = n }
  used = end
  if (NR == 1 && torn) next }'
if [ "$transfer" -eq 1 ]; then
  blank='\000\r' space=' \n'
  lines='/^ +[0-9][0-9,]* +[0-9]+% +[^ ]+\/s +[0-9]+:[0-9][0-9]:[0-9][0-9]/ { v = $1; gsub(/,/, "", v); seen = 1
      if (index($0, "(xf")) { d += v; f = 0 } else f = v }
    END { printf "%d %.0f %.0f\n\n", used, d, seen ? f : -1 }'
else
  blank='\000' space=' '
  lines='{ if (index($0, "DONE ") == 1) d++
      else if (index($0, "FAIL ") == 1) f++
      else if (index($0, "NOW ") == 1) t = substr($0, 5, 800) }
    END { printf "%d %d %d\n%s\n", used, d, f, t }'
fi

take() {
  out=$(tail -c +"$((offset + 1))" "$log" | head -c "$want" | tr "$blank" "$space" | awk -v n="$want" -v torn="$torn" -v final="$1" "$framing $lines")
  { read -r used d f; IFS= read -r t; } <<OUT
$out
OUT
  offset=$((offset + used))
  if [ "$transfer" -eq 1 ]; then
    bytes=$((bytes + d))
    [ "$f" = -1 ] || current=$f
  else
    done_n=$((done_n + d)) fail_n=$((fail_n + f))
    [ -z "$t" ] || now_text=$t
  fi
}

count() {
  size=$(($(wc -c <"$log")))
  [ "$size" -ge "$offset" ] || offset=0 torn=0
  while [ "$offset" -lt "$size" ]; do
    want=$((size - offset))
    [ "$want" -le "$chunk_max" ] || want=$chunk_max
    take "$1"
    if [ "$used" -gt 0 ]; then
      torn=0
    elif [ "$want" -eq "$chunk_max" ]; then
      take 1
      torn=1
    else
      break
    fi
  done
}

send() {
  sent=$((bytes + current))
  [ "$1" != 0 ] || [ ! -s "$dir/total" ] || sent=$(cat "$dir/total")
  code=$({
    printf 'done=%s\nfail=%s\nlog=%s\nnow=%s\n' "$done_n" "$fail_n" "$size" "$now_text"
    [ -z "$1" ] || printf 'exit=%s\n' "$1"
    [ ! -s "$dir/total" ] || printf 'bytes=%s\ntotal=%s\n' "$sent" "$(cat "$dir/total")"
  } | curl -q -s -o /dev/null -w '%{http_code}' --max-time 10 -K "$dir/auth" -H 'Content-Type: text/plain' --data-binary @- "$url" 2>/dev/null)
  case $code in
    204) return 0 ;;
    401 | 404 | 410) reporting=0 ;;
  esac
  return 1
}

pause() {
  slept=0
  while [ "$slept" -lt "$report" ] && kill -0 "$child" 2>/dev/null; do
    sleep 1
    slept=$((slept + 1))
  done
}

while kill -0 "$child" 2>/dev/null; do
  pause
  kill -0 "$child" 2>/dev/null || break
  [ "$reporting" -eq 0 ] || { count 0; send ''; }
done
wait "$child"
status=$?
count 1
printf '%s\n' "$status" >"$dir/exit"
ended=$(date +%s)
while [ "$reporting" -eq 1 ] && ! send "$status"; do
  waited=$(($(date +%s) - ended))
  [ "$reporting" -eq 1 ] && [ "$waited" -lt "$give_up" ] || break
  if [ "$waited" -lt "$slow_after" ]; then sleep "$report"; else sleep "$slow"; fi
done
rm -f "$dir/auth"
`.replaceAll('\\${', '${')

function monitor(url: string, pace: ReportPace, transfer: boolean): string {
  const settings = [
    'dir=$1',
    'mask=$2',
    `transfer=${transfer ? '1' : '0'}`,
    `url=${quote(url)}`,
    `report=${String(pace.report)} slow=${String(pace.slow)} slow_after=${String(pace.slowAfter)} give_up=${String(pace.giveUp)}`,
  ]
  return `${settings.join('\n')}\n${MONITOR}`
}

function checked({ id, token, command, delimiter }: StartScript): void {
  if (!SAFE_ID.test(id) || !SAFE_TOKEN.test(token)) throw new Error('the hub sent a ticket that cannot be put in a script')
  if (command.includes('\0')) throw new Error('the command contains a NUL byte')
  if (command.split('\n').includes(delimiter)) throw new Error('the command contains the script delimiter')
}

export function startScript(input: StartScript): string {
  checked(input)
  const { id, token, url, command, cwd, delimiter } = input
  const heredoc = (body: string): string => `<<'${delimiter}'\n${body}${body.endsWith('\n') ? '' : '\n'}${delimiter}`
  const detached = '"$dir/run" "$dir" "$mask" </dev/null >/dev/null 2>&1 &'
  return [
    '{',
    `command -v curl >/dev/null 2>&1 || { echo 'curl is not installed' >&2; exit ${String(START_EXIT.noCurl)}; }`,
    'mask=$(umask)',
    'umask 077',
    `dir="$HOME/.scherff-jobs/${id}"`,
    'mkdir -p "$dir" && chmod 700 "$HOME/.scherff-jobs" "$dir" || exit 1',
    `head -c ${String(Buffer.byteLength(command))} >"$dir/command" ${heredoc(command)}`,
    `cat >"$dir/auth" ${heredoc(`header = "Authorization: Bearer ${token}"`)}`,
    `cat >"$dir/run" ${heredoc(monitor(url, input.pace ?? REPORT_PACE, input.transfer === true))}`,
    'refuse() { rm -rf "$dir"; exit "$1"; }',
    `code=$(printf 'done=0\\nfail=0\\nlog=0\\n' | curl -q -sS -o /dev/null -w '%{http_code}' --max-time 10 -K "$dir/auth" -H 'Content-Type: text/plain' --data-binary @- ${quote(url)})`,
    `[ "$code" = 204 ] || { [ "$code" = 000 ] || echo "the hub answered $code" >&2; refuse ${String(START_EXIT.noReport)}; }`,
    ...(cwd === undefined ? [] : [`cd -- ${quote(cwd)} || refuse ${String(START_EXIT.noFolder)}`]),
    'if command -v setsid >/dev/null 2>&1; then',
    `  setsid sh ${detached}`,
    'elif command -v perl >/dev/null 2>&1; then',
    `  perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die' sh ${detached}`,
    'else',
    "  echo 'neither setsid nor perl is installed' >&2",
    '  refuse 44',
    'fi',
    'echo started',
    '}',
    '',
  ].join('\n')
}
