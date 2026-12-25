[Türkçe](tr/faq.md)

# FAQ

## What is Scherff, in one sentence?

A self-hosted, open source control center for AI coding agents: a hub you run yourself plus a small agent per machine, so you can run and answer your Claude Code, Codex and Gemini sessions on all your machines from a web panel, a desktop app, an Android phone app or Telegram.

## Does Scherff run the model?

No. The agent starts the CLI you already installed (`claude`, or another agent that speaks the Agent Client Protocol) inside `tmux`. Your subscription, API key and provider settings are used exactly as in your terminal.

## Is it free? Is there a hosted version?

It is MIT licensed and free. There is no hosted version: you run the hub yourself.

## Do I need a server with a public address?

The phone and Telegram need to reach the hub, and the agents connect out to it, so the hub needs an address both can reach. A small VPS with Docker is the easy way. A hub on your home network works while you are at home, and from outside through a VPN such as Tailscale or a tunnel such as Cloudflare Tunnel, as long as it gives the hub an `https://` address and the agents a `wss://` address. The hub itself never terminates TLS.

## Do the machines need open ports?

No. Each agent opens an outbound WebSocket to the hub.

## Can several people use one hub?

No. There is one owner. Anyone who signs in has full control; see [security.md](security.md).

## Which systems are supported?

Hub: Linux and macOS (Docker or Bun). Agent: Linux and macOS. Windows is not supported; the agent works inside WSL2 with systemd enabled. Desktop app: macOS. Phone: Android (built from source); an iPhone app is planned. Native Windows support is open for contributors.

## Is there an iPhone app?

Not yet; it is planned and open for contributors (see the [roadmap](../README.md#roadmap--contributions-welcome)). For now use the web panel in the phone's browser, or Telegram for alerts. See [install/phone.md](install/phone.md).

## Why does the Android app need my own Firebase project?

Push goes through Firebase, and each self-hoster needs their own Firebase project so nobody else sees their notification traffic. There is no prebuilt APK: you build your own with `google-services.json` and give the hub a service account key. See [install/phone.md](install/phone.md).

## Can it use other agents than Claude Code?

Yes. Claude Code is built in. Any agent that speaks the Agent Client Protocol is one `providers` entry in `agent.json`, and [Codex](codex.md) and Gemini through Antigravity (`agy acp`) are built in. Some features are Claude only: the live terminal, compact, sub-agent list, and handing a session over to another machine. Other providers get a read-only activity view. See [configuration.md](configuration.md#providers).

## Can I use more than one Claude account?

Yes. Add accounts from the Control screen; quota per account is tracked, and a session that runs out of room or quota can continue on another account or provider with a handoff note ("Continue with another model"). Check your provider's terms before relying on that.

## Will my running sessions survive an agent restart or upgrade?

Sessions live in `tmux`, so they keep running while the agent restarts or upgrades. The agent announces them to the hub again when it reconnects.

When the whole machine restarts, `tmux` stops too. After the machine is back and the agent is connected, the hub opens the Claude sessions that the restart cut off again, one by one, with their conversation. They wait for your next message: work that was in progress does not continue by itself. Sessions you had closed, and sessions that you continued on another machine in the meantime, stay as they are. On macOS the agent starts after you log in.

## Can I see several sessions at once?

Yes, in the web panel and the desktop app, up to four. Right-click a session in the list and pick **Open beside**, or click it with Cmd (Ctrl on Windows and Linux) held down. Drag a session from the list, or an open chat by its header, to the edge of another chat to choose where it goes; drop it on the middle to swap. Drag the line between two chats to resize them. The arrangement is kept in that browser. A narrow window shows one chat at a time.

## Where is my data?

On the hub: conversations in the database (SQLite file or PostgreSQL), transcripts and files in the hub home, kept for the retention period. On each machine: the agent's state and inbox in `~/.scherff`. Nothing is sent anywhere else unless you turn on Telegram or Firebase push.

## How do I back up?

See the backup notes in [install/hub-docker.md](install/hub-docker.md#data-and-upgrades) and [install/hub-bare.md](install/hub-bare.md#backup).

## How do I change the hub's domain?

Change `SCHERFF_SITE` and `SCHERFF_PUBLIC_ORIGIN` (or `publicOrigin` in `hub.json`), restart, point agents at the new `wss://` address (`scherff pair` again, then `scherff install agent` to restart) and pair phones again.

## Can I write my own integration?

Yes: adapters and plugins are plain TypeScript modules. See [plugins.md](plugins.md) and [architecture.md](architecture.md).

## What is the optional shared memory page?

[shared-memory.md](shared-memory.md) describes a practice for keeping one memory folder in a git repository that Claude and other providers all read. Scherff does not need it.

## Where do I report bugs or ask for features?

On the GitHub issue tracker; there are templates for both. Security problems go through private vulnerability reporting ([../SECURITY.md](../SECURITY.md)).
