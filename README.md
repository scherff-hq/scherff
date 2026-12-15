[Türkçe](docs/tr/README.md)

# Scherff

Scherff lets you run and watch your Claude Code sessions (and other command line coding agents) on all of your own machines from one place: a web panel, a desktop app, a phone app or Telegram. You host the hub yourself, so your conversations, files and tokens stay on your own servers.

![Session list and a chat on the desktop](docs/images/desktop-chat.webp)

## What you get

- **One list for every machine.** A small agent on each Mac or Linux machine starts and watches the sessions (they run in `tmux`). The hub keeps every session as a conversation with its history.
- **Answer from anywhere.** Permission requests and questions from the agent arrive as cards with buttons in the web panel, the phone app and Telegram. Push notifications reach the Android app (an APK built with your own Firebase project).
- **A live terminal** for every Claude session, with a key bar for phones, and a read-only activity view for other agents.
- **Files in both directions**, a queue for messages you send while a session is busy, screenshots of the terminal, sub-agent listing and repository sync between machines.
- **Several accounts and providers.** Claude is built in. Any agent that speaks the Agent Client Protocol (ACP) is one entry in `agent.json`; Gemini through Antigravity is built in. Quota is tracked per account, and a session can continue on another account or provider with a handoff note.
- **Clients:** web panel (any modern browser), macOS desktop app, Android app (built from source), Telegram. There is no iPhone app.
- **Plugins** for the hub and the agent, with a small SDK.

|                                                              |                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![Phone: session list](docs/images/phone-list.webp)          | ![Phone: chat with markdown, code and a table](docs/images/phone-chat.webp) |
| ![Desktop: live terminal](docs/images/desktop-terminal.webp) | ![Desktop: control panel](docs/images/desktop-control.webp)                 |

The screenshots show made-up demo data.

## Why Scherff

- **Self-hosted and MIT licensed.** Nothing goes through a service of ours; there is none. The hub is a small Bun program with SQLite or PostgreSQL.
- **Your own subscriptions and keys.** Scherff does not talk to the model; it drives the CLI you already use, so API keys, gateways and cloud providers that work in your terminal keep working.
- **Many machines, many agents, many front ends**, in one list.
- **Built to be audited.** Strict TypeScript, no `any`, boundaries between packages enforced by lint, a hub that never renders human text itself, and a [security model](docs/security.md) that is written down.

## How it compares

Cells say only what the tools' own pages state at the time of writing (14 December 2026). "Not stated" means the page we read does not say. These tools change quickly; check their pages before you decide.

|                                    | Scherff                                             | Claude Code Remote Control                                | Happy                                              | CloudCLI                                     | VibeTunnel                                                     |
| ---------------------------------- | --------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------- |
| License                            | MIT                                                 | Proprietary (part of Claude Code)                         | MIT                                                | AGPL-3.0-or-later                            | MIT                                                            |
| Where your traffic goes            | Your own hub                                        | Anthropic API relay (Pro, Max, Team and Enterprise plans) | Their relay (`happy-server`), end-to-end encrypted | Your own server (npm), or their hosted cloud | Your own machine, reached through Tailscale, ngrok or a tunnel |
| Agents                             | Claude Code, plus ACP agents (Gemini built in)      | Claude Code                                               | Claude, Codex, Grok, Gemini, ACP agents            | Claude Code, Cursor CLI, Codex, OpenCode     | Any terminal program                                           |
| API keys and custom model gateways | Whatever your CLI accepts                           | Not supported                                             | Not stated                                         | Not stated                                   | Not applicable                                                 |
| Phone                              | Android app (built from source), web; no iPhone app | Claude app on iOS and Android                             | iOS and Android apps                               | Mobile browser; native app "in the works"    | Mobile browser; iOS app is work in progress                    |
| Push notifications                 | Android (needs your own Firebase project)           | Yes                                                       | Yes                                                | Not stated                                   | Web push (see its docs)                                        |
| Telegram                           | Yes                                                 | Separate feature (Channels)                               | Not stated                                         | Not stated                                   | Not stated                                                     |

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
| Shared memory across providers (optional practice) | [docs/shared-memory.md](docs/shared-memory.md)                                                                 |

The phone app has its own repository: [scherff-hq/scherff-mobile](https://github.com/scherff-hq/scherff-mobile).

## Platforms

| Platform | Hub           | Agent                                                                                | Desktop app                   | Phone app               |
| -------- | ------------- | ------------------------------------------------------------------------------------ | ----------------------------- | ----------------------- |
| Linux    | Yes           | Yes (systemd)                                                                        | Not built                     | n/a                     |
| macOS    | Yes           | Yes (launchd)                                                                        | Yes (unsigned, see the guide) | n/a                     |
| Windows  | Not supported | Not supported; WSL2 with systemd works, but [stops when idle](docs/install/agent.md) | Not built                     | n/a                     |
| Android  | n/a           | n/a                                                                                  | n/a                           | Yes (build from source) |
| iPhone   | n/a           | n/a                                                                                  | n/a                           | Not available           |

Native Windows support is open for contributors; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Scherff uses Bun only (1.4.0 or newer).

```sh
bun install
bun run check
```

The full test suite needs PostgreSQL; see [CONTRIBUTING.md](CONTRIBUTING.md). Package overview: `protocol` (message schemas), `agent`, `core` (the hub), `sdk`, `client`, `ui`, `adapter-web`, `adapter-telegram` and `cli`; see [docs/architecture.md](docs/architecture.md).

## License

MIT. See [LICENSE](LICENSE).
