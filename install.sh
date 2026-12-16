#!/bin/sh
set -eu

REPO="${SCHERFF_REPO:-https://github.com/scherff-hq/scherff.git}"
REF="${SCHERFF_REF:-main}"
SRC="${SCHERFF_SRC:-$HOME/.scherff-src}"
BIN_DIR="${SCHERFF_BIN_DIR:-$HOME/.local/bin}"
MODE=install
DRY=0

die() {
  printf 'scherff: %s\n' "$*" >&2
  exit 1
}

say() {
  printf '%s\n' "$*"
}

usage() {
  say 'usage: install.sh [--uninstall] [--dry-run]'
  say ''
  say 'Installs the Scherff agent as a background service on this machine.'
  say 'To pair in the same step set SCHERFF_HUB_URL, SCHERFF_MACHINE and SCHERFF_TOKEN.'
  say 'Folders for sessions: SCHERFF_FOLDER (a folder sessions may use) and SCHERFF_REPOS (a folder to clone repositories into), both absolute paths.'
  say 'Other settings: SCHERFF_REPO, SCHERFF_REF, SCHERFF_SRC, SCHERFF_BIN_DIR, SCHERFF_NAME.'
}

for arg in "$@"; do
  case "$arg" in
    --uninstall) MODE=uninstall ;;
    --dry-run) DRY=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
done

case "$(uname -s)" in
  Darwin | Linux) ;;
  MINGW* | MSYS* | CYGWIN*) die 'Windows is not supported. Install WSL2 with systemd enabled and run this inside a Linux shell.' ;;
  *) die "$(uname -s) is not supported; use macOS or Linux." ;;
esac

[ "$(id -u)" -ne 0 ] || die 'run this as your normal user, not as root'

if [ "$(uname -s)" = Linux ] && [ ! -d /run/systemd/system ]; then
  die 'systemd is not running here. On WSL2 add "[boot]" and "systemd=true" to /etc/wsl.conf, then run "wsl --shutdown" from Windows and open the shell again.'
fi

run() {
  if [ "$DRY" -eq 1 ]; then
    say "would run: $*"
  else
    "$@"
  fi
}

need() {
  command -v "$1" >/dev/null 2>&1 || die "$1 is required but was not found. $2"
}

here=''
case "$0" in
  */install.sh | install.sh)
    if [ -f "$0" ]; then
      here=$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)
    fi
    ;;
esac
if [ -n "$here" ] && [ -f "$here/packages/cli/bin/scherff.ts" ]; then
  SRC="$here"
fi

uninstall() {
  [ -f "$SRC/packages/cli/bin/scherff.ts" ] || die "no Scherff checkout at $SRC; nothing to uninstall"
  need bun 'Install it from https://bun.sh.'
  run bun "$SRC/packages/cli/bin/scherff.ts" uninstall agent
  run rm -f "$BIN_DIR/scherff" "$BIN_DIR/scherff-ls"
  say "The service is gone. Your pairing and data stay in ~/.scherff, the code in $SRC."
  say 'Delete them yourself if you want them gone.'
}

fetch_source() {
  if [ -d "$SRC/.git" ] && [ "$SRC" != "$here" ]; then
    run git -C "$SRC" fetch --depth 1 origin "$REF"
    run git -C "$SRC" checkout -q FETCH_HEAD
  elif [ ! -f "$SRC/packages/cli/bin/scherff.ts" ]; then
    run git clone --depth 1 --branch "$REF" "$REPO" "$SRC"
  fi
}

write_shim() {
  if [ "$DRY" -eq 1 ]; then
    say "would write: $BIN_DIR/scherff"
    say "would write: $BIN_DIR/scherff-ls"
    return
  fi
  mkdir -p "$BIN_DIR"
  printf '#!/bin/sh\nexec "%s" "%s/packages/cli/bin/scherff.ts" "$@"\n' "$(command -v bun)" "$SRC" >"$BIN_DIR/scherff"
  printf '#!/bin/sh\nexec "%s" "%s/packages/agent/bin/scherff-ls.ts" "$@"\n' "$(command -v bun)" "$SRC" >"$BIN_DIR/scherff-ls"
  chmod 755 "$BIN_DIR/scherff" "$BIN_DIR/scherff-ls"
}

install() {
  need bun 'Install it from https://bun.sh (version 1.4 or newer).'
  need tmux 'Install it with your package manager (brew install tmux, apt install tmux).'
  need git 'Install it with your package manager.'
  command -v claude >/dev/null 2>&1 || say 'Warning: the Claude CLI (claude) was not found on PATH. The agent needs it to run sessions.'
  bun_version=$(bun --version 2>/dev/null || true)
  case "$bun_version" in
    0.* | 1.0.* | 1.1.* | 1.2.* | 1.3.*) die "Bun $bun_version is too old; version 1.4 or newer is required." ;;
  esac
  fetch_source
  run bun install --cwd "$SRC" --frozen-lockfile --production
  write_shim
  scherff="$SRC/packages/cli/bin/scherff.ts"
  paired=0
  [ -f "${SCHERFF_DIR:-$HOME/.scherff}/agent.json" ] && paired=1
  ask_token
  if [ -n "${SCHERFF_HUB_URL:-}" ] && [ -n "${SCHERFF_MACHINE:-}" ] && [ -n "${SCHERFF_TOKEN:-}" ]; then
    ensure_folder "${SCHERFF_FOLDER:-}"
    ensure_folder "${SCHERFF_REPOS:-}"
    run bun "$scherff" pair
    paired=1
  fi
  if [ "$paired" -eq 1 ]; then
    run bun "$scherff" install agent
    keep_running
    if [ "$DRY" -eq 1 ]; then
      say 'The agent would be installed and started.'
    else
      say 'The agent is installed and running.'
    fi
    say "Check it with: $BIN_DIR/scherff status"
    path_hint
    return
  fi
  say ''
  say 'The agent is ready but not paired yet. Pair it with your hub:'
  say '  1. On the hub, in its Scherff folder, create a machine token:'
  say '       bun packages/core/bin/scherff-hub.ts machine add <machine-id>        (Docker: docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add <machine-id>)'
  say '     It prints the machine id (lower case, without spaces) and a token.'
  say '  2. Here, put the token in the environment without typing it into a command, then pair:'
  say '       read -rs SCHERFF_TOKEN && export SCHERFF_TOKEN'
  say "       $BIN_DIR/scherff pair --hub wss://YOUR-HUB-DOMAIN/agent --machine <machine-id> --folder \"\$HOME/code\""
  say "       $BIN_DIR/scherff install agent"
  say "  3. Check it with: $BIN_DIR/scherff status"
  path_hint
}

ask_token() {
  [ -n "${SCHERFF_HUB_URL:-}" ] && [ -n "${SCHERFF_MACHINE:-}" ] && [ -z "${SCHERFF_TOKEN:-}" ] || return 0
  ( : </dev/tty ) 2>/dev/null || return 0
  saved=$(stty -g </dev/tty)
  trap 'stty "$saved" </dev/tty' EXIT
  trap 'exit 130' INT TERM
  printf 'Paste the machine token from the panel and press Enter: ' >/dev/tty
  stty -echo </dev/tty
  token=''
  IFS= read -r token </dev/tty || true
  stty "$saved" </dev/tty
  trap - EXIT INT TERM
  printf '\n' >/dev/tty
  SCHERFF_TOKEN=$token
  export SCHERFF_TOKEN
}

ensure_folder() {
  case "$1" in
    /*) ;;
    *) return 0 ;;
  esac
  [ -d "$1" ] && return 0
  if [ "$DRY" -eq 1 ]; then
    say "would create folder: $1"
    return
  fi
  mkdir -p "$1"
  say "Created folder: $1"
}

path_hint() {
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *)
      case "${SHELL:-}" in
        */zsh) rc="\$HOME/.zshrc" ;;
        *) rc="\$HOME/.bashrc" ;;
      esac
      say "To use the scherff command by its short name, open a new terminal or run: exec \$SHELL -l"
      say "If scherff is still not found after that, run these two lines:"
      say "  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> $rc"
      say "  exec \$SHELL -l"
      ;;
  esac
}

keep_running() {
  [ "$(uname -s)" = Linux ] && [ "$DRY" -eq 0 ] || return 0
  user=$(id -un)
  [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null || true)" = yes ] && return 0
  loginctl --no-ask-password enable-linger "$user" </dev/null >/dev/null 2>&1 || say "To keep the agent running after you log out, run: sudo loginctl enable-linger $user"
}

if [ "$MODE" = uninstall ]; then
  uninstall
else
  install
fi
