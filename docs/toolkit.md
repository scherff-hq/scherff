[Türkçe](tr/toolkit.md)

# Toolkit: one list of MCP servers

Every AI provider on every machine has its own list of MCP servers, and each list holds its own keys. The Toolkit keeps one list on the hub and writes it into the settings of Claude, Codex, Gemini and Antigravity on each machine. Open Control, then Toolkit.

|                                                               |                                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------------------- |
| ![Phone: Toolkit MCP server cards](images/toolkit-phone.webp) | ![Desktop: Toolkit MCP server cards](images/toolkit-desktop.webp) |

The Toolkit on the phone (left) and the desktop (right): one card per MCP server, with its secrets and the machines it is written to. The screenshots show made-up demo data.

## The list

Each entry has a name and one of two kinds:

- Remote server: a URL on the internet (https only). Machines do not talk to it directly; they talk to the hub, and the hub talks to the server. You can add header names such as `Authorization`.
- Server that runs on the machine: a command with arguments and environment variable names. It is listed on the hub and started by the AI tool on the machine, as before.

Entry names use letters, digits, `_` and `-`, and start with a letter or digit. A name is the server's name inside the AI tool, so Scherff adds no prefix.

## Secrets stay on the hub

The values of headers and environment variables are stored only on the hub, in `toolkit/secrets.json` in the hub home (mode 600). The screen is write-only: it shows "set" or "not set" and never the value. Values are kept out of the settings, the dashboard, events, messages and logs, and a machine receives only the values of a stdio server that it runs itself.

## Does it work?

"set" only means that a value was entered. The line under each remote server shows whether it really works: the hub connects to the server itself and counts its tools. It does so when you save the server or a value, about a minute after the hub starts, and when you press "Test". The line shows one of these, with the time of the check:

- Works, with the number of tools.
- The key was not accepted. If the `Authorization` value holds only a key, the screen reminds you of the missing `Bearer`.
- No MCP server answers at this address.
- The server cannot be reached.

There is no line until every header has a value. Servers that run on the machine are not tested, because the hub does not start them.

## How a remote server is reached

Machines are given the address `<hub address>/agent/mcp/<id>` instead of the real URL. The hub checks the machine, adds the real headers and passes the request on, streaming the answer back without buffering. Nothing in the real server's login reaches the machine. If the server answers 401 or redirects, the machine sees a plain error, not a login page.

The proxy needs no change in Caddy: the Docker stack already sends `/agent*` to the hub, and Caddy passes `text/event-stream` answers through without holding them back. The model proxy under `/agent/model/` has stricter needs; see [install/hub-bare.md](install/hub-bare.md#3-put-https-in-front).

## Access key per machine

Each machine gets its own random access key. The hub keeps only its hash. The agent stores the key in `~/.scherff/toolkit/credential` (mode 600). Codex (`~/.codex/config.toml`), Gemini CLI (`~/.gemini/settings.json`) and Antigravity (`~/.gemini/config/mcp_config.json`) keep it in the `Authorization` header of the entry, so the agent sets those files to mode 600 when it writes the key into them. Claude does not hold the key at all: its entry runs a small helper that reads the credential file. It works only for the proxy, not for the panel or the machine connection. "Renew access key" issues a new one: the machine picks it up when it reconnects and the old key stops at once. Revoking the machine removes its key. The same key opens the model proxy for the API connections of the Accounts screen, so after a renewal API sessions that are already open must be reopened; MCP and subscription sessions are not affected.

## What Scherff writes on a machine

The agent writes the list into every provider it finds: Claude (`~/.claude.json` and each Claude account folder, through `claude mcp`, with a file edit as the fallback), Gemini CLI and Antigravity (each Gemini account has its own `.gemini`), and Codex (a block between `# scherff-toolkit begin` and `# scherff-toolkit end` in `config.toml`, only if `~/.codex` exists). Remote entries point at `<hub address>/agent/mcp/<id>`. A server that runs on the machine is started through `toolkit-exec.ts`, which reads its variables from `~/.scherff/toolkit/env/<name>` (mode 600).

The agent only touches entries it owns: it records what it wrote and a fingerprint of it in `~/.scherff/toolkit/manifest.json` (mode 600). Entries that are not on the list are removed again only if they are still unchanged. Per machine and entry the screen shows:

- Written: in place.
- Another server with this name is already there: yours is left alone and nothing is written.
- Changed on this machine, left alone: you edited it by hand, so Scherff no longer touches it.
- Missing, or could not be written, with a reason.

## Import, replace, let go

"Already on this machine" lists servers the machine already has, without their secret values.

- Add to list: you confirm, the agent sends the entry, including its header values, to the hub, and it joins the list.
- Use Scherff's copy: you confirm again, and the original on that machine is replaced with the Scherff entry. The original is saved first as `<file>-<time>.json` in `~/.scherff/toolkit/backup/` (mode 600), and the notice names the file.
- Let go: only for an entry you edited by hand on that machine. Scherff stops managing it and leaves it exactly as it is. An entry Scherff wrote and nobody edited cannot be let go while it is in the list, because the next sync would write it again; remove it from the list instead.

## Plugins

A Claude Code plugin is a folder with skills, commands, agents and MCP servers. "Add plugin" splits it into those parts and puts each where every machine and provider can use it. You give `owner/repo` or an https git address and choose the machine that reads it. A repository with a marketplace shows its plugins first; you search and open one.

| Part                 | Where it goes                                                       | Who sees it                           |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------- |
| Skill                | `~/.claude/skills/<name>` through [shared memory](shared-memory.md) | Claude, Codex, Gemini and Antigravity |
| Command, agent       | `~/.claude/commands`, `~/.claude/agents` through shared memory      | Claude                                |
| MCP server           | The list above                                                      | Every provider on every machine       |
| Hooks, LSP, settings | Not carried over; the screen names what is left out                 |                                       |

Before anything is written you see every part and untick what you do not want. A part that cannot be carried says why: it needs the plugin's own folder (`CLAUDE_PLUGIN_ROOT`), contains a link, is larger than 5 MB or 500 files, or its server needs a variable in its address or command. A header or variable whose value the plugin leaves open (`${TOKEN}`) joins the list as "not set"; enter its value on the server's card. A server that only offers a login in the browser cannot be used yet.

- The copies are made from the commit shown on the screen, not from whatever is newest at that moment.
- Something else with the same name is never overwritten. If the content is already identical, the plugin takes it over.
- Skills, commands and agents need shared memory that is in sync on that machine and a repository that shares those folders. MCP servers do not.
- "Look for an update" reads the same address again. Copies you leave unticked, and parts the plugin no longer has, are removed. Servers already in the list stay as they are.
- "Remove" deletes the copies from the shared memory, and so from every machine, and takes the plugin's servers off the list together with their values.
- A copy you edited by hand is neither updated nor deleted; a message in Control names it.

A plugin gives instructions and programs to the AI on all your machines. Scherff does not judge what it says, so add only plugins you trust.

## When the hub is down

Remote tools go through the hub, so while the hub is down they are not available on any machine. Servers that run on the machine are not affected.
