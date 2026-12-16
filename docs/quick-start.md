[Türkçe](tr/quick-start.md)

# Quick start

This page takes you from nothing to a first session on your phone. It uses Docker for the hub, which is the shortest path. Each step links to the full guide.

You need:

- A server with a public address and Docker with the compose plugin. On Ubuntu follow [Docker's Ubuntu install steps](https://docs.docker.com/engine/install/ubuntu/) and install the `docker-compose-plugin` package listed on that page. A small VPS is enough. Docker commands need `sudo` unless your user is in the `docker` group.
- A domain name whose DNS record points to the server (check with `dig +short scherff.example.com`, or `getent hosts scherff.example.com` if `dig` is not installed: it must print the server's address before the first start, because Caddy backs off after a failed certificate request), and ports 80 and 443 open on the server and in your cloud provider's firewall or security group.
- A Mac or Linux machine that runs (or will run) Claude Code. It needs `git`, `tmux`, `unzip` and `curl` (Ubuntu or Debian: `sudo apt install -y git tmux unzip curl`), [Bun](https://bun.sh) 1.4 or newer (open a new terminal after installing it, so `bun` is on your path) and the `claude` command, logged in. Exact steps: [install/agent.md](install/agent.md#prerequisites).

To try everything on one machine first, without a domain, use the localhost variant described in step 1.

## 1. Start the hub

On the server:

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

Run every `docker compose` command below in this `scherff` folder.

Open `.env` in any editor (for example `nano .env`) and set:

- `SCHERFF_SITE`: your domain, for example `scherff.example.com`.
- `SCHERFF_PUBLIC_ORIGIN`: the same with `https://` in front.
- `POSTGRES_PASSWORD`: a long random value, for example the output of `openssl rand -hex 24`.
- `SCHERFF_LOCALE` (optional): `en` or `tr`, the default panel language.

Then:

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
```

Open the printed link in a browser and press Sign in. That signs this browser in for 30 days. Caddy fetches the HTTPS certificate on its own; on the first start it can take a few seconds (about 10), and a browser that opens the link sooner shows a certificate warning.

To sign in from other browsers, set a password (at least 12 characters). Run this and type the password at the prompt (nothing is shown):

```sh
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password
```

You can print a new login link at any time with the `login-link` command above.

For a trial on one machine, run `cp .env.localhost.example .env` instead of editing `.env`; it already contains a throwaway database password. The panel is then at `http://localhost`, and an agent on the same machine connects to `ws://localhost/agent` (plain `ws://` is accepted only for loopback addresses; use `localhost`, not `127.0.0.1`, because the proxy answers only to the name in `.env`). A phone cannot reach `http://localhost`, so pairing a phone needs the domain setup, or a LAN or Tailscale address.

Details: [install/hub-docker.md](install/hub-docker.md). Without Docker: [install/hub-bare.md](install/hub-bare.md).

## 2. Add your machine

On the server, in the `scherff` folder, create a token for the machine:

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

It prints one line, `<id> <token>`, separated by a space: the machine id (`laptop`, the name you gave in lower case) and the token. The token is shown once; running the command again with the same name issues a new one.

On a Linux server, run this once as root (or with `sudo`) so the agent keeps running after you log out, with your user name in place of `dev`, and then log in again by `ssh` (not `su`):

```sh
loginctl enable-linger dev
```

Then run this. The installer asks for the token: paste it and press Enter (nothing is shown while you paste). `SCHERFF_FOLDER` is the folder your projects live in (sessions may only use folders you list; use an absolute path or `$HOME/...`). `SCHERFF_REPOS` is optional: it is where Add repo clones new repositories, and without it Add repo is unavailable. The installer creates both folders if they are missing and tells you:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://scherff.example.com/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" SCHERFF_REPOS="$HOME/code" sh
```

The installer downloads the code from `https://github.com/scherff-hq/scherff.git` by default, so no key or account is needed. To install from a fork or a mirror, add `SCHERFF_REPO=<git url>` (and `SCHERFF_REF=<branch or tag>`) to the same command.

For the localhost trial use `SCHERFF_HUB_URL=ws://localhost/agent`. The script installs the agent as a background service (launchd on macOS, a systemd user service on Linux) and pairs it. Check:

```sh
~/.local/bin/scherff status
```

That checks the agent on this machine only. To confirm it reached the hub, look for the machine in the panel (Control, then the machine list), or on the server, in the `scherff` folder, run `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine list`.

Details, upgrades and removal: [install/agent.md](install/agent.md).

After the machine connects, open Control, then Memory and handoff. On a new hub the screen opens by itself after your first login. The defaults are handoff on (at 200000 and 300000 tokens, waiting 90000 ms for the new session) and the memory kept in Scherff, so you can press Save as it is. Every machine you add later follows the same settings. Details: [shared-memory.md](shared-memory.md).

## 3. Start a session

Open the panel and press the Control button (the squares icon next to the search field). Choose New session, pick the machine and a folder, and write your first message. The folder list comes from the `favorites` in the agent's `agent.json`; the `SCHERFF_FOLDER` you gave the installer is the first one. To add more, edit `~/.scherff/agent.json` (absolute paths), for example `"favorites": [{ "label": "my-app", "path": "/Users/me/code/my-app" }]`, then restart the agent: `systemctl --user restart scherff.agent` (Linux) or `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS). Add repo clones into `SCHERFF_REPOS` (`reposDir`, see [configuration.md](configuration.md#agent-agentjson)).

The conversation appears in the list. Questions and permission requests from the session arrive as cards with buttons; the terminal button in the chat header opens the live terminal.

## 4. Connect your phone

A phone needs the domain setup of step 1 (or a LAN or Tailscale address), not the localhost trial. Install the app as described in [install/phone.md](install/phone.md) (an Android APK that you build from source; an iPhone app is planned). In the panel open Control, then Devices, then Connect a device. Scan the QR code with the app, or open the link on the phone. The code is valid for 10 minutes and works once.

## 5. Optional

- Telegram: [telegram.md](telegram.md).
- Push notifications on Android: [install/hub-docker.md](install/hub-docker.md#push-notifications).
- macOS desktop app: [install/desktop.md](install/desktop.md).
- If something does not work: [troubleshooting.md](troubleshooting.md).
