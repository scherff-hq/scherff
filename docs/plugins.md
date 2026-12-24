[Türkçe](tr/plugins.md)

# Writing plugins

A plugin is a separate package. The core never imports one, never names one, and has no plugin-specific message type. The core only loads the modules listed in the configuration and hands each one a handle.

A plugin has a hub half, an agent half, or both. Both are plain factories exported from the package entry file.

## Configuration

Hub (`hub.json`):

```json
{ "plugins": [{ "module": "@example/greeter", "options": { "title": "Greeter" } }] }
```

Agent (`agent.json`):

```json
{ "plugins": [{ "module": "@example/greeter", "options": { "port": 4100 } }] }
```

- `module` is a bare package name (resolved from the hub or agent home first), an absolute path, or a path starting with `.` (relative to the home).
- `options` is passed unchanged to the factory. The plugin validates it itself and throws on bad options, so the hub or agent refuses to start with a clear message.
- The hub half is the named export `createPlugin(options)` returning a `HubPlugin`. The agent half is the named export `createAgentPlugin(options)` returning an `AgentPlugin`.
- `pluginSessionStartTimeoutSeconds` (top-level hub key, default 300) bounds how long `startSession` waits for a launched session to connect.

## Hub half

```ts
import type { HubPlugin, HubPluginContext } from '@scherff/sdk'

export function createPlugin(options: { title: string }): HubPlugin {
  return {
    id: 'greeter',
    async start(ctx: HubPluginContext) {
      const conversation = await ctx.plugin.conversations.open({ title: options.title })
      ctx.plugin.actions({
        close: async () => {
          const done = await ctx.plugin.conversations.close(conversation.id)
          return done.ok ? { ok: true } : done
        },
      })
      ctx.plugin.hooks({
        onUserMessage: async (target, text) => {
          await ctx.plugin.post(target.id, { blocks: [{ type: 'markdown', text }], notify: false })
        },
      })
    },
    stop() {
      return Promise.resolve()
    },
  }
}
```

`id` must match `^[a-z][a-z0-9-]{0,39}$`. `ctx` is the adapter context (send intents as the owner, read state) plus `ctx.plugin`, the handle:

- `conversations.open / close / reopen`: conversations owned by the plugin. A plugin conversation appears in every adapter under the plugin's group.
- `post(conversationId, { blocks, buttons?, notify, replyTo? })`, `edit(messageId, { blocks, buttons? })`, `delete(messageId)`. A plugin may only touch its own conversations and the control conversation. Buttons may only carry the plugin's own `plugin.action`.
- `files.put(bytes, name, mime)` stores a file and returns a `FileRef` to put in a block.
- `actions({ kind: handler })` registers handlers for `plugin.action` buttons. Payloads are capped at 4096 bytes after JSON encoding. A handler returns `{ ok: true }` or a refusal.
- `hooks({ onUserMessage, onUserFile, claimControlText })`: called when the owner writes in a plugin conversation, sends a file there, or writes in the control conversation (return `true` to consume the text). A hook that throws is logged under `plugin:<id>` and the owner sees an internal refusal.
- `onAgent(kind, handler)` and `sendAgent(machineId, kind, payload)`: the wire to the agent half. The envelope is `{ type: 'plugin', plugin, kind, payload }`, payload at most 64 KiB.
- `dashboardButtons([...])`: buttons on the dashboard, one row per plugin.
- `startSession({ machineId, cwd, name, prompt, files, provider?, accountId?, model?, conversationId? })`: launches a session on a machine and delivers the first prompt. Refusals: `offline`, `no_machine`, `invalid_command` (with the offending field), `not_ready` (timeout), plus any launch refusal.
  - `provider` defaults to `claude`. `accountId` defaults to the account the owner would get; choosing another one does not change what the owner's next session uses. An account that is not on the machine is refused with `action_stale`.
  - `model` works with Claude accounts and API connections. A connection only takes a model it lists (`action_stale`). A Claude account takes any id or alias Claude Code knows, such as `opus`; the hub does not check it. Other providers and older agents refuse it with `not_supported`.
  - `conversationId` turns one of the plugin's own open conversations into the session instead of opening a new one. It keeps its title and messages. From the moment the session connects, what the owner writes there goes to the session and `onUserMessage` is no longer called; the plugin can still edit and delete the messages it wrote but cannot post new ones. If the session does not start, the conversation stays with the plugin.
- `clock`: use it for every timer so tests can drive time.

All user-visible text comes from the plugin's own `en` and `tr` catalogs. The core and the agent never build human text for a plugin. Dashboard and message labels are sent as `{ code, params }` or `{ text }`.

## Agent half

```ts
import type { AgentPlugin, AgentPluginContext } from '@scherff/sdk'

export function createAgentPlugin(options: { port: number }): AgentPlugin {
  return {
    name: 'greeter',
    start(ctx: AgentPluginContext) {
      ctx.send('hello', { port: options.port })
    },
    receive(kind, payload) {
      void kind
      void payload
    },
    stop() {},
  }
}
```

`name` is the same identifier as the hub half. The context offers `send(kind, payload)`, `accounts()`, `home`, `clock`, `onError(e)` and `providerCommand(provider, accountId?)` (the command line and environment of a built-in provider, so a plugin can run it itself). A plugin that listens on a port binds `127.0.0.1` and takes the port from its options.

## Testing

`@scherff/sdk/testing` exports `pluginRig()`: a fake hub context with a recording handle (posts, edits, actions, hooks, agent traffic, buttons, sessions) and `invoke(kind, payload)` to press a button. `pluginContractCases` is the shared suite the core runs against its real handle and the rig, so the two cannot drift; a plugin should only rely on behaviour both pass.

Rules for plugin tests: temp directories, port 0, fake child processes, never a real network or a real provider. A plugin repository adds an end-to-end suite that starts the core with the web adapter on port 0 and loads the plugin through the same `plugins` entries as production.
