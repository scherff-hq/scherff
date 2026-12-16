# @scherff/core

The hub. It accepts machine agents over WebSocket, keeps every session as a conversation in a database, appends each change to an event log and lets in-process adapters (web, Telegram, your own) read that log and send intents back. Core never writes human text: system messages carry notice codes that adapters render.

## Starting it by hand

The hub reads `hub.json` from its home directory: `$SCHERFF_HUB_DIR` if set, otherwise `~/.scherff-hub`. The folder is created with mode 700. `hub.json` may be left out entirely (every field has a default); if it exists it must be mode 600.

```sh
export SCHERFF_HUB_DIR=/tmp/scherff-hub
bun packages/core/bin/scherff-hub.ts machine add laptop
bun packages/core/bin/scherff-hub.ts serve
```

`machine add <name>` prints `<id> <token>` once. Put the id and token into that machine's `agent.json`. Adding the same name again rotates the token and keeps the id.

```sh
scherff-hub serve
scherff-hub machine add <name>
scherff-hub machine list
scherff-hub machine revoke <id>
```

`serve` logs the bound address and stops on `SIGINT` and `SIGTERM`. Everything the hub writes lives in its home: `hub.json`, `hub.db` (SQLite only), `transcripts/`, `files/` and `hub.log`.

## hub.json

| Field                                                                  | Default                | Meaning                                                                                                                                                                               |
| ---------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`                                                                 | `7787`                 | Listening port; `0` picks a free one.                                                                                                                                                 |
| `hostname`                                                             | `127.0.0.1`            | Bind address. Only set it when something in front of the hub needs it.                                                                                                                |
| `path`                                                                 | `/agent`               | WebSocket path agents connect to.                                                                                                                                                     |
| `locale`                                                               | `en`                   | Language adapters get for notice texts (`en`, `tr`).                                                                                                                                  |
| `database.url`                                                         | `sqlite:<home>/hub.db` | `postgres://` or `postgresql://` for PostgreSQL; `sqlite:`, `sqlite://`, `file:` or `:memory:` for SQLite.                                                                            |
| `syncTimeoutSeconds`                                                   | off                    | Turns on repository sync when sessions open; the longest a sync may take.                                                                                                             |
| `idle.closeMinutes`, `idle.warnMinutes`                                | off                    | Close idle sessions after this long, warning first (`warnMinutes` must be smaller).                                                                                                   |
| `queue.maxEntries`, `queue.previewChars`                               | `10`, `80`             | Held messages per session and the preview length.                                                                                                                                     |
| `quota.warnPercent`, `quota.criticalPercent`                           | `80`, `95`             | Quota levels that raise a notice.                                                                                                                                                     |
| `retention.messagesDays`, `filesDays`, `transcriptsDays`, `eventsDays` | `60`, `60`, `60`, `7`  | Days kept; a field left out takes the default, `null` keeps forever.                                                                                                                  |
| `alarms`                                                               | see below              | Scheduled alarms: `enabled`, `timezone`, the editable limits and their defaults. See [docs/alarms.md](../../docs/alarms.md) and [docs/configuration.md](../../docs/configuration.md). |
| `adapters`                                                             | `[]`                   | List of `{ "module": "<path or package>", "options": { ... } }`. Each module exports `createAdapter(options)` returning an `Adapter`.                                                 |

An invalid `hub.json` stops the start with the field and the reason.

## Network and TLS

The hub speaks plain WebSocket and listens on `127.0.0.1` unless `hostname` says otherwise. It has no built-in TLS: publish `/agent` through a reverse proxy (nginx, Caddy) or a tunnel (Cloudflare Tunnel, Tailscale Funnel) and give agents the `wss://` address. Agents refuse `ws://` for anything but a loopback address.

## Embedding

```ts
import { createCore, hubHome, loadHubConfig } from '@scherff/core'

const home = hubHome()
const core = createCore({ home, config: loadHubConfig(home), adapters: [myAdapter] })
const { port } = await core.start()
const { id, token } = await core.machines.add('laptop')
await core.stop()
```

`stop()` stops the adapters, closes the agent links and the database and clears every timer.
