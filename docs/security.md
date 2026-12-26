[Türkçe](tr/security.md)

# Security model

Scherff gives whoever signs in the ability to run coding agents, and through them commands, on your machines. Treat the hub like a server with shell access to every connected machine, and protect it accordingly. This page says what is protected how, what the hub can see and do, and what is not protected. To report a vulnerability see [../SECURITY.md](../SECURITY.md).

## Who is trusted

There is one owner. There are no other users, roles or sharing. Anyone who can sign in to the panel, or who holds a paired phone or desktop app, can do everything the owner can: read every conversation, send messages and keystrokes to sessions, start sessions in the folders the agent allows, and send and fetch files. The only thing a paired device cannot do is create new pair links.

## What the hub can see and do

- It stores every conversation: your messages, the agent's replies, tool output, files you send or the session produces, and terminal screenshots. Transcripts and files stay for the retention period (`retention`, 60 days by default; events 7). Data is not encrypted at rest; protect the disk and your backups.
- It sees the live terminal of Claude sessions and the activity view of other agents.
- It can send commands to each agent over the connection that agent opened: launch, resume and stop sessions, type into a terminal, answer permission requests, put files into the agent's inbox folder, receive files that a session offers, and clone repositories under `reposDir`. It cannot read arbitrary files by path, but a session it controls can. A compromised hub is therefore a compromise of every connected machine, with the rights of the user that runs the agent.
- It stores no provider logins; those stay on each machine. It does keep two kinds of secret so that machines do not hold them: the header and environment values you enter for third-party MCP servers, in `toolkit/secrets.json` ([toolkit.md](toolkit.md)), and the Claude API keys you add in the Accounts screen, in `connections/secrets.json`. Both files are mode 600; a value is never shown again and never logged. The other exception is the optional login from the Control screen for non-Claude providers: you paste the one-time code into the chat, the agent types it and the message is deleted; the code is not logged or stored.
- A Claude API key is entered once, in the Accounts screen, and stays on the hub. The hub checks it with the provider when you save it. A machine never receives the key: it gets the name of the connection, its model list and its own machine credential (the one used for the Toolkit), and sends its model requests to `/agent/model/<id>` on the hub. The hub recognises the machine, adds the real key and passes the request on, answers included (401, 429 and `retry-after` unchanged). Prompts and answers pass through the hub; the proxy does not store them and logs only the method, the connection, the path, the machine, the status and the time. It forwards only message, token count and model list requests. You can switch a connection off per machine, and new machines get every connection by default. Removing a connection deletes the key from the hub; revoke it at the provider as well if you no longer need it. If the hub is down, API sessions get no answers; subscription sessions are not affected.
- Each Gemini or OpenAI compatible connection has two permission checks in the Accounts screen, both off at first. With automatic mode, the hub asks the model of the session, over the same connection, about each terminal command that needs permission. With Jev, which needs a TypeSafe key, the text and the folder path of the command are sent to `api.typesafe.ai`. With both on, both must find the command safe. A command is allowed without asking you only when the whole command is known, it is not on the built-in list of commands that always ask (deleting, `git push`, `rsync` and similar) and every answer is on the safe side. Commands with `ssh`, `scp` or `sudo` can be allowed only when Jev is on; what they run is still checked against the list. In all other cases you are asked as before. If you switch off "Ask me about the rest", commands on that list or not found safe are blocked instead; when a check gives no answer you are still asked. Each command it allows or blocks is shown in the chat. The check can be wrong, so do not treat it as a sandbox. The TypeSafe key is kept in `connections/guard.json`, mode 600, and is never sent to a machine.
- Connections made before this version stay on their one machine as they were (the key in `~/.scherff/accounts/<id>/.claude.json`, mode 600): they are listed, usable and removable but not moved to the hub. To move one, add the key again in the Accounts screen and remove the old connection.
- There is no end-to-end encryption between your devices and the hub. Traffic is encrypted in transit with TLS, and the hub can read it.

## Connections and TLS

- The hub itself speaks plain HTTP and WebSocket and listens on `127.0.0.1` (in the Docker stack it binds inside the container network and is not published; only Caddy is exposed). HTTPS is the job of a reverse proxy in front (Caddy in the Docker stack). Do not publish ports 7787, 7788 or 7789 directly.
- The agent connects outward to the hub, so a machine needs no open port. It refuses a hub address that is not `wss://`, except for `localhost`, `127.x.x.x` and `[::1]`.
- The agent's own helpers (the Claude hook, the MCP bridge) talk to it over a local socket in its home folder. Hook posts must carry a secret kept in that folder, so other programs on the machine, or leftover hooks from other tools, are ignored.
- Config files that hold secrets (`hub.json`, `agent.json`) must be mode 600; the programs refuse to start otherwise. The home folders are created with mode 700.

## Machine tokens

`bun packages/core/bin/scherff-hub.ts machine add <name>` issues a random token, shows it once and stores only a hash. The agent presents it as a bearer token when it connects. Adding the same name again replaces the token, and `machine revoke <id>` (same script) cuts the machine off. A stolen token lets someone connect as that machine (announce fake sessions, receive the commands meant for it), not as the owner. Keep it out of shell history: paste it at the installer's prompt as in the guides, or use `read -rs SCHERFF_TOKEN` in scripts.

With the Toolkit each machine also holds a separate proxy token. It sits in the agent's `credential` file and in the provider config files that point to the hub's MCP proxy, at mode 600. The same credential opens `/agent/mcp/<id>` and `/agent/model/<id>` on the hub and nothing else. A stolen one lets someone use your listed remote MCP servers and send requests to your API connections, which the provider bills to your key, until it is rotated; it does not reveal any key. It is revocable: "Renew access key" in the Toolkit screen replaces it and revoking the machine removes it ([toolkit.md](toolkit.md)). After a rotation, API sessions that are already open must be reopened.

## Job keys

For each job started with `start_job` ([jobs.md](jobs.md)) the hub issues a random key that can only write the state of that one job, at `/agent/job/<id>`. It cannot read anything, touch another job or run a command, and the hub sends no command back to the reporting script. The hub stores only a hash. On the machine that runs the job the key is in a file only its user can read (mode 600, folder 700), is never part of a command line, and the file is removed when the job has ended and the script is done reporting. The key stops working when the job ends, when watching it is stopped, after `jobs.ticketDays` (7) without a report, or when the agent's machine is revoked. The command and the log of the job are never sent to the hub. `start_job` runs any shell command on the agent's machine or over ssh with your ssh keys: Codex asks before it runs, and in Claude Code your permission rules apply.

## Signing in to the panel

- The owner password has at least 12 characters and is stored as an argon2id hash. Changing it signs out every panel session.
- A login link is single-use, valid for 10 minutes and stored hashed. Create one with `bun packages/adapter-web/bin/scherff-web.ts login-link` on the hub machine (Docker: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link`), which is why shell access to the hub is the root of trust.
- Five failed logins from one address block that address for 15 minutes; 50 failures in an hour block all addresses until older failures age out.
- A session is a random id (stored hashed) in an `HttpOnly`, `SameSite=Strict` cookie, `Secure` over HTTPS, valid 30 days from last use. Every write and every WebSocket upgrade must carry the configured `publicOrigin` as `Origin`, which blocks cross-site requests.

## Pairing phones and the desktop app

A pair code comes from Control, Devices, Connect a device (or `bun packages/adapter-web/bin/scherff-web.ts pair-link`). It is a single-use 10-minute secret, kept as a hash, placed in the part of the link after `#` so the server never sees it when the page is opened. The app trades it for a device token (a bearer token; the hub keeps only its SHA-256). The pair endpoint has its own rate limit. Devices are listed under Devices and can be removed one by one; "sign out everywhere" (`bun packages/adapter-web/bin/scherff-web.ts revoke`) ends every panel session and every device; a device unused for `deviceIdleDays` (180) stops working. A password change does not sign out devices. Device requests never use cookies and never take the token from the address.

The Android pair page opens the app with the application id set in `appId`, so another app cannot claim the code.

## Updates for the apps

The hub can serve updates to the apps you built or installed. Uploading one needs the admin token (`adapters/web/ota/admin-token` in the hub home, mode 600) on the admin port, which listens on loopback only (7789; in the Docker stack it binds inside the container network and is not published). What the apps verify:

- Desktop: Tauri checks the update's minisign signature against the public key compiled into the app. Whoever holds the matching private key decides what the app installs; a hub alone cannot push an update. A build without `TAURI_UPDATER_PUBKEY` never updates itself.
- Android APK: Android only installs an update that is signed with the same key as the installed app. `latest.json` lists the file's SHA-256.
- App bundle (JavaScript) updates: signed with a key in the mobile repository's build, see that repository.

## Third parties

- **Telegram** (if you enable it): the bot sees what it sends, and messages sit on Telegram's servers unencrypted. Only the configured user and group are accepted. See [telegram.md](telegram.md).
- **Firebase push** (if you set it up): notification titles and previews go through Google's push service. Shorten them with `pushTitleMaxChars` and `pushPreviewMaxChars`. Without a service account file no push is sent.
- **AI providers:** the agents run the CLIs you installed; what they send to their providers is up to those tools.
- **Price list:** while a machine has an API connection, its agent downloads public model prices from `models.dev` once a day. Set `prices.url` to `null` in `agent.json` to turn it off.

## Permission requests

Scherff relays the agent's own permission questions to you; it does not weaken them. For other providers, approval mode `yolo` is refused, so every tool call asks. Choosing "Always accept" on a card turns auto-accept on for that one conversation only.

## Practical advice

- Use a long random password, and keep a second factor of safety at the proxy if you like (for example a VPN or an access proxy in front of the panel).
- Run the agent as a normal user, never as root (the installer refuses root).
- Revoke machine tokens and devices you no longer use.
- Keep the hub and agents updated together.
