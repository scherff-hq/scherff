[Türkçe](tr/troubleshooting.md)

# Troubleshooting

Start with the logs and `scherff status`.

| What                     | Where                                                                      |
| ------------------------ | -------------------------------------------------------------------------- |
| Agent service log        | `~/.scherff/service.log`                                                   |
| Agent log                | `~/.scherff/daemon.log`                                                    |
| Hub log (without Docker) | `~/.scherff-hub/hub.log`, and `~/.scherff-hub/service.log` for the service |
| Hub log (Docker)         | `docker compose exec hub tail -n 50 /data/hub.log`                         |
| Caddy log (Docker)       | `docker compose logs caddy`                                                |

In Docker, `docker compose logs hub` shows only the hub's console output; the connect and disconnect lines of machines go to `/data/hub.log` inside the container.

`scherff status` prints whether the agent config is valid, whether the agent process has its socket, whether the service is installed and running, and where `tmux` is. Its `hub connection:` line says `connected`, or `not connected` with the last error if there is one. Right after a restart it can say `not connected` for a few seconds; run it again before looking for a problem.

## The machine does not show up in the panel

1. `scherff status`: if the config says `missing`, run `scherff pair` again. If the service says `not installed` or `installed but not running`, run `scherff install agent` and read `~/.scherff/service.log`.
2. The log says `agent config ... is accessible by other users`: run `chmod 600 ~/.scherff/agent.json`.
3. The log says the hub URL must be `wss://`: use the `wss://your.domain/agent` address. Plain `ws://` is accepted only for localhost.
4. The connection is refused or closes at once: check that the machine id and token match what `bun packages/core/bin/scherff-hub.ts machine list` and `machine add` show (run them in the hub's folder; with Docker use `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine list`). A token issued again, or `machine revoke`, invalidates the old one.
5. Check the address from the machine: `curl -I https://your.domain/` should answer. If the panel loads but the agent cannot connect, the proxy is not sending `/agent` to port 7787 or not allowing WebSocket upgrades (see [install/hub-bare.md](install/hub-bare.md)).
6. The log says the agent is `older` or `newer` than the hub (connection code 4426): the protocol versions differ. Update the agent or the hub so both run the same version, then restart the agent.

## The installer stops

- `systemd is not running here`: on WSL2, enable systemd in `/etc/wsl.conf` (see [install/agent.md](install/agent.md)).
- `Bun ... is too old`: upgrade Bun to 1.4 or newer (`bun upgrade`).
- `bun is required but was not found` right after installing Bun, or when you run the installer through `ssh host '...'`: Bun's installer only edits `~/.bashrc`, which non-interactive shells do not read. Open a normal login shell, or add `export PATH="$HOME/.bun/bin:$PATH"` to `~/.profile`.
- `tmux is required but was not found` (or the same for `git`): install it with your package manager.
- `run this as your normal user, not as root`: log in as the user whose Claude Code sessions you want to control.
- `scherff: command not found`: add `~/.local/bin` to your `PATH`.
- Windows: not supported; use WSL2.

## Sessions

- A new session fails to start with a note that the provider is not logged in: log in to that CLI on the machine first (`claude` once in a terminal).
- Sessions cannot find `claude` or other tools: the service has a short `PATH`. Set `sessionPath` in `agent.json` to the `PATH` you use in your terminal.
- The Linux agent stops after you log out of an SSH session: run `sudo loginctl enable-linger $USER` once.
- On a Mac that sleeps, sessions stop receiving messages. Set `keepAwake` to `true` in `agent.json` or keep the Mac awake.
- A session sits at the folder trust prompt: add its folder to `trustedDirs`.
- Add repo is refused: set `reposDir` in `agent.json` to an absolute folder.

## API connections

- The hub refuses to save a key the provider rejects (mistyped, revoked, or from another provider): nothing is stored. Create a new key and add it again.
- The hub could not reach the provider within 15 seconds when saving: check the hub's internet access or proxy. The machines do not need to reach the provider; only the hub does.
- "This key works but the provider listed no models": the key's workspace has no model access; check its limits at the provider.
- A connection with this name already exists: names are unique across the hub, also against the account emails of every machine.
- A machine shows "update the agent" under an API key: its agent is older than this feature. Update it ([install/agent.md](install/agent.md)); connections made before on that machine keep working.
- Sessions on an API connection fail after "Renew access key", or answer 401: sessions that were open before the renewal still hold the old key. Reopen them.
- Long answers stop after a minute, or a large image is refused with a 413: the reverse proxy buffers, times out or limits the body on `/agent/model/`. See [install/hub-bare.md](install/hub-bare.md#3-put-https-in-front).
- A session is never started on an API connection unless you pick it; the next new session goes back to your subscription account.
- The dollar figure of a session is an estimate from its transcript and public prices. It covers the time since the session moved to that connection and leaves out requests Claude Code does not write to the transcript, so the provider's bill can be somewhat higher. Tokens without dollars mean the price list has no entry for that model or was not downloaded yet.

## The panel

- **Login says the link is invalid or expired:** login links work once and for 10 minutes. Create a new one with `bun packages/adapter-web/bin/scherff-web.ts login-link` in the hub's folder. In Docker: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link`.
- **Locked out for 15 minutes:** five wrong passwords from one address block it. Wait, or set a new password on the hub machine with `bun packages/adapter-web/bin/scherff-web.ts password` (Docker: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password`), which also signs out every panel session.
- **Actions fail with a 403 or the socket will not connect:** `publicOrigin` must equal the address in the browser's address bar exactly (scheme, host and port). Fix it in `hub.json` or in `.env` (`SCHERFF_PUBLIC_ORIGIN`) and restart.
- **Login or the live view breaks behind a path or proxy:** the proxy must forward WebSocket upgrades on `<base>ws` and keep the `Origin` header. See `packages/adapter-web/README.md`.
- **Wrong client address in rate limits:** set `trustProxy` only when a proxy you control sets `X-Forwarded-For`.
- **The hub refuses to start:** the error names the field. `hub.json is accessible by other users` means `chmod 600`. `cannot load adapter module ...` means the module is found neither in the hub home nor among the packages installed with the hub; use an absolute path, or a relative one that starts at the hub home.

## Docker

- `set POSTGRES_PASSWORD in .env` or `set SCHERFF_SITE in .env`: fill in the three required values in `.env`.
- No HTTPS certificate: the domain must point at the server and ports 80 and 443 must be reachable. Look at `docker compose logs caddy`.
- Changed the Postgres password after the first start: the database keeps the old one. Change it inside the database or delete the `postgres-data` volume (which deletes your conversations).
- The generated `hub.json` overwrote your edits: the container rewrites it on every start unless `SCHERFF_CUSTOM_CONFIG=1`.

## Phone

- **The QR code or link says invalid or expired:** codes work once and for 10 minutes; make a new code in Control, Devices.
- **The app cannot reach the hub:** open the hub address in the phone's browser first. A hub that is only reachable on your home network is not reachable on mobile data.
- **No notifications on Android:** the hub has no service account key for the Firebase project the APK was built with. See [install/phone.md](install/phone.md). Also check that the hub has `fcmServiceAccountFile` set and that notifications are on in Control.
- **A device is signed out after months:** it was not used for `deviceIdleDays` days. Pair it again.

## Still stuck

Open an issue with the output of `scherff status`, the relevant log lines (remove tokens, domains and anything private) and what you tried. For security problems see [../SECURITY.md](../SECURITY.md).
