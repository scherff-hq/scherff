[Türkçe](tr/telegram.md)

# Telegram

The Telegram adapter is optional. It gives you one forum topic per session in a private Telegram group, cards with buttons for permission requests and questions, files in both directions and a control topic. It runs inside the hub and talks to Telegram with your own bot. Only you can use it: the adapter listens to one Telegram user and one group.

Everything in this guide is also in the reference `packages/adapter-telegram/README.md`.

## 1. Create the bot and the group

1. In Telegram, talk to `@BotFather`, send `/newbot` and keep the token it gives you. Treat the token like a password.
2. Create a Telegram group and open its settings. Turn on Topics (this makes it a forum group).
3. Add the bot to the group and make it an administrator with these rights: Manage topics, Delete messages, Pin messages. Without them the adapter cannot create topics, clean up or pin the dashboard.
4. Find two numbers: the id of the group (it starts with `-100`) and your own Telegram user id. To read them yourself, send a message in the group, then open `https://api.telegram.org/bot<token>/getUpdates` in a browser with your bot token in place of `<token>`: `chat.id` is the group and `from.id` is you.

A bot token can be polled by one process only, so use a bot that no other program uses.

## 2. Add it to the hub

Add an entry to `adapters` in `hub.json` (next to the web adapter entry) and restart the hub (`systemctl --user restart scherff.hub` on Linux, `launchctl kickstart -k gui/$(id -u)/scherff.hub` on macOS, `docker compose up -d` with Docker):

```json
{
  "module": "@scherff/adapter-telegram",
  "options": {
    "token": "<bot token from BotFather>",
    "chatId": -1001234567890,
    "ownerId": 123456789
  }
}
```

`hub.json` must stay mode 600 because it now holds the token. The adapter never writes the token to a log.

- Without Docker: the file is `~/.scherff-hub/hub.json` (see [install/hub-bare.md](install/hub-bare.md)). A bare module name such as `@scherff/adapter-telegram` is found among the packages installed with the hub, wherever you start it.
- With Docker: the generated `hub.json` has no Telegram entry. Use your own file as described in [install/hub-docker.md](install/hub-docker.md#telegram).

The options are `token`, `chatId` and `ownerId` (required), `apiBase`, `tableWidth`, `locale` and `webLogin`; see [configuration.md](configuration.md#telegram-adapter-options). `webLogin` is `{ "command": ["bun", "/path/to/packages/adapter-web/bin/scherff-web.ts"] }` and adds two buttons to the control topic that print a panel login link and sign every panel session out. It only works when the hub runs without Docker.

## What you get

- One topic per session, created at its first message. A sleeping icon in the title marks a session that is not running.
- A control topic with one pinned dashboard message: live sessions, machines, accounts and usage, with buttons to start and resume sessions.
- Permission and question cards with buttons. Long tool output arrives as a text file.
- Terminal shortcuts in a session topic: `/close`, `/agents`, `/screen`, `! <line>` to run a line in the terminal and `> <text>` to type it (both ask for a tap to confirm). Any other `/command` goes to the session as plain text.
- Everything you send (text, photos, documents, voice notes, locations and so on, files up to 20 MB) reaches the session; files land in the session's inbox.

## Security notes

- Messages, edits and button taps from anyone other than `ownerId`, and updates from any chat other than `chatId`, are ignored.
- Telegram is a third party that sees what the bot sends. Messages in the group are stored on Telegram's servers, not end-to-end encrypted. Do not use Telegram if your sessions handle material that must not leave your machines. The web panel and the phone app go only to your hub.
- Anyone who gets the bot token can read and send as the bot. If it leaks, revoke it with `@BotFather` and put the new one in `hub.json`.
