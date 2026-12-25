# Codex

OpenAI Codex is built into the agent next to Claude Code and Gemini. Scherff runs it through the official adapter `@agentclientprotocol/codex-acp`, which starts OpenAI's own `codex` program.

## Set it up

1. Open Control, then Accounts, then Add account, choose the machine and Codex. If it is not on that machine yet, Continue installs it first and then opens the login.
2. Press "Open login page", sign in to ChatGPT and enter the one-time code shown in the window. The window closes when the login is finished. The code is valid for 15 minutes.
3. Start a session and choose Codex.

If the login page does not accept codes, allow device code login first: in ChatGPT's security settings for a personal account, in the workspace permissions for a workspace.

If you already ran `codex login` on that machine as the user the agent runs as, step 2 is not needed: the default account uses the same `~/.codex` folder.

## What gets installed

The agent downloads the adapter and the Codex program from npm into `~/.scherff/providers/codex` (about 400 MB). Versions and checksums are fixed by the lock file in `packages/agent/vendor/codex`, and package scripts do not run. A Codex you installed yourself is neither used nor changed. When a Scherff update brings a newer lock file, the agent replaces its copy at the next start and keeps the older one if the download fails.

## Model

When you start a session, choose the model and how long it thinks. The list comes from your account. "Default" leaves the choice to Codex: the `model` in `~/.codex/config.toml`, or its own default. In an open session, change the model from the menu in the header while the session is idle; the conversation goes on. Your last choice is remembered for each account.

Gemini works the same way.

A Claude subscription also offers its models and five thinking levels. "Default" leaves the choice to Claude Code. In an open session Scherff works through Claude Code's own `/model` menu and applies the change to that session only, so the default on the computer stays as it is. After a change, Claude reads the conversation again once, which makes the next answer slower and uses more of your quota. If your plan does not include the model, the session stays on the one it has and you are told.

## Permissions

Sessions start in Codex's `read-only` mode. Codex may read files and run commands that change nothing. Codex's own sandbox blocks writing and network access, and Codex asks you before it runs anything outside that sandbox. The modes that skip your approval are not used.

Scherff's own tools (handoff, alarms, job cards, sending you a file) run without a question. Tools you add yourself still ask.

The Auto mode and Jev checks do not answer Codex's questions; they always come to you.

## Several accounts

Each added account has its own `.codex` folder with its own login. Conversations (`sessions`, `archived_sessions`), `config.toml`, `AGENTS.md` and `skills` are shared with the default account, so a session can continue on another account.

## Shared memory

When [shared memory](shared-memory.md) is on, `~/.codex/AGENTS.md` becomes a link to the instructions Gemini also uses, so Codex reads and writes the same memory. If you already have your own `AGENTS.md`, it is left alone and the Memory screen says so.

## Limits

The panel shows the limits Codex reports for the account, for example the five-hour and the weekly one, with their reset times.

## Not available

- Live terminal, compact, the sub-agent list and moving a session to another machine. These are Claude only; Codex sessions have the read-only activity view.
- Signing in with an API key from the panel.
