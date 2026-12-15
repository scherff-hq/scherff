[Türkçe](tr/configuration.md)

# Configuration reference

Scherff has three things to configure: the hub (`hub.json`), the agent on each machine (`agent.json`) and a few environment variables. Both JSON files are optional where noted, are read once at start, and must be readable only by their owner (mode 600); otherwise the program refuses to start and tells you to run `chmod 600`. An invalid file stops the start with the field name and the reason. After a change, restart the hub or the agent: the agent with `systemctl --user restart scherff.agent` (Linux) or `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS); the hub with `systemctl --user restart scherff.hub`, `launchctl kickstart -k gui/$(id -u)/scherff.hub` or, with Docker, `docker compose up -d`.

## Where the files live

| What                                                                                       | Default                                  | Override                         |
| ------------------------------------------------------------------------------------------ | ---------------------------------------- | -------------------------------- |
| Hub home (`hub.json`, `hub.db`, `transcripts/`, `files/`, `hub.log`, `adapters/`)          | `~/.scherff-hub`                         | `SCHERFF_HUB_DIR`                |
| Agent home (`agent.json`, `daemon.sock`, `daemon.log`, `state.json`, `inbox/`, `handoff/`) | `~/.scherff`                             | `SCHERFF_DIR`                    |
| Agent code and command (made by `install.sh`)                                              | `~/.scherff-src`, `~/.local/bin/scherff` | `SCHERFF_SRC`, `SCHERFF_BIN_DIR` |

In the Docker stack the hub home is `/data` (the `hub-data` volume) and `hub.json` is generated from `.env` unless `SCHERFF_CUSTOM_CONFIG=1`.

## Environment variables

| Variable                                                                                                                                                                                                               | Used by                      | Meaning                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SCHERFF_HUB_DIR`                                                                                                                                                                                                      | hub, `scherff-web`, CLI      | Hub home folder.                                                                                                                                                                                                         |
| `SCHERFF_DIR`                                                                                                                                                                                                          | agent, CLI                   | Agent home folder.                                                                                                                                                                                                       |
| `SCHERFF_HUB_URL`, `SCHERFF_MACHINE`, `SCHERFF_TOKEN`, `SCHERFF_NAME`                                                                                                                                                  | `scherff pair`, `install.sh` | Defaults for `--hub`, `--machine`, `--token`, `--name`; `SCHERFF_FOLDER` and `SCHERFF_REPOS` default `--folder` and `--repos`. Prefer the token in the environment over `--token`, which is visible in the process list. |
| `SCHERFF_REPO`, `SCHERFF_REF`, `SCHERFF_SRC`, `SCHERFF_BIN_DIR`                                                                                                                                                        | `install.sh`                 | Source repository, branch or tag (default `main`), checkout folder, folder for the `scherff` command.                                                                                                                    |
| `SCHERFF_SITE`, `SCHERFF_PUBLIC_ORIGIN`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SCHERFF_LOCALE`, `SCHERFF_HTTP_PORT`, `SCHERFF_HTTPS_PORT`, `SCHERFF_CUSTOM_CONFIG`, `SCHERFF_FCM_SERVICE_ACCOUNT_FILE` | Docker stack (`.env`)        | See [install/hub-docker.md](install/hub-docker.md#settings-in-env).                                                                                                                                                      |
| `SCHERFF_HUB_ORIGIN`, `SCHERFF_SECRETS_DIR`, `SCHERFF_OTA_TOKEN_FILE`                                                                                                                                                  | `scripts/release-desktop.sh` | See [install/desktop.md](install/desktop.md).                                                                                                                                                                            |
| `SCHERFF_TEST_PG_URL`, `SCHERFF_REQUIRE_PG`, `SCHERFF_REQUIRE_TMUX`                                                                                                                                                    | tests                        | See [../CONTRIBUTING.md](../CONTRIBUTING.md).                                                                                                                                                                            |

The agent also sets `SCHERFF_TAG`, `SCHERFF_ACCOUNT`, `SCHERFF_LAUNCHED`, `SCHERFF_ARGS`, `SCHERFF_WRAPPED` and `SCHERFF_LAUNCH_FILE` for the sessions it starts. They are internal; do not set them.

## Command line

```text
scherff pair --hub wss://host/agent --machine <id> --token <token> [--name <label>] [--folder <path>] [--repos <path>]
scherff install <agent|hub> [--dry-run] [--label <name>]
scherff uninstall <agent|hub> [--dry-run] [--label <name>]
scherff hub init --origin https://panel.example.com [--database postgres://...] [--force]
scherff status

bun packages/core/bin/scherff-hub.ts serve
bun packages/core/bin/scherff-hub.ts machine add <name> | list | revoke <id>

bun packages/adapter-web/bin/scherff-web.ts password        (asks for the new password at the prompt)
bun packages/adapter-web/bin/scherff-web.ts login-link
bun packages/adapter-web/bin/scherff-web.ts pair-link
bun packages/adapter-web/bin/scherff-web.ts revoke
```

Run the last two groups in the hub's clone, and with Docker prefix them with `docker compose exec hub`. The other pages write them as `scherff-hub` and `scherff-web` for short.

Run the last two groups as `bun packages/core/bin/scherff-hub.ts ...` and `bun packages/adapter-web/bin/scherff-web.ts ...` (in Docker through `docker compose exec hub`). `scherff-web` reads `hub.json` of the hub home, so run it as the user who runs the hub. `revoke` signs out every panel session and every paired phone or desktop app.

## Hub (`hub.json`)

The file may be left out; every field has a default.

| Field                                                                  | Default                    | Meaning                                                                                                                                                                                                      |
| ---------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `port`                                                                 | `7787`                     | Port agents connect to. `0` picks a free one.                                                                                                                                                                |
| `hostname`                                                             | `127.0.0.1`                | Bind address. Keep loopback behind a reverse proxy.                                                                                                                                                          |
| `path`                                                                 | `/agent`                   | WebSocket path of the agent endpoint; must start with `/`.                                                                                                                                                   |
| `publicOrigin`                                                         | unset                      | Optional. The address agents reach the hub at (for example `https://scherff.example.com`). The panel's Add machine install command uses it; unset, the panel builds the address from the page it is open on. |
| `locale`                                                               | `en`                       | `en` or `tr`; language of notice texts.                                                                                                                                                                      |
| `database.url`                                                         | `sqlite:<hub home>/hub.db` | `postgres://`, `postgresql://`, `sqlite:`, `sqlite://`, `file:` or `:memory:`.                                                                                                                               |
| `syncTimeoutSeconds`                                                   | off                        | Turns on repository sync when sessions open; the longest a sync may take (capped by the protocol).                                                                                                           |
| `pluginSessionStartTimeoutSeconds`                                     | `300`                      | At most `3600`. How long a plugin's `startSession` waits for the launched session to connect.                                                                                                                |
| `idle.closeMinutes`, `idle.warnMinutes`                                | off                        | Close idle sessions after this long, warning first (`warnMinutes` must be smaller). Both required together.                                                                                                  |
| `queue.maxEntries`, `queue.previewChars`                               | `10`, `80`                 | Messages held per busy session; preview length.                                                                                                                                                              |
| `quota.warnPercent`, `quota.criticalPercent`                           | `80`, `95`                 | Quota levels that raise a notice (`warnPercent` must be smaller).                                                                                                                                            |
| `retention.messagesDays`, `filesDays`, `transcriptsDays`, `eventsDays` | `60`, `60`, `60`, `7`      | Days kept; `null` keeps forever.                                                                                                                                                                             |
| `adapters`                                                             | `[]`                       | `{ "module": string, "options"?: object }` entries. Each module exports `createAdapter(options)`.                                                                                                            |
| `plugins`                                                              | `[]`                       | Same shape; each module exports `createPlugin(options)`. See [plugins.md](plugins.md).                                                                                                                       |
| `alarms`                                                               | see below                  | Scheduled prompts; how they work is in [alarms.md](alarms.md).                                                                                                                                               |

A module is a bare package name, an absolute path, or a path starting with `.`. A bare name is looked up from the hub home first and then among the packages installed with the hub; a relative path is relative to the hub home, not to the folder you start the hub from. Adapters are loaded first; a module that cannot be loaded stops the hub with `cannot load adapter module <name>` or `cannot load plugin module <name>`.

### `alarms`

Every key is optional. The keys marked "Santral" are defaults only: the owner can override them in the Santral's alarms settings panel, the override is kept in the hub database and wins at once (no restart), and resetting a field brings the `hub.json` value back. The values are checked at start: the limits must be positive whole numbers (`runsDays` may be `null`), `maxActive` at most 500 and `maxActivePerSession` not higher than `maxActive`. `titleChars` is at most 120. A stored override that no longer fits the `hub.json` values (for example after lowering `maxActive`) is dropped at start with a notice naming the field, and the `hub.json` value is used for it.

| Key                       | Default | Santral | Meaning                                                                                                          |
| ------------------------- | ------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| `enabled`                 | `true`  | no      | `false` turns alarms off: `/alarm` and the `alarm` tool answer that alarms are turned off.                       |
| `timezone`                | unset   | no      | IANA zone name for cron alarms and local wall times. Unknown names stop the start. With none, those are refused. |
| `sweepSeconds`            | 60      | no      | How often the hub re-checks for due alarms besides its timer.                                                    |
| `titleChars`              | 40      | no      | Length of the title taken from the prompt when none is given.                                                    |
| `lateAfterSeconds`        | 60      | yes     | A run this far behind is late; a one-shot this far behind is missed.                                             |
| `minIntervalMinutes`      | 5       | yes     | Smallest gap between the runs of a cron alarm.                                                                   |
| `maxActive`               | 100     | yes     | Most active and paused alarms in total.                                                                          |
| `maxActivePerSession`     | 10      | yes     | Most per session chain.                                                                                          |
| `pauseAfterFailures`      | 5       | yes     | Failed runs in a row before a recurring alarm is paused.                                                         |
| `awaitTimeoutSeconds`     | 600     | yes     | How long a run waits for a session that is asking a question.                                                    |
| `reconnectTimeoutSeconds` | 120     | yes     | How long a run waits for a session to be live after its machine reconnects.                                      |
| `runsDays`                | 60      | yes     | Days of run history kept; `null` keeps it.                                                                       |

## Web adapter options

Entry `"module": "@scherff/adapter-web"` in `adapters`. Options are strict: an unknown key stops the start.

| Option                                     | Default                | Meaning                                                                                                                            |
| ------------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `publicOrigin`                             | required               | The address people type in the browser (scheme, host, port; no path). Writes and socket upgrades must carry exactly this `Origin`. |
| `port`                                     | `7788`                 | Panel and client API port.                                                                                                         |
| `hostname`                                 | `127.0.0.1`            | Interface to bind.                                                                                                                 |
| `basePath`                                 | `/`                    | URL prefix, starts and ends with `/`.                                                                                              |
| `trustProxy`                               | `false`                | Read the client address from the last `X-Forwarded-For` hop. Only behind a proxy that sets it.                                     |
| `locale`                                   | hub locale             | `en` or `tr`; default panel language.                                                                                              |
| `deviceIdleDays`                           | `180`                  | Days of non-use after which a paired device stops working; `null` never expires.                                                   |
| `appId`                                    | `com.scherffhq.mobile` | Android application id the pair page offers to open. Must look like `com.example.app`.                                             |
| `notificationRetentionDays`                | `30`                   | Days notifications are kept.                                                                                                       |
| `notificationDelaySeconds`                 | `8`                    | How long a push waits before sending, so it is dropped when you read the message first.                                            |
| `presenceIdleSeconds`                      | `120`                  | A client counts as present (no push) this long after its last activity.                                                            |
| `pushTitleMaxChars`, `pushPreviewMaxChars` | `80`, `140`            | Text limits of a push notification.                                                                                                |
| `fcmServiceAccountFile`                    | unset                  | Path to the Firebase service account key; without it push is off.                                                                  |
| `otaAdminHostname`, `otaAdminPort`         | `127.0.0.1`, `7789`    | Where the update admin endpoint listens.                                                                                           |
| `otaMaxUploadBytes`                        | `268435456`            | Largest update upload.                                                                                                             |
| `otaKeepApks`, `otaKeepDesktop`            | `5`, `5`               | Releases of each kind the hub keeps.                                                                                               |
| `quotaWaitSeconds`                         | `60`                   | At most `3600`. How long the Control quota card shows waiting before it reports that no usage data arrived.                        |

More about the panel, proxies and sign-in: `packages/adapter-web/README.md`.

## Telegram adapter options

Entry `"module": "@scherff/adapter-telegram"`. Strict. Set up in [telegram.md](telegram.md).

| Option       | Default                    | Meaning                                                                  |
| ------------ | -------------------------- | ------------------------------------------------------------------------ |
| `token`      | required                   | Bot token.                                                               |
| `chatId`     | required                   | The forum group id.                                                      |
| `ownerId`    | required                   | The only Telegram user the bot listens to.                               |
| `apiBase`    | `https://api.telegram.org` | Bot API address.                                                         |
| `tableWidth` | `36`                       | Widest table (10 to 200 characters) drawn as a box.                      |
| `locale`     | hub locale                 | `en` or `tr`.                                                            |
| `webLogin`   | off                        | `{ "command": [...] }` that prints panel links and revokes web sessions. |

## Agent (`agent.json`)

`scherff pair` creates the file with the first four fields. The agent refuses to start without it.

| Field                      | Default                                  | Meaning                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hubUrl`                   | required                                 | `wss://` address of the hub's `/agent` path. `ws://` only for `localhost`, `127.x.x.x` and `[::1]`.                                                                                                                                                                                                                              |
| `machineId`                | required                                 | Id of this machine on the hub; letters, digits, `_` and `-`.                                                                                                                                                                                                                                                                     |
| `token`                    | required                                 | Secret issued by `scherff-hub machine add`.                                                                                                                                                                                                                                                                                      |
| `name`                     | required                                 | Display name.                                                                                                                                                                                                                                                                                                                    |
| `favorites`                | `[]`                                     | Folders sessions may start in: `{ "label", "path", "repo"? }`. The agent adds entries when the hub clones a repository.                                                                                                                                                                                                          |
| `reposDir`                 | unset                                    | Absolute folder where the hub may clone repositories. Without it Add repo is refused.                                                                                                                                                                                                                                            |
| `keepAwake`                | `false`                                  | Keep the machine awake while a session is live. macOS only; the agent refuses to start with it elsewhere.                                                                                                                                                                                                                        |
| `subagents`                | `{ "maxListed": 8, "tailBytes": 65536 }` | Running sub-agents listed, and transcript bytes read per sub-agent.                                                                                                                                                                                                                                                              |
| `rollover`                 | unset                                    | `{ "thresholdTokens", "helloTimeoutMs", "subagentThresholdTokens"? }`. When a session reaches `thresholdTokens` of context the agent asks for a handoff note and continues in a fresh session on the same account. Once you save Memory and handoff in the panel (Control), those settings override this block on every machine. |
| `sessionPath`              | unset                                    | `PATH` given to launched sessions and login flows, for tools outside the default path.                                                                                                                                                                                                                                           |
| `contextLimit`             | by model                                 | Context window size in tokens for the gauge.                                                                                                                                                                                                                                                                                     |
| `trustedDirs`              | unset                                    | Absolute folders where sessions skip the folder trust prompt.                                                                                                                                                                                                                                                                    |
| `accounts`                 | `[]`                                     | Extra accounts: `{ "id", "email"?, "provider"? }`. Maintained by the agent.                                                                                                                                                                                                                                                      |
| `locale`                   | from `LANG`                              | `en` or `tr`.                                                                                                                                                                                                                                                                                                                    |
| `tmuxPrefix`               | `scherff-`                               | Prefix of the tmux session names. Give a second agent on the same machine another prefix.                                                                                                                                                                                                                                        |
| `plugins`                  | `[]`                                     | `{ "module", "options"? }`; each module exports `createAgentPlugin(options)`.                                                                                                                                                                                                                                                    |
| `alarmReplyTimeoutSeconds` | `30`                                     | Positive integer. How long the `alarm` tool of a session waits for the hub's answer before it reports `hub_timeout`.                                                                                                                                                                                                             |
| `providers`                | `[]`                                     | Extra ACP agents, below.                                                                                                                                                                                                                                                                                                         |
| `acp`                      | see below                                | Timings for ACP providers.                                                                                                                                                                                                                                                                                                       |

`acp` fields (all optional): `flushMs` 1500, `killMs` 5000, `drainMs` 250, `maxLineLength` 8388608, `openDeadlineMs` 45000 (must stay below the hub's launch and resume command timeouts), `keepDays` 60 (`null` keeps ended sessions forever).

### Providers

Claude is built in (the id `claude` is reserved). Gemini through Antigravity's `agy` is built in and active when the binary is found. Any other agent that speaks the Agent Client Protocol is one entry:

```json
{ "id": "gemini", "label": "Gemini", "cmd": ["agy", "acp"], "resume": true }
```

| Field             | Default   | Meaning                                                                                                                                                                                                   |
| ----------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | required  | Lowercase letters, digits, `_`, `-`; unique. An entry with a built-in id replaces the built-in one.                                                                                                       |
| `label`           | required  | Name shown to users.                                                                                                                                                                                      |
| `cmd`             | required  | Command and arguments that start the agent.                                                                                                                                                               |
| `env`             | unset     | Extra environment variables.                                                                                                                                                                              |
| `model`           | unset     | Model id set on every new session.                                                                                                                                                                        |
| `approvalMode`    | `default` | Mode set on every new session. `yolo` is refused: every tool call asks.                                                                                                                                   |
| `resume`          | `false`   | The agent can load a stored session.                                                                                                                                                                      |
| `maxSessions`     | unset     | Most concurrent sessions of this provider.                                                                                                                                                                |
| `initTimeoutMs`   | `30000`   | Wait for the agent's `initialize` answer.                                                                                                                                                                 |
| `promptTimeoutMs` | unset     | Longest single turn.                                                                                                                                                                                      |
| `login`           | unset     | Login from the Control screen: `cmd`, `env`, `urlPattern`, `codePrompt`, `successPattern`, `failPattern` (all required), `emailPattern`, `answers`, `firstScreenTimeoutMs` (30000), `timeoutMs` (300000). |
| `usage`           | unset     | `{ "cmd": [...], "format": "antigravity", "timeoutMs": 20000 }`: command that reports limits.                                                                                                             |
| `accounts`        | unset     | Several accounts of one provider: `isolation: "home"`, `private`, `shared`, `envFrom`, `envFromBestEffort`, `keychainTimeoutMs`, `envFromTimeoutMs`.                                                      |

The semantics of `login`, `usage` and `accounts` are explained with examples in `packages/agent/README.md` (Providers, Login, Usage and limits, Several accounts per provider).
