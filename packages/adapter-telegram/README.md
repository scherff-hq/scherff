# @scherff/adapter-telegram

The Telegram adapter. It gives the owner one forum topic per session, a pinned control dashboard, cards and buttons for permissions and questions, files in both directions and the terminal shortcuts, on top of the core. It runs inside the hub process, talks to the core only through the adapter interface and to Telegram through a small `fetch` client (no Bot API library, no dependency beyond `zod`).

**The adapter is optional.** The hub, the web panel and every other adapter work without it. The panel stays fully usable without Telegram: sign in with the password or with `scherff-web login-link` on the hub machine. The two panel buttons below are only a shortcut to those commands, and nothing in the web adapter requires, mentions or depends on Telegram.

## Set it up

1. Talk to `@BotFather`, send `/newbot`, and keep the token it gives you.
2. Create a Telegram group, open its settings and turn on **Topics** (this makes it a forum supergroup).
3. Add the bot to the group and make it an administrator with these rights: **Manage topics**, **Delete messages**, **Pin messages**. Without them the adapter cannot create topics, clean up or pin the dashboard.
4. Find the numeric id of the group (it starts with `-100`) and your own numeric Telegram user id.
5. Add an entry to the `adapters` list in `hub.json` (the hub home is `~/.scherff-hub` unless `SCHERFF_HUB_DIR` is set) and restart the hub:

```json
{
  "adapters": [
    {
      "module": "@scherff/adapter-telegram",
      "options": {
        "token": "<bot token from BotFather>",
        "chatId": -1001234567890,
        "ownerId": 123456789,
        "webLogin": { "command": ["bun", "/path/to/scherff-web.ts"] }
      }
    }
  ]
}
```

`hub.json` must be mode 600 because it holds the token. The adapter never writes the token to a log; it is masked as `<token>` in every message.

## Options

Options are strict: an unknown key or a bad value stops the start with a message that names the field.

| Option       | Default                    | Meaning                                                                                                                                                                                                   |
| ------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`      | required                   | The bot token, `<digits>:<secret>`.                                                                                                                                                                       |
| `chatId`     | required                   | The forum supergroup. Updates from any other chat are ignored.                                                                                                                                            |
| `ownerId`    | required                   | The only Telegram user the bot listens to. Messages, edits and button taps from anyone else never reach the core (a tap is answered so the spinner stops, then dropped).                                  |
| `apiBase`    | `https://api.telegram.org` | Bot API address; set it to a local Bot API server or a test double.                                                                                                                                       |
| `tableWidth` | `36`                       | Widest table (in characters, 10 to 200) drawn as an aligned box; wider tables become cards.                                                                                                               |
| `locale`     | hub locale                 | `en` or `tr`, the language of this adapter's own texts (buttons, topic titles). Notices come from the sdk catalogs in the same language.                                                                  |
| `webLogin`   | off                        | `{ "command": [...] }`: the command that prints web panel links and revokes web sessions, run as `<command> login-link` and `<command> revoke`. Without it the two dashboard buttons below are not shown. |

## What you get

- **One topic per session**, created at its first message, titled `[💤 ]<title> · <folder>` (the machine name is added when there are several machines). `💤` marks a session that is not running. A rollover opens a topic for the successor (`base 2`) and closes the old topic, unless "Continue with another model" was answered with "Open beside this one", which keeps the old topic open. Delete a topic and a live session gets one new topic; an ended session never gets its topic back.
- **The `🎛` control topic** holds one pinned dashboard message that is edited in place: mode, mirror level, live sessions, machines, accounts and usage, with buttons to start, resume and add repositories, log accounts in and out, and to ping a session. Typing in that topic drives the same wizards.
- **Replies and cards**: assistant text arrives as silent chunks (4096 characters each, tables as boxes or cards), permission and question cards have buttons, the held-message card offers `📤` to send now, tool output longer than 3000 characters arrives as a `<Tool>-output.txt` document, and a `✅` message carries the desk/away switch.
- **Terminal shortcuts** in a session topic: `/kapat` or `/close`, `/ajanlar` or `/agents`, `/ekran` or `/screen` (each also with `@<bot>`), `! <line>` to run a line in the terminal and `> <text>` to type it, both after a confirmation tap. Replying to a screen message types the reply without Enter. Any other `/command` goes to the session as plain text.
- **Edits and deletes**: editing a message that is still queued edits the queue entry; deleting a message in the core deletes its Telegram copy.
- **Panel shortcuts** (only with `webLogin`): `🔑 Panel girişi` / `🔑 Panel login` runs `login-link`, posts the link without a preview and deletes it after five minutes (also after a restart); `🚪 Tüm panel girişlerini kapat` / `🚪 Sign out every panel login` runs `revoke`.

## What you can send

Everything you send to a session topic reaches the session; there is no "not supported" reply. Files are limited to 20 MB (`file_too_large` beyond that, checked before the download). The caption is kept.

| You send                 | The session receives                                         |
| ------------------------ | ------------------------------------------------------------ |
| text                     | the text                                                     |
| photo                    | the largest size, as an image file (`photo-<id>.jpg`)        |
| document                 | the file under its own name                                  |
| voice message            | a file, `voice-<id>.ogg`                                     |
| audio                    | a file, its own name or `audio-<id>.<ext>`                   |
| video                    | a file, its own name or `video-<id>.mp4`                     |
| video note (round video) | a file, `video_note-<id>.mp4`                                |
| animation (GIF)          | a file, its own name or `animation-<id>.mp4`                 |
| sticker                  | a file, `sticker-<id>.webp` (`.tgs` animated, `.webm` video) |
| location                 | a text line with the coordinates and a maps link             |
| venue                    | a text line with title, address, coordinates and a maps link |
| contact                  | a text line with name and phone number                       |

Files go through the core's file upload, so the session finds them in its inbox. A poll or any other update with nothing sendable is ignored without a reply.

## What is sent to you

Core messages are rendered as Telegram HTML. Files from the session are sent with their caption: images up to 10 MB as photos (a photo the Bot API rejects is sent again as a document), everything else as documents; a caption is clipped to 1024 characters after escaping.

## Running beside another bot

A bot token can be polled by one process only, so this adapter cannot share a bot with another running hub or bot. To try it next to an older Scherff, create a second bot with BotFather and a second forum group (with Topics on and the same admin rights), and give this adapter that bot's token and that group's `chatId`. The two setups then never see each other's messages.

## Behaviour worth knowing

- The adapter stores its Telegram message and topic ids in the hub (`refs`) and its progress in the adapter key-value store, so after a hub restart the dashboard, the question cards and the topics are edited in place and no update is handled twice (the update offset is stored too).
- Status cards are edited at most every 1.5 seconds and the dashboard every 2 seconds; an unchanged dashboard makes no call. A 429 waits `retry_after` and retries once.
- Polling errors back off from 5 seconds up to 300 seconds; one failing update or message never stops the event stream.
