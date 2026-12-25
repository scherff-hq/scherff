[Türkçe](tr/architecture.md)

# Architecture

This page describes how Scherff is put together: the packages, the data model, the adapter interface and the client API. The core, the agent, the SDK, the web adapter with its client API (section 4), the Telegram adapter and the plugin loader are all implemented. For how to run it see [quick-start.md](quick-start.md); for the security properties see [security.md](security.md).

## 1. Goals

- A core that does not depend on any chat service and contains nothing specific to one person or deployment.
- Adapters (web panel, Telegram, the phone app through the client API) that connect to the core as equals. None of them is required.
- Personal or site-specific needs live in plugins, outside the core.

## 2. Repository layout

One repository, Bun workspaces:

```
packages/
  protocol/          hub<->agent and bridge<->agent schemas (zod), versioned
  agent/             machine agent: tmux, launcher, transcripts, account and login,
                     quota, repo sync, session handover, terminal stream,
                     bridge MCP server and hooks, ACP provider sessions
  core/              hub: session directory, conversation store, actions, event path,
                     queues, questions and permissions, plugin loader
  sdk/               adapter and plugin interfaces (types and helpers); the only
                     package external developers depend on
  client/            client state and API schemas shared by the web panel and the phone app
  ui/                the React Native Web screens used by the web panel and the phone app
  adapter-web/       web panel server, client API, pairing, push, update endpoints
  adapter-telegram/  Telegram adapter
  cli/               the `scherff` command: pair, install or remove the services, hub init, status
docs/
```

The phone app lives in a separate repository, [scherff-mobile](https://github.com/scherff-hq/scherff-mobile), and uses the client API of this one (`@scherff/client`, `@scherff/ui` and the schemas of `@scherff/adapter-web/api`).

### Dependency rules

Enforced by lint:

- `core` knows no adapter.
- Adapters may import `sdk` and `protocol` and never `core`. Plugins are constrained by the plugin API, not by lint.
- `agent` depends only on `protocol`.
- `protocol` depends on nothing; `sdk` on `protocol`; `core` on `protocol` and `sdk`; `cli` may import any package.

## 3. Core data model

Identifiers (ULIDs) belong to the core, not to any adapter.

- **Conversation.** The conversation of one session, or a control conversation. Fields include title, machine, state (open or closed) and folder.
- **Message.** Author (user, session, system or plugin), body, attachments, edited and deleted flags, timestamp.
- **Body format.** Not HTML. A message body is a list of structured blocks: markdown text, code, table, question card, screenshot (terminal), status card, file. Each adapter renders blocks in its own medium (Telegram HTML, DOM, a mobile component). Adapter-specific layout rules, such as "a table that fits becomes a box, one that does not becomes a card", belong to that adapter.
- **Action.** Buttons carry typed actions, not strings, for example `{ type: 'permission.verdict', askId, verdict: 'allow' }`. The core records actions. An adapter with tight limits (Telegram caps callback data at 64 bytes) keeps its own table of short keys; there is no shared callback string language. Dashboard actions have no id: an adapter runs them with `perform { action }`, only message buttons are invoked by id.
- **Ask, permission, held queue, dashboard.** Typed records in the core store. The dashboard state also carries the alarms (with their latest run) and, for the owner, the alarm limits; the Santral reads them from there and acts through the `alarm.pause`, `alarm.resume`, `alarm.cancel`, `alarm.delete`, `alarm.archive`, `alarm.restore`, `alarm.remove`, `alarm.archiveFinished` and `alarm.settings` actions. Jobs take `job.archive`, `job.restore`, `job.remove` and `job.archiveFinished`; archiving only hides an item, removing sets `deletedAt` and keeps the data.
- **Alarm.** A scheduled prompt owned by the hub: title, status (`active`, `paused`, `done`, `cancelled`), target (a conversation, or a new session on a machine and folder with provider and account), prompt, schedule (once at an instant, or cron with an IANA zone), next run, whether it pushes on fire, who made it (the owner or a session conversation) and a count of failures in a row.
- **Alarm run.** One occurrence of an alarm, created exactly once when it falls due: scheduled time, late and skipped counts, and a state (`pending`, `waiting`, `delivering`, `delivered`, `failed`, `interrupted`, `superseded`, `missed`). Limits the owner edits are kept as one override row in the settings table. See `docs/alarms.md`.
- **Store.** SQLite by default, PostgreSQL optional. Retention is configurable.

## 4. Adapter interface

```ts
interface Adapter {
  id: string
  start(ctx: AdapterContext): Promise<void>
  stop(): Promise<void>
}
```

`AdapterContext` lets an adapter:

- subscribe to events (`conversation.*`, `message.*`, `ask.*`, `dashboard.*`);
- send intents (user message, invoke action, upload file, read mark);
- keep its own mapping table between core identifiers and its own ones (for example Telegram message and topic numbers).

Adapter ids and origins: every adapter has an `id` (`web`, `telegram`). The core passes the calling adapter's id with each intent, so a user message it stores carries `origin` set to that id, or `terminal` for a prompt typed in the session itself. `userMessage` and `uploadFile` answer `{ ok: true, messageId }` with the id of the stored message, so an adapter can map its own message number to it. An adapter uses `origin` to avoid echoing its own messages back and to mark where the others came from. A user message in a session conversation also carries an optional `delivery`: `stored` once the hub holds it, `delivered` once the agent has acknowledged the `inbound` command that carried it (the bridge accepted it for Claude, the turn was started for ACP providers), which is not a promise that the model has read it. Text messages held because the session is busy, its machine is offline (the grace period before its sessions end) or it is being handed over stay `stored` until the joined inbound is acknowledged, then all of them turn `delivered` through a `message.updated` event, also after a rollover moved them to the successor. File uploads are not held: while the machine is offline they are refused. Messages from before the field have none, and adapters must not edit a mirrored message for a `delivery` change alone (Telegram does not). The web panel draws a clock, one tick or two from it. Adapters are independent: the web panel never imports or mentions another adapter, and the Telegram adapter is optional (its panel login buttons only run the web adapter's command line shortcuts).

Properties:

- The core is the single source of truth. If an adapter crashes, the core and the other adapters are unaffected; when it returns, it catches up on missed events by sequence number.
- Behaviour specific to one service (edit-in-place status messages, topic creation and closing, download size limits, rate limits) stays inside that adapter.
- The web panel and a mobile app use the same client API: HTTP plus a WebSocket event stream. The web panel is the first client of that API.

### Client API

The web adapter serves the client API under its base path (`<base>`); schemas are zod objects in `packages/client/src/api/schemas.ts`, exported as `@scherff/client/schemas` and `@scherff/adapter-web/api`, so a mobile app can reuse them. Everything except the login page and `POST pair` needs a session cookie; an anonymous page request is redirected to `<base>login`, anything under `api/` or `ws` answers 401. A cookie write must carry the configured public origin as `Origin`; every write is `application/json` or `multipart/form-data`.

A paired device sends `Authorization: Bearer <token>` instead. A request with that header is a device request only: an invalid token answers 401 and the cookie is never tried, a present `Origin` must equal the public origin (an absent one is fine, as in a native client), the response never sets a cookie and the token is not read from the query string. A device does everything the panel does except make a new pair link (`POST api/devices/pair` answers 403 to it). `POST pair` takes `{ code, name, platform: "android", appVersion }` and answers `{ token, device, apiVersion }`; it has its own limit, separate from the login one (10 per address per 15 minutes, 600 per hour; a good pairing is not counted) and answers 429 with `Retry-After`. The code is a single-use 10 minute secret kept as a hash in the `pair-codes` file (made by `scherff-web pair-link` or `POST api/devices/pair`); a login link is not a pair code. `GET pair` is a public static page (`pair.html`, never cached) that reads the code from the `#c=` part of its address, so the server never sees it and opening the page does not use it up; it offers an `intent:` button for the app (the `appId` option decides the `package=` part) and a button that copies the whole link. Device tokens are stored as a sha256 only, under the adapter key-value store, and `scherff-web revoke` bumps a separate `device-generation` file next to `auth-generation`, while `scherff-web password` leaves devices alone.

HTTP, under `<base>api/`. Errors are `{ code, params? }` with a notice code from the sdk catalog.

| Route                                                             | Purpose                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET boot`                                                        | `apiVersion` (1), locale, conversations, read state, dashboard, prefs, folders, placements and `seq`, the event position it describes.                                                                                                                                                                                                                                       |
| `GET messages?conversation&before&limit`                          | One page of messages, oldest first, 50 by default.                                                                                                                                                                                                                                                                                                                           |
| `POST intent`                                                     | A core intent: `userMessage`, `userEdit`, `invokeAction`, `perform`, `sendFiles`, `readMark`, `readMarkMany`. The body is the intent; the answer is its result. A `userMessage` may carry `clientKey` (at most 64 characters): the same key from the same session within 10 minutes is sent to the core once and the first answer is returned (kept in memory, at most 500). |
| `POST files`, `GET files/<id>`                                    | Upload (up to the protocol limit) and download; only sniffed raster images are served inline.                                                                                                                                                                                                                                                                                |
| `POST files/stage`                                                | Store one file (up to the protocol limit) and answer `{ file }`. The `sendFiles` intent (at most 30 `fileIds`, optional `caption`) then sends the stored files as one message.                                                                                                                                                                                               |
| `GET devices`, `POST devices/pair`, `devices/revoke`              | The paired devices (the asking one marked `current`), a new pair link (panel only), and removal of one device.                                                                                                                                                                                                                                                               |
| `POST logout`, `POST logout-all`                                  | Sign out this session or this device only; sign out every panel session and every device.                                                                                                                                                                                                                                                                                    |
| `GET past-sessions?machine&cwd`                                   | Sessions that can be resumed in a folder.                                                                                                                                                                                                                                                                                                                                    |
| `POST term/open`, `term/input`, `term/ping`, `term/close`         | The live terminal; output arrives as `term.*` events on the owner's socket only.                                                                                                                                                                                                                                                                                             |
| `GET prefs`, `POST prefs`                                         | Global live-only switch, per-folder live-only settings, pinned conversations, language.                                                                                                                                                                                                                                                                                      |
| `GET folders`, `POST folders/create`, `update`, `remove`, `place` | Folders and the placement of conversations in them.                                                                                                                                                                                                                                                                                                                          |

Live only has three states per folder: live only, show all, inherit (stored as `true`, `false`, no entry). The effective filter of a folder is the nearest explicit setting on the folder or an ancestor, else the global switch; one pure function, `liveOnly(prefs, folderId, folders)`, is the only place that rule lives and both server and browser import it.

WebSocket at `<base>ws?since=<seq>`. Each text frame is JSON with a `kind`:

- `event`: a core event with its `seq`. A client that reconnects passes the last `seq` it saw and receives what it missed in order; a `since` older than the adapter keeps (it holds the last 2000 events) is answered with a `resync` event and the client reloads `boot`. Terminal events are not replayed. Of the missed `dashboard.updated` events only the newest is sent, and of the missed edits of one message only the newest.
- `events`: everything a reconnecting client missed, in one frame, so it is drawn once. Sent instead of single `event` frames to a client that asks with `?api=3`.
- `prefs` and `folders`: the new state after a change made by another client of the same owner.
- `devices`: the paired device list after a pairing or a removal (without `current`).
- `beat`: sent every 30 seconds to device sockets only, so a client can notice a dead connection.

A message the agent has started on carries `delivery: "read"`. A client that understands it sends the header `x-scherff-api: 2` on REST calls and `?api=2` on the socket address; `apiVersion` in `boot` stays 1. For any other client the hub sends `read` as `delivered`, in REST answers, live events and the catch-up after a reconnect.

The socket is closed with code 4401 when its session is revoked or expires (the adapter re-checks open sockets periodically, because a password change from the command line happens in another process). Reading a conversation in one client publishes `conversation.read`, which clears unread in the others. "Mark all as read" sends one `readMarkMany` intent (the client splits it into chunks of 2000 marks); the core moves each read position forward only, skips marks whose message is gone, and publishes the same `conversation.read` event once per conversation that actually moved, so older hubs and clients keep working. Titles, rollover chains and every other fact come from the core; the adapter keeps only its own data (prefs, folders, placements, sessions) in the adapter key-value store.

## 5. Identity and login

- One owner account. The model is not closed to multiple users later, but multi-user is not built.
- Web panel login: an owner password set with `scherff-web password` (argon2id, at least 12 characters), or a single-use link from `scherff-web login-link` for the first login and new devices. An adapter may offer its own entry point as well.
- Mobile pairing: a pair link (`<base>pair#c=<code>`, from the panel or `scherff-web pair-link`) yields a device token; devices are listed and revocable, and are not signed out by a password change.
- Machine tokens are stored hashed.

## 6. Plugins

A plugin is an npm package or a local directory listed in the configuration. A plugin can:

- add sections or buttons to the control conversation and open conversations of its own, for example a plugin that lets other agents ask the owner questions;
- define action types and their handlers;
- run background work of its own, for example a small server of its own that talks to the hub through the plugin handle;
- add commands or background work on the agent side; plugin messages travel in one envelope, `{ type: 'plugin', plugin, kind, payload }`, so the protocol never needs a type per plugin.

How to write one: `docs/plugins.md`; the configuration keys: `docs/configuration.md`. The core protocol never contains a plugin-specific message type. The design goal is that a plugin never needs a change to the core.

## 7. Providers

A machine can run sessions of more than one agent. `claude` is built in; any other agent that speaks the Agent Client Protocol (ACP) is one `providers` entry in the agent configuration. Gemini (Antigravity's `agy acp`) is built into the agent: it is active when the binary is found and offered for install otherwise (`hello.installable`, refreshed through the `accounts` message after an install; the hub action `provider.install` runs the `providerInstall` command, which only accepts ids of the agent's own catalog). [Codex](codex.md) is built in too; the agent installs it from npm with a fixed lock file into its own folder.

- **Declared by the agent.** `hello.providers` lists `{ id, label, capabilities }` per provider. Capabilities are flags: accounts, usage, context, handoff, rollover, compact, terminal, activity, resume, pastSessions, subagents, login. The core keeps Claude at full capability from its own table and clamps every other provider to what the ACP backend can honour: `handoff`, `compact`, `terminal` and `subagents` are always off, `activity` stays as the agent declares it (an ACP provider declares it; the field is optional, so an agent without it simply has no activity view), `rollover` is on only when the agent declares it (it has a `rollover` config), while `accounts` and `usage` stay as the agent declares them (an ACP provider declares `usage` when it has a `usage` block and `accounts` when it has an `accounts` block). Every Claude-only action and button is gated by these flags, and an old button answers `not_supported` with the provider label. A launch or resume for a provider the machine did not declare is refused with `provider_unknown`; it never falls back to Claude. `launch`, `resume`, `session.start`, `session.resumePast` and the past-session list carry the provider. The protocol version is 4 (it added the tag a launch answers with) so that an old agent is refused loudly. The alarm request and reply frames of the `alarm` tool are additive: an agent without them still connects, never sends an alarm request, and is never sent an alarm reply.
- **Process-owned sessions.** The agent owns the child process (no tmux pane, pid or account) and drives the hub with the same session events a Claude session produces: synthetic `SessionStart`, `UserPromptSubmit`, `Stop` and `SessionEnd` hooks with a session snapshot, `mirror` events and `permission` events. Busy and idle, the Done card, the held queue, recap and permission closing therefore keep one path in the core. Streamed reply chunks are aggregated by the agent into one text event, flushed before a tool call, on stop and every `acp.flushMs`. Replay after `session/load` is not mirrored.
- **Permissions with options.** A permission request carries the provider's options. The core stores all of them and shows only "allow once" and "reject once" as buttons, with the provider's own names; every tool call asks, and `yolo` is refused. A request without "allow once" never shows an Allow button. When "reject once" is missing a plain Deny button is shown; the agent maps it to "reject once", else "reject always", else `cancelled`. The chosen option id goes back in the verdict. One open (spawn, `initialize`, session setup, mode and model) shares `acp.openDeadlineMs`, which must stay below the hub's launch and resume command timeouts; a missed deadline kills the child and fails the launch. Closing the session, stopping it or the process ending answers an open request `cancelled`.
- **Always accept.** A card that carries options and an "allow once" option has a third button, "Always accept" (the provider's "allow always" stays hidden). It allows that request with the "allow once" option and switches auto-accept on for that conversation only. While on, every request of the conversation that offers "allow once" is answered by the hub at once with that option: no card, no notification. A request without it, or a verdict command that fails, shows the card as usual. The flag is stored in the hub settings under the conversation id (`autoAccept.<id>`), so it survives hub and agent restarts and resuming, and a rollover successor starts off. Turning it on also answers the other open permissions of the conversation, and a notice is posted on each change. The dashboard session entry carries `autoAccept` only for providers other than Claude, and the chat's more menu toggles it with the `session.autoAccept` action.
- **Thoughts.** A provider's thinking text is a `thought` mirror event, shown as a quote block only at mirror level full and never at summary or text. Claude's thinking path is unchanged.
- **Login stays the owner's.** Scherff stores no credentials. A not-logged-in provider fails the launch with one `provider_auth` line; with a `login` block the owner can log in from the control conversation: the agent runs the login command in a private pane of a dedicated tmux server (socket `<tmuxPrefix>login`, never the server that holds the sessions), the link goes to the control conversation, the owner's next text is the one-time code, the agent types it and reports the result. The code is not logged, stored or mirrored and its message is deleted.
- **Resume.** The agent keeps `tag -> { provider, session id, folder, title }` in its state, lists them as past sessions per folder and provider, and continues one with `session/load` (also for the sessions that were open when the agent restarted). If the load fails the conversation is closed with `resume_failed`.
- **Stop.** The stop button closes a provider session; there is no separate interrupt for a running turn.
- **Accounts and usage of ACP providers.** The agent reports the accounts of every provider in `hello.providerAccounts` (`{ provider, id, isDefault, email?, loggedIn? }`) and the limits in the `usage` message's `providerEntries` (one entry per provider and account, each with its `UsageLimit` list); the core uses them for the provider's accounts view and keeps `accounts`/`usage` for Claude. An account is addressed by `(provider, id)`; `default` stays the bare id of each provider's own default account, and an entry in `agent.json` without `provider` is a Claude account. Each added account runs with its own `HOME` (mirror of the real home, a scratch keychain, `envFrom` secrets); see `packages/agent/README.md`. Switching an account works inside one provider only. Model-specific limits (`scoped: true` on a limit, such as Claude's Fable limit) are display-only: they do not raise the hub's quota level or trigger rollover, and nothing switches accounts by itself.
- **Continue with another model.** A session whose provider declares `rollover` can be continued on another provider or account: the user picks the target and "replace" (the old session ends) or "beside" (it stays open). The agent asks the old session for a handoff note (a file for Claude, the `note` argument of a `handoff` MCP tool for an ACP provider), opens the target, waits for its hello and hands it the note. A second start while one is pending is refused (`rollover_in_progress`); a target that cannot be opened keeps the old session and the agent sends `rolloverFailed`, which the hub shows as a notice in the old conversation. The quota notice does not offer it, and the old switch of account by quota is gone.
- **Message time.** The agent stamps every user message it delivers into a session with the time it reached the session (a message the hub held while the session was busy or offline is stamped when finally delivered), in the machine's local time zone: Claude Code gets `delivered` (ISO 8601 with offset) and `tz` (IANA zone) as meta attributes of the channel tag, ACP providers get a leading `[message delivered at ... (zone); use as the current time when it arrived]` text block in the prompt (the activity view, hooks and session title keep the plain text). Handoff and rollover prompts are stamped too, since they travel the same way. The bridge instructions tell the model to use `delivered` as the current time when the message arrived; ACP providers get no separate instruction, the block explains itself. No protocol change: an older hub works with a newer agent and the other way round.
- **Capabilities that stay Claude only.** Hand-over between machines, compact, terminal and live terminal stream, the sub-agent list, `!` and `>`.
- **Activity view.** An ACP session has no terminal, so the agent renders its activity (prompt, thoughts, answer, tool calls with command, status, output and diffs, permission requests and their outcome, errors, turn end) as ANSI text into a bounded per-session buffer (the last 200,000 characters, cut at a line boundary). `termOpen` for such a tag answers `{ readOnly: true }` with that buffer as the snapshot and streams new text as `termData` with the same batching, size limit and stream limit as the tmux stream; `termEnd` follows when the session ends. The hub allows `term/open` for `terminal` or `activity`, refuses any non-empty `term/input` on a read-only stream with `not_supported` (pings still keep it alive), and the panel hides the key bar, shows a "view only" label and re-flows the text to its own width (the text is never hard-wrapped, so a phone and a desktop both wrap it correctly). Everything from the provider or from tool output is stripped of escape sequences and control characters before it is rendered; only the agent's own styling codes are sent. The buffer lives with the process, so a resumed session starts with an empty view. Idle reaping, the screen snapshot and compact keep using `terminal` only.

## 8. Features kept in the core

Hub and agents on several machines; opening, closing, resuming and handing over sessions (including context handover); relaying questions and permission requests; file transfer in both directions; accounts, login and quota; a queue for messages sent while a session is busy; screenshots and a live terminal; closing idle sessions; session history; sub-agent listing; repo sync across machines; scheduled alarms (`docs/alarms.md`); the web panel.
