[Türkçe](docs/tr/README.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/brand/logo-dark.svg">
    <img src="docs/images/brand/logo.svg" alt="Scherff" width="370">
  </picture>
</p>

# Scherff

**Scherff is a self-hosted, open source control center for AI coding agents across all your machines.** It runs Claude Code, OpenAI Codex and Gemini (through Google's Antigravity CLI) on your own computers and servers. You watch and answer them remotely from a web panel, a desktop app, an Android phone app (iPhone planned) or Telegram, and you get shared memory, session handoff between accounts, multi-account quota tracking and file transfer on top. You host the hub yourself, so your conversations, files and tokens stay on your own servers.

![Session list and a chat on the desktop](docs/images/desktop-chat.webp)

## Why it exists

I built Scherff for myself. I run coding agents on several machines at once, and I kept losing track of which session was waiting for an answer, which account was close to its limit and where a conversation had gone. I used it every day, on my own machines, for a long time before it was ready for anyone else. Then I cleaned it up, wrote the documentation and opened it, so that anyone who works the same way can run it on their own servers.

## What you get

- **One list for every machine.** A small agent on each Mac or Linux machine starts and watches the sessions. The hub keeps every session as a conversation with its history.
- **Answer from anywhere.** Permission requests and questions from the agent arrive as cards with buttons in the web panel, the phone app and Telegram. Push notifications reach the Android app (an APK built with your own Firebase project).
- **A live terminal** for every Claude session, with a key bar for phones, and a read-only activity view for other agents.
- **Files in both directions**, a queue for messages you send while a session is busy, screenshots of the terminal, sub-agent listing and repository sync between machines.
- **Several accounts and providers.** Claude is built in. Any agent that speaks the Agent Client Protocol (ACP) is one entry in `agent.json`; OpenAI Codex and Gemini through Antigravity are built in. Quota is tracked per account, and a session can continue on another account or provider with a handoff note.
- **Clients:** web panel (any modern browser), macOS desktop app, Android app (built from source), Telegram. An iPhone app is planned.
- **Plugins** for the hub and the agent, with a small SDK.

|                                                              |                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![Phone: session list](docs/images/phone-list.webp)          | ![Phone: chat with markdown, code and a table](docs/images/phone-chat.webp) |
| ![Desktop: live terminal](docs/images/desktop-terminal.webp) | ![Desktop: control panel](docs/images/desktop-control.webp)                 |

The screenshots show made-up demo data.

Job cards, alarms and the Toolkit, on the phone and on the desktop:

|                                                                                |                                                                                    |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| ![Phone: job cards, running, finished and failed](docs/images/jobs-phone.webp) | ![Desktop: job cards, running, finished and failed](docs/images/jobs-desktop.webp) |
| ![Phone: alarm list](docs/images/alarms-phone.webp)                            | ![Desktop: alarm list](docs/images/alarms-desktop.webp)                            |
| ![Phone: Toolkit MCP server cards](docs/images/toolkit-phone.webp)             | ![Desktop: Toolkit MCP server cards](docs/images/toolkit-desktop.webp)             |

## What makes it different

- **Shared memory across machines.** Scherff can turn `~/.claude` on every machine into one git repository (kept by the hub, or your own) so that `CLAUDE.md`, `GEMINI.md`, runbooks, skills and project memory follow you from machine to machine. Secrets and session transcripts are never shared. It is optional; see [docs/shared-memory.md](docs/shared-memory.md).
- **Sessions in `tmux`.** Every session runs inside `tmux` on its machine, so it keeps running when your phone disconnects or the agent restarts, and you can open a live terminal on it from the panel or the phone.
- **Take a session over at your keyboard.** `scherff-ls` lists the Scherff sessions on a machine from any terminal; pick one with the arrow keys and Enter and you are attached to it in your own terminal, so you can continue a session you started from the phone or the web right where it stands. `--list` prints a plain list instead. The installer puts it next to the `scherff` command in `~/.local/bin`, so you just run `scherff-ls`.
- **Session handoff.** A long session writes a handoff note and continues in a fresh one; you set the token threshold. You can also continue a session on another account or another provider (for example from Gemini to Claude) and choose whether the old session ends or stays open.
- **Quota across accounts.** Scherff shows the limits of each account you added. When one account is nearly used up, you can move the work to another account with a handoff note instead of waiting for the limit to reset. Switching is your decision; nothing switches by itself. Check your provider's terms before relying on it.
- **Files both ways.** Send a file to a session, and get the files a session produced.
- **Alarms and notifications.** A prompt delivered later or on a schedule, written into an existing session or into a new one ([docs/alarms.md](docs/alarms.md)), and push notifications on Android.
- **Job cards.** A session registers a long job once; the agent watches its log, and the Santral shows progress, failures, the current item and whether the job died or went silent, with a push notification for problems ([docs/jobs.md](docs/jobs.md)).
- **Your own hub.** There is no service of ours in the middle. The hub is a small Bun program with SQLite or PostgreSQL that you run on your own server.

## Why Scherff

- **Self-hosted and MIT licensed.** Nothing goes through a service of ours; there is none.
- **Your own subscriptions and keys.** Scherff drives the CLI you already use, so API keys, gateways and cloud providers that work in your terminal keep working. A Claude API key can also be entered once in the Accounts screen: it stays on the hub and your machines send their model requests through it.
- **Many machines, many agents, many front ends**, in one list.
- **Built to be audited.** Strict TypeScript, no `any`, boundaries between packages enforced by lint, a hub that never renders human text itself, and a [security model](docs/security.md) that is written down.

## How it compares

Cells say only what the tools' own pages state at the time of writing (14 December 2026). "Not stated" means the page we read does not say. These tools change quickly; check their pages before you decide.

|                                    | Scherff                                              | Claude Code Remote Control                                | Happy                                              | CloudCLI                                     | VibeTunnel                                                     |
| ---------------------------------- | ---------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| License                            | MIT                                                  | Proprietary (part of Claude Code)                         | MIT                                                | AGPL-3.0-or-later                            | MIT                                                            |
| Where your traffic goes            | Your own hub                                         | Anthropic API relay (Pro, Max, Team and Enterprise plans) | Their relay (`happy-server`), end-to-end encrypted | Your own server (npm), or their hosted cloud | Your own machine, reached through Tailscale, ngrok or a tunnel |
| Agents                             | Claude Code, Codex, Gemini, other ACP agents         | Claude Code                                               | Claude, Codex, Grok, Gemini, ACP agents            | Claude Code, Cursor CLI, Codex, OpenCode     | Any terminal program                                           |
| API keys and custom model gateways | Whatever your CLI accepts                            | Not supported                                             | Not stated                                         | Not stated                                   | Not applicable                                                 |
| Phone                              | Android app (built from source), web; iPhone planned | Claude app on iOS and Android                             | iOS and Android apps                               | Mobile browser; native app "in the works"    | Mobile browser; iOS app is work in progress                    |
| Push notifications                 | Android (needs your own Firebase project)            | Yes                                                       | Yes                                                | Not stated                                   | Web push (see its docs)                                        |
| Telegram                           | Yes                                                  | Separate feature (Channels)                               | Not stated                                         | Not stated                                   | Not stated                                                     |

Sources: [Remote Control docs](https://code.claude.com/docs/en/remote-control), [Happy](https://github.com/slopus/happy), [CloudCLI](https://github.com/siteboon/claudecodeui), [VibeTunnel](https://github.com/amantus-ai/vibetunnel). Plain `ssh` into `tmux` from a phone terminal also works and needs no server; it gives you no question cards, notifications or file transfer.

Scherff is for one person. There are no user accounts or sharing: one owner signs in.

## Quick start

You need a machine with a public address for the hub (a small VPS is enough) and Docker, plus any Mac or Linux machine for the agent. The long version is [docs/quick-start.md](docs/quick-start.md).

On the server (replace the domain; its DNS record must already point there; on Ubuntu install Docker with the compose plugin from [Docker's Ubuntu steps](https://docs.docker.com/engine/install/ubuntu/)):

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

Edit `.env` (for example `nano .env`): set `SCHERFF_SITE`, `SCHERFF_PUBLIC_ORIGIN` and a long random `POSTGRES_PASSWORD`. Run the `docker compose` commands in the `scherff` folder. Then:

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Open the login link and press Sign in; that signs this browser in for 30 days. To sign in from other browsers later, set a password: run `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password` and type it at the prompt (at least 12 characters). The last command above prints a machine id and a token.

On the machine that runs Claude Code (needs [Bun](https://bun.sh) 1.4+, `tmux`, `git`, `unzip`, `curl` and a logged-in `claude`; exact steps, including `claude auth login` and `loginctl enable-linger` on a Linux server, are in [docs/install/agent.md](docs/install/agent.md#prerequisites)):

Run this (set `SCHERFF_FOLDER` to the folder your projects live in; sessions may only use folders you list). The installer asks for the token: paste it and press Enter. Nothing is shown while you paste:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://your.domain/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" sh
```

The machine appears in the panel under Control. Then install the phone app and pair it: [docs/install/phone.md](docs/install/phone.md).

## Documentation

| Topic                                              | Page                                                                                                           |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Step by step first setup                           | [docs/quick-start.md](docs/quick-start.md)                                                                     |
| Hub with Docker, or without                        | [docs/install/hub-docker.md](docs/install/hub-docker.md), [docs/install/hub-bare.md](docs/install/hub-bare.md) |
| Agent on macOS, Linux, WSL2                        | [docs/install/agent.md](docs/install/agent.md)                                                                 |
| Desktop app and phone app                          | [docs/install/desktop.md](docs/install/desktop.md), [docs/install/phone.md](docs/install/phone.md)             |
| Telegram                                           | [docs/telegram.md](docs/telegram.md)                                                                           |
| Every setting                                      | [docs/configuration.md](docs/configuration.md)                                                                 |
| Plugins                                            | [docs/plugins.md](docs/plugins.md)                                                                             |
| Security model                                     | [docs/security.md](docs/security.md)                                                                           |
| Problems and questions                             | [docs/troubleshooting.md](docs/troubleshooting.md), [docs/faq.md](docs/faq.md)                                 |
| Design                                             | [docs/architecture.md](docs/architecture.md)                                                                   |
| Alarms: prompts delivered later or on a schedule   | [docs/alarms.md](docs/alarms.md)                                                                               |
| Job cards: progress and health of long jobs        | [docs/jobs.md](docs/jobs.md)                                                                                   |
| Shared memory across providers (optional practice) | [docs/shared-memory.md](docs/shared-memory.md)                                                                 |
| Toolkit: one MCP server list for every machine     | [docs/toolkit.md](docs/toolkit.md)                                                                             |
| Codex: install, sign in, permissions               | [docs/codex.md](docs/codex.md)                                                                                 |
| Chat on the hub, without a computer                | [docs/chat.md](docs/chat.md)                                                                                   |

The phone app has its own repository: [scherff-hq/scherff-mobile](https://github.com/scherff-hq/scherff-mobile).

## Platforms

| Platform | Hub           | Agent                                                                                | Desktop app                   | Phone app               |
| -------- | ------------- | ------------------------------------------------------------------------------------ | ----------------------------- | ----------------------- |
| Linux    | Yes           | Yes (systemd)                                                                        | Not built                     | n/a                     |
| macOS    | Yes           | Yes (launchd)                                                                        | Yes (unsigned, see the guide) | n/a                     |
| Windows  | Not supported | Not supported; WSL2 with systemd works, but [stops when idle](docs/install/agent.md) | Not built                     | n/a                     |
| Android  | n/a           | n/a                                                                                  | n/a                           | Yes (build from source) |
| iPhone   | n/a           | n/a                                                                                  | n/a                           | Planned                 |

Native Windows support and an iPhone app are open for contributors; see the roadmap below.

## Roadmap — contributions welcome

Every item below is open for contribution. Open an issue to agree on the approach, then see [CONTRIBUTING.md](CONTRIBUTING.md). Planned means planned: none of these exist yet.

- **iPhone app.** The Android app is React Native; an iOS build and release path is missing.
- **Direct Claude API and Gemini API agents**, not only command line tools, so a session does not need a CLI installed.
- **Native Windows support** for the agent and the hub (service installation, a tmux alternative, paths).
- **More plugins and modules** for the hub and the agent, and a place to list them.
- **A desktop app for Linux and Windows.** It is built for macOS only today.

## Development

Scherff uses Bun only (1.4.0 or newer).

```sh
bun install
bun run check
```

The full test suite needs PostgreSQL; see [CONTRIBUTING.md](CONTRIBUTING.md). Package overview: `protocol` (message schemas), `agent`, `core` (the hub), `sdk`, `client`, `ui`, `adapter-web`, `adapter-telegram` and `cli`; see [docs/architecture.md](docs/architecture.md).

## License

MIT. See [LICENSE](LICENSE).
