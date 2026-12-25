# @scherff/agent

English | [Türkçe](README.tr.md)

The machine agent. It runs next to the Claude Code sessions on one machine, keeps a WebSocket connection to a hub, and reports sessions, transcripts, permission requests and quota. It also executes the hub's commands: start, resume and stop sessions, answer questions, sync repositories, hand sessions over to another machine.

## Starting it by hand

The agent reads its configuration from `agent.json` in its home directory. The home directory is `$SCHERFF_DIR` if that is set, otherwise `~/.scherff`.

```sh
mkdir -p /tmp/scherff-agent
cat > /tmp/scherff-agent/agent.json <<'JSON'
{
  "hubUrl": "wss://hub.example.com/agent",
  "machineId": "laptop",
  "token": "token-issued-for-this-machine",
  "name": "Laptop",
  "favorites": [{ "label": "app", "path": "/home/me/code/app" }]
}
JSON
chmod 600 /tmp/scherff-agent/agent.json
SCHERFF_DIR=/tmp/scherff-agent bun packages/agent/bin/scherff-agent.ts
```

The agent refuses to start when `agent.json` is missing, invalid, or readable by other users (use `chmod 600`). It stops on `SIGINT` and `SIGTERM`.

Everything the agent writes lives in its home directory: `daemon.sock` (local socket for the wrapper, hook and bridge), `daemon.log`, `state.json`, `inbox/`, `handoff/` and the per-account folders. Running several agents on one machine works as long as each has its own `SCHERFF_DIR` and `tmuxPrefix`.

## Connection behaviour

- The agent connects to `hubUrl` with `Authorization: Bearer <token>` and sends a `hello` as its first message. `hello.protocol` carries the protocol version.
- It reconnects with the backoff steps of `@scherff/protocol` and announces its sessions again on every connection.
- It pings the hub every 30 seconds and drops the connection after two missed pongs.
- If the hub closes the connection with code 4426 (protocol mismatch), the agent stops reconnecting and logs that it is `older` or `newer` than the hub. Update the agent or the hub so the versions match, then restart the agent.

## Configuration fields

Required:

| Field       | Meaning                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| `hubUrl`    | WebSocket address of the hub. Must be `wss://`; plain `ws://` is accepted only for `localhost`, `127.x.x.x` and `[::1]`. |
| `machineId` | Stable id of this machine on the hub. Letters, digits, `_` and `-` only.                                                 |
| `token`     | Secret issued by the hub for this machine.                                                                               |
| `name`      | Display name shown to users.                                                                                             |

Optional:

| Field          | Default     | Meaning                                                                                                                                                                                                                                                                                 |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `favorites`    | `[]`        | Folders sessions may start in: `{ "label", "path", "repo"? }`. `repo` is the git remote used for repository sync. The agent adds entries itself when the hub clones a repository.                                                                                                       |
| `reposDir`     | unset       | Absolute folder where the hub may clone repositories. Without it, adding repositories from the hub is refused.                                                                                                                                                                          |
| `keepAwake`    | `false`     | Keep the machine awake while a session is live (macOS only; the agent refuses to start with it on other systems).                                                                                                                                                                       |
| `subagents`    | see below   | `{ "maxListed": 8, "tailBytes": 65536 }`: how many running subagents are listed and how much of each transcript is read.                                                                                                                                                                |
| `rollover`     | unset       | `{ "thresholdTokens", "helloTimeoutMs" }`. When a session's context reaches `thresholdTokens`, the agent asks it for a handoff note and continues in a fresh session on the same account; `helloTimeoutMs` is how long to wait for the new session.                                     |
| `sessionPath`  | unset       | `PATH` value given to launched sessions and to login flows, for machines where the tools are not on the default path.                                                                                                                                                                   |
| `contextLimit` | by model    | Overrides the context window size, in tokens, used for the context gauge.                                                                                                                                                                                                               |
| `trustedDirs`  | unset       | Absolute folders. Sessions started inside one skip the folder trust prompt.                                                                                                                                                                                                             |
| `accounts`     | `[]`        | Extra Claude accounts: `{ "id", "email"? }`. Maintained by the agent when accounts are added or removed.                                                                                                                                                                                |
| `locale`       | from `LANG` | `en` or `tr`. Language of the agent's own terminal output. Without it, a `LANG` starting with `tr` selects `tr`, anything else `en`.                                                                                                                                                    |
| `tmuxPrefix`   | `scherff-`  | Prefix of the tmux session names the agent creates.                                                                                                                                                                                                                                     |
| `providers`    | `[]`        | Extra agents that speak the Agent Client Protocol (ACP). See [Providers](#providers).                                                                                                                                                                                                   |
| `acp`          | see below   | `{ "flushMs": 1500, "killMs": 5000, "keepDays": 60 }`: how often streamed replies are flushed to the conversation, how long a provider process gets to exit after `SIGTERM` before it is killed, and how many days an ended session stays in the past-session list (`null` keeps them). |

### Providers

Each `providers` entry starts one ACP agent as a child process in the session folder. Adding another agent is one entry. The id `claude` is reserved for the built-in provider and `yolo` is not accepted as approval mode; ids are lowercase letters, digits, `_` and `-`, and must be unique.

| Field             | Default   | Meaning                                                                                                  |
| ----------------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `id`              | required  | Provider id carried on the wire.                                                                         |
| `label`           | required  | Name shown to users.                                                                                     |
| `cmd`             | required  | Command and arguments that start the agent, for example `["gemini", "--acp"]`.                           |
| `env`             | unset     | Extra environment variables for the process.                                                             |
| `loginCommand`    | unset     | Command named in the "not logged in" message. Unset shows the name of the program in `cmd`.              |
| `model`           | unset     | Model id set on every new session. Unset keeps the agent's own default (Gemini: `auto`).                 |
| `approvalMode`    | `default` | Mode set on every new session; it must be offered by the agent. `yolo` is refused: every tool call asks. |
| `resume`          | `false`   | Declare that the agent can load a stored session (`loadSession`); the hub offers resume only then.       |
| `maxSessions`     | unset     | Most sessions of this provider at once; `null` or unset means no limit.                                  |
| `initTimeoutMs`   | `30000`   | How long to wait for the agent to answer `initialize` (Gemini needs 8-20 s).                             |
| `promptTimeoutMs` | unset     | Longest a single turn may take; `null` or unset means no limit.                                          |
| `login`           | unset     | Login from the control conversation, see below.                                                          |
| `usage`           | unset     | Command that reports limits and login state, see [Usage and limits](#usage-and-limits).                  |
| `accounts`        | unset     | Several accounts of this provider, see [Several accounts per provider](#several-accounts-per-provider).  |

```json
{ "id": "gemini", "label": "Gemini", "cmd": ["agy", "acp"], "resume": true }
```

Gemini CLI stopped accepting personal Google accounts on 18 June 2026; Google's Antigravity CLI (`agy`, 1.5.27 here) replaces it and speaks ACP with `agy acp`. It reports `loadSession`, so `resume` is `true` for it. With `resume: true` the agent keeps the id of every session it starts in its state file, lists them as past sessions per folder, continues one with `session/load` (the replayed history is not sent again), and loads the sessions that were open again when the agent restarts. If the agent does not report `loadSession`, or the load fails, the resume ends with `resume_failed`.

#### Adding one from the panel

Control → Accounts → Add account → "My own agent (ACP)" does the same without editing `agent.json`. Give a name, the machine, the command and, if needed, secret values. The command is not run through a shell; pipes and redirects are refused.

- "Try and save" starts the command in an empty temporary folder, asks for a session and closes it. If that fails nothing is stored and the reason is shown.
- The agent's own permission modes are listed on its row. `default` is chosen when it is offered. Otherwise no session can start until you choose one. `yolo` is never listed, and an agent that reports no modes is refused.
- The command and the secrets are kept on that machine in `<scherffHome>/own-agents.json` (mode 600). They pass through the hub but are not stored there, and are not shown again.
- An agent with an open session cannot be removed.

`login` describes an interactive command that logs the agent in on this machine from the control conversation (see [Login from the control conversation](#login-from-the-control-conversation)):

| Field                  | Default  | Meaning                                                                                                                                                                                                           |
| ---------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cmd`                  | required | Command run in a private terminal pane, for example `["gemini"]`.                                                                                                                                                 |
| `env`                  | required | Environment for it, for example `{ "NO_BROWSER": "true" }`.                                                                                                                                                       |
| `urlPattern`           | required | Regular expression that finds the login link on screen.                                                                                                                                                           |
| `codePrompt`           | see note | Regular expression of the line that asks for the one-time code the owner brings from the login page.                                                                                                              |
| `userCodePattern`      | see note | For logins that show a code themselves: regular expression that finds that code. The panel shows it next to the link and nothing is typed into the pane. Give exactly one of `codePrompt` and `userCodePattern`.  |
| `successPattern`       | required | Regular expression that means the login worked.                                                                                                                                                                   |
| `emailPattern`         | unset    | Regular expression with one capturing group that reads the account's e-mail address from the screen after a successful login.                                                                                     |
| `failPattern`          | required | Regular expression that means it failed.                                                                                                                                                                          |
| `answers`              | `[]`     | Up to 8 `{ "pattern", "keys" }` entries: when a screen matches `pattern` before the link shows, the agent presses `keys` (tmux key names, at most 8, for example `["Enter"]`) once per appearance of that screen. |
| `firstScreenTimeoutMs` | `30000`  | How long the first screen may match neither the link nor an answer before the login fails with the screen's last line.                                                                                            |
| `timeoutMs`            | `300000` | How long to wait for the owner to finish.                                                                                                                                                                         |

```json
{
  "id": "gemini",
  "label": "Gemini",
  "cmd": ["agy", "acp"],
  "resume": true,
  "login": {
    "cmd": ["agy", "acp", "--login"],
    "env": {},
    "urlPattern": "https://accounts\\.google\\.com/\\S+",
    "codePrompt": "paste the authorization code",
    "successPattern": "Logged in as",
    "failPattern": "couldn't log in.*"
  }
}
```

### Login from the control conversation

Scherff stores no credentials. When a launch fails because the provider is not logged in, the owner gets one line naming the provider and the machine. If the provider has a `login` block, that line also has a `Log in` button. The agent then runs `login.cmd` in a private pane of a dedicated tmux server (socket `<tmuxPrefix>login`, so `tmux -L scherff-login ls` shows it; session panes stay on the default server, and stale login panes, also old ones on the default server, are removed when the agent starts), finds the link with `urlPattern`, and sends it to the control conversation. The owner opens the link on the phone, logs in with Google and pastes the one-time code into the control conversation. The agent types the code into the pane, waits for `successPattern` or `failPattern` (or `timeoutMs`), removes the pane and reports the result; the card turns into a check mark or a cross. The code passes through once: it is not logged, stored or mirrored, and the message that held it is deleted.

The screen texts are configuration, not code. A first-run consent or any other extra prompt that Gemini shows during login is handled by adding an `answers` entry or adjusting these patterns, not by changing the agent. `agy acp --login` prints the link, reads the code and exits; the pane stays until the agent has read its last screen, so a program that exits right after its result line is judged by that line.

### Usage and limits

`usage` shows the provider's limits and login state in the panel and in Telegram. The agent runs the command now and then (sooner again after a failure), with the environment of the account it asks about, and shows one bar per limit with its reset time.

| Field       | Default  | Meaning                                                                                         |
| ----------- | -------- | ----------------------------------------------------------------------------------------------- |
| `cmd`       | required | Command that prints the usage, for example `["/Users/you/.local/bin/agy", "usage", "--json"]`.  |
| `format`    | required | Name of the output parser: `antigravity` or `codex`.                                            |
| `timeoutMs` | `20000`  | Longest the command may run (at most 120000). A timeout is an error, not a "logged out" answer. |

With `format: "antigravity"` every bucket of every group in the JSON becomes one limit (group name as label, window, used share, reset time). A non-zero exit whose output says "sign in" means "not logged in"; any other failure is shown as an error. The command spends no quota. Use an absolute path: the agent's `PATH` is often shorter than your shell's (or set `sessionPath`).

Limits marked as model-specific (Claude's separate limit for one model, for example Fable) are display-only: they never raise the hub's quota level and never trigger a rollover. The agent never switches accounts by itself when a limit runs out.

`login.emailPattern` reads the e-mail address when a login succeeds, for example `"Logged in as (\\S+?)\\.?\\s*$"` (one capturing group, matched per line against the last screen). The address is stored with the account in `agent.json` and shown in the panel and in Telegram. A default-account login without a match still counts as logged in, but adding a new account fails when no e-mail is found (see below). A login that was made before this existed has no e-mail on record: log in again, or write it by hand:

```json
{ "accounts": [{ "id": "default", "provider": "gemini", "email": "you@example.com" }] }
```

### Several accounts per provider

The `accounts` block lets one machine run several accounts of an ACP provider, each in its own session, even at the same time. The first account is always the **default account**: the real `HOME` of the user the agent runs as, left untouched. Every account you add gets a `HOME` of its own.

| Field               | Default  | Meaning                                                                                                                                                        |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolation`         | required | Only `"home"`: the account runs with its own `HOME`.                                                                                                           |
| `private`           | `[]`     | Paths relative to `HOME` that are real folders in each account's home instead of links, so each account keeps its own data there (for example `.gemini`).      |
| `shared`            | `[]`     | Paths inside a `private` path that are links to the same path in the real `HOME`, so every account sees the same files (for example the conversation history). |
| `envFrom`           | `{}`     | Environment variables whose value comes from a command, for example `{ "GH_TOKEN": ["gh", "auth", "token"] }`: variable name to command and arguments.         |
| `keychainTimeoutMs` | `10000`  | Time limit of every `security` call (macOS), at most 60000.                                                                                                    |
| `envFromTimeoutMs`  | `10000`  | Time limit of every `envFrom` command, at most 60000.                                                                                                          |

Paths must be relative, without `..`. A `shared` path that is not inside a `private` path is refused when the agent starts.

A complete example for Gemini (Antigravity CLI, macOS):

```json
{
  "id": "gemini",
  "label": "Gemini",
  "cmd": ["/Users/you/.local/bin/agy", "acp"],
  "resume": true,
  "login": {
    "cmd": ["/Users/you/.local/bin/agy", "acp", "--login"],
    "env": {},
    "urlPattern": "https://accounts\\.google\\.com/\\S+",
    "codePrompt": "paste the authorization code",
    "successPattern": "Logged in as",
    "failPattern": "couldn't log in.*",
    "emailPattern": "Logged in as (\\S+?)\\.?\\s*$"
  },
  "usage": { "cmd": ["/Users/you/.local/bin/agy", "usage", "--json"], "format": "antigravity" },
  "accounts": {
    "isolation": "home",
    "private": [".gemini"],
    "shared": [".gemini/antigravity-cli/conversations", ".gemini/antigravity-cli/conversation_summaries.db", ".gemini/antigravity-cli/brain"],
    "envFrom": { "GH_TOKEN": ["gh", "auth", "token"] }
  }
}
```

#### How it works

- **Where an account lives.** `<scherffHome>/accounts/<id>/` (mode 700; `<id>` is eight random hex digits), with the account's `HOME` in `home/`. The account is listed in `agent.json` under `accounts` as `{ "id", "provider", "email" }`; entries without `provider` belong to Claude.
- **The mirror.** Before every start the agent makes `home/` look like your real `HOME`: each top-level entry becomes a link to the real one, so git settings, ssh keys and command-line tools keep working. Skipped: `.Trash`, the `private` paths, and in `Library` the folders `Keychains` and `Preferences`. `Library` and `Library/Preferences` are real folders filled with links, except the file `Library/Preferences/com.apple.security.plist`. New entries in the real home are linked at the next start and links whose target is gone are removed. Only links the agent made are touched; a real file or folder is never changed. Names with spaces are fine.
- **private and shared.** A `private` path is a real folder in the account's home, so the account keeps its own settings there. A `shared` path inside it is a link into the real home, so a conversation written by one account can be continued with another. Nothing is shared unless you list it. `.gemini` is not private by default: list it, as the example does.
- **The account's keychain.** On macOS the Antigravity CLI keeps its login in the login keychain. When the account is created the agent makes a scratch keychain, `home/Library/Keychains/scherff.keychain-db`, with a random password in `<id>/keychain.pass` (mode 600), and makes it the only and default keychain of that `HOME`. Before every session, login and usage check the agent unlocks it, so no dialog appears (each call is limited by `keychainTimeoutMs`). Your real keychain is not visible there, so one account's login can never be used by another. The password file gives separation, not secrecy: anyone who can read your files can read it.
- **`envFrom`.** Tools that keep their token in the login keychain, such as `gh`, find nothing in the scratch keychain. `envFrom` runs the command in the agent's own (real) environment before each start and puts its output into that session's environment only, so `gh` and `git` over https keep working. Values are never written to disk or to the log. If a command fails or prints nothing, the start fails with `envFrom <NAME> failed`.
- **Login and usage.** The login, the usage command and the session all run with `HOME=<account home>` plus the `envFrom` values. Adding an account runs the provider's `login` in a private terminal pane under that home (the flow described above) and reads the e-mail with `emailPattern`.
- **What is shared between accounts.** Everything linked from the real home (git, ssh, editor and shell settings, your projects) and every `shared` path. What is separate: the provider's login, its keychain, and every `private` path that is not `shared`.

#### Using it

1. Add the blocks above to the provider in `agent.json` and restart the agent.
2. In the panel or in Telegram open the machine's accounts, choose the provider and tap "Add account". Log in with Google the same way as before. When the e-mail has been read, the account appears with its limits. If the e-mail equals another account's of that provider (capital letters ignored), the login is refused as `duplicate`; if no e-mail could be read, the add fails. In both cases the new folder is removed. Write the default account's e-mail into `agent.json` (see above) so that adding the same Google account a second time is caught too.
3. When you start a session, pick the account; the last one used on that machine for that provider is offered first. "Switch account" on a session ends it and continues it in the same folder with another account of the same provider; this relies on the `shared` conversation paths, so check once that it works with your tool version.
4. Remove an account from the panel or Telegram. It is refused while a session uses the account (close the sessions first). Removing deletes `<scherffHome>/accounts/<id>/` with its keychain and the entry in `agent.json`; your real home is not touched.

By hand: to remove an account, close its sessions, delete `<scherffHome>/accounts/<id>/` and its object in the `accounts` list of `agent.json`, and restart the agent. To look at an account's keychain list, always set its home: `HOME=<scherffHome>/accounts/<id>/home security list-keychains -d user` must show only `scherff.keychain-db`.

#### Safety rules

- Run `security` only with `HOME` set to an account home, never with your real `HOME`: that would change your own keychain list. The agent itself refuses to run `security` when the account home is the real home.
- Never put your real home in `private`, and never link `Library/Keychains` or `Library/Preferences/com.apple.security.plist` into an account.
- Do not copy tokens between accounts or read the keychain: keeping them apart is the point.
- A tool that uses a keychain that does not exist opens a keychain dialog and hangs. Every account made by the agent has a keychain, so this should not happen.

#### Account limits

- Only macOS is tested. On Linux the keychain step is skipped (the Antigravity CLI then writes its login to a file); this is not verified.
- `gh` and `git` over https keep their token in the login keychain, so they need an `envFrom` entry as in the example. Other tools that read the login keychain need the same.
- Google: switching between your own accounts one after another is accepted. Using several accounts at the same time is not something Google promises to support; whether to do it is your decision and your responsibility. Scherff never switches accounts by itself when a limit is used up.
- Only `isolation: "home"` exists. Claude accounts keep their own way (`CLAUDE_CONFIG_DIR`).
- Model-specific limits are shown only; they do not count towards the hub's quota level.

#### Troubleshooting

- **A keychain dialog appears.** The account has no keychain (it was made by hand or its creation failed). Remove the account and add it again. Never run `security` without `HOME=<account home>`.
- **"Please sign in" for a new account.** The login did not finish or its keychain is locked; log in again from the accounts view.
- **Adding fails with "no e-mail address was found".** `emailPattern` does not match the line the tool prints after login; check the pattern against the real screen.
- **`gh` says it is not logged in inside a session.** Add the `GH_TOKEN` entry to `envFrom` and check that `gh auth token` works in your own terminal.
- **The start fails with `envFrom <NAME> failed`.** The command exited with an error, printed nothing or took longer than `envFromTimeoutMs`.
- **Every Claude hook seems to arrive twice.** A leftover global hook of another tool in `~/.claude/settings.json` can post to the same socket. The agent accepts only posts from its own `scherff-hook.ts` (they carry the secret from `hook-token` in the agent home, which only the per-session hook command knows) and ignores the rest, so nothing needs to be edited.

### Continue with another model

With `rollover` set, a session offers "Continue with another model" in the panel and Telegram (the dashboard's session row; it is not on the quota notice, because a model whose quota is used up cannot write the handoff note). The user picks a provider and account, then either "Replace this conversation" (the old session ends) or "Open beside this one" (the old session stays open). The agent asks the old session for a handoff note, opens the target session, waits for it to connect (`helloTimeoutMs`), hands it the note and links the new conversation to the old one. A second press while a continue is pending is refused with `rollover_in_progress`. If the target cannot be opened, the old session is kept and a notice in the old conversation says why.

- **Claude sessions** write the note to `<scherffHome>/handoff/<tag>.md` and call the `handoff` tool of the bridge with that path.
- **Provider (ACP) sessions** get a small MCP server, `bin/scherff-handoff.ts`, in their session. Its `handoff` tool takes the note text in the `note` argument, because a provider may not be able to write outside its workspace.
- The `rollover` capability is declared only when `rollover` is set, so the button does not appear on machines where it would be refused.
- The automatic rollover at `thresholdTokens` continues on the same provider and account. Switching accounts when a quota runs out no longer exists; the old `quotaLimit` is gone and an account is changed only by the user, with "Switch account" or "Continue with another model".

### Alarms

Every session also gets an `alarm` tool next to `handoff` (in the bridge for Claude, in `bin/scherff-handoff.ts` for provider sessions). It creates, lists, pauses, resumes and cancels alarms through the hub and waits `alarmReplyTimeoutSeconds` (default 30) for the answer. See [docs/alarms.md](../../docs/alarms.md).

### Known limits

- The stop button on a Gemini session closes the session (the child process is cancelled and ended). The new core has no separate "interrupt the turn" action; closing is the only way to stop a running turn.
- When several logins are waiting, the owner's next text in the control conversation goes to the oldest one, and a pending Claude account login takes it first.
- A provider login cannot be cancelled by the owner, only left to its `timeoutMs`.
- Provider sessions have no hand-over (to another machine), compact, terminal or sub-agent list; their buttons are not shown and an old button answers that the provider does not support it. Accounts and limits exist for a provider only when it has `accounts` or `usage` (see above).
- Every tool call asks for permission. Only the provider's "allow once" and "reject once" options are shown as buttons.

## Manual smoke test with real Gemini

The automated tests use a fake ACP agent and a fake login program and never start `gemini`. Run this once, on the real machine, after installing Gemini CLI and adding the provider entry (with its `login` block) to `agent.json`. Do not log in on the machine beforehand if you want to test the login.

1. Control login. In the control conversation start a new session with Gemini. The launch fails with the "not logged in" line and a `Log in` button. Tap it: the Google link arrives. Open it on the phone, log in with Google, paste the code into the control conversation. Expected: the message with the code disappears and the card shows the check mark. If Gemini shows a consent screen or any other prompt that the patterns do not cover, add a pattern to the provider's `login` block; the code is not changed for it.
2. Start. Start the session again from the control conversation (new session, the folder, Gemini). A topic called `Gemini · ...` appears.
3. Prompt. Write a message in the topic. Expected: the reply streams in and the Done card follows.
4. Permission. Ask for something that needs a tool, for example listing the folder. Expected: a permission card with only an "allow once" and a "reject" button; allowing runs the tool and shows its result.
5. Thoughts. Set the mirror level to Detay (full) and send another message: the thinking text appears as a quote before the reply. Set it to Özet (summary): no thinking text.
6. Stop. Send a long task, then tap the stop button and confirm. Expected: the session is closed and its process is gone (`ps` shows no `gemini --acp`).
7. Close. Close an idle session from the dashboard. Expected: the same, with no crash notice.
8. Restart and resume. With a session open, restart the agent. Expected: the session comes back in the same conversation, the old messages are not repeated, and a new message is answered with the earlier context.

## Programmatic use

```ts
import { createAgent, loadAgentConfig } from '@scherff/agent'

const home = '/tmp/scherff-agent'
const agent = createAgent({ config: loadAgentConfig(home), home })
await agent.start()
await agent.stop()
```

`createAgent` accepts a `runtime` object (command runner, clock, git, project folder, usage probe) so tests can run without touching the real machine, and a `plugins` list of agent plugins.

## Plugins

`agent.json` may list agent plugins. Each entry names a module (an absolute path, a path starting with `.` relative to the agent home, or a package name) and optional options:

| Key                | Meaning                                                                        |
| ------------------ | ------------------------------------------------------------------------------ |
| `plugins`          | List of `{ "module": "...", "options": { ... } }`; default empty.              |
| `plugins[].module` | The module must export `createAgentPlugin(options)` returning an agent plugin. |

The agent loads the plugins when it starts and stops them when it stops. A module that cannot be loaded or does not export `createAgentPlugin` stops the agent with an error naming the module. A plugin may ask the context for `providerCommand('claude', accountId?)`: the binary the agent itself runs and that account's environment, without `SCHERFF_TAG` and `SCHERFF_ACCOUNT`, and without an inherited `CLAUDE_CONFIG_DIR` for the default account. It returns `undefined` for an unknown provider or account.
