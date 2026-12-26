[Türkçe](../tr/install/hub-bare.md)

# Hub without Docker

Use this on a Linux server (a small VPS is enough) or on a Mac that stays on. The hub is one Bun process. It stores data in SQLite by default (no database server needed) or in PostgreSQL.

You need [Bun](https://bun.sh) 1.4 or newer, Git, and a reverse proxy that terminates HTTPS, because the hub never does. For a quick trial on one machine you can skip the proxy: initialise with `--origin http://127.0.0.1:7788` (see step 1) and open that address.

## 1. Get the code and write the config

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
bun install --frozen-lockfile
bun packages/cli/bin/scherff.ts hub init --origin https://scherff.example.com
```

For the trial without a proxy use `--origin http://127.0.0.1:7788` instead; the login link and every request must use exactly that address, or the hub answers 403. When you add the proxy later, run `hub init --force --origin https://your.domain`.

`hub init` writes `~/.scherff-hub/hub.json` (mode 600) with the web panel enabled. `--origin` is the address people type in the browser: scheme and host, no path. Add `--database postgres://user:password@host/db` to use PostgreSQL, or `--force` to replace an existing file. The folder can be moved with `SCHERFF_HUB_DIR`. Every setting is described in [../configuration.md](../configuration.md).

## 2. Try it in the foreground

```sh
bun packages/core/bin/scherff-hub.ts serve
```

In a second terminal in the same folder:

```sh
bun packages/adapter-web/bin/scherff-web.ts login-link
bun packages/core/bin/scherff-hub.ts machine add laptop
```

The first prints a single-use login link (valid 10 minutes); open it and press Sign in, which signs that browser in for 30 days. The second prints one line, a machine id and then a token, for an agent. To sign in from other browsers, set a password (at least 12 characters) and type it at the prompt:

```sh
bun packages/adapter-web/bin/scherff-web.ts password
```

You can make a new login link whenever you need one. Stop the hub with Ctrl-C.

The hub listens on `127.0.0.1:7787` (agents, path `/agent`) and `127.0.0.1:7788` (web panel and phone API). A third port, 7789, bound to loopback, is the admin port for uploading app updates; it needs an admin token (see [../security.md](../security.md)).

## 3. Put HTTPS in front

Your proxy must send `/agent` to 7787 and everything else to 7788, with WebSocket upgrades. With Caddy (installed from your package manager) the whole file is:

```caddyfile
scherff.example.com {
	@agent path /agent /agent/*
	handle @agent {
		reverse_proxy 127.0.0.1:7787
	}
	handle {
		reverse_proxy 127.0.0.1:7788
	}
}
```

Put it in `/etc/caddy/Caddyfile` (replacing the example that came with the package) and apply it with `sudo systemctl reload caddy`. Caddy gets and renews the certificate itself; the domain must point at the server (check with `dig +short scherff.example.com`) and ports 80 and 443 must be open: `sudo ufw allow 80,443/tcp` if ufw is on, and open them in your cloud provider's firewall or security group too. For nginx, use the example in `packages/adapter-web/README.md` for `/`, and add a `location /agent` that proxies to `http://127.0.0.1:7787` with the same upgrade headers. `git` must be installed on the hub for "Keep it in Scherff" in Memory and handoff: the hub serves the memory repository through `/agent/`, so the Caddy rule `/agent /agent/*` above is what makes it work, and the nginx `location /agent` must also cover `/agent/`. Jobs started with `start_job` report to `/agent/job/` from the machine that runs them, so a proxy that forwards only listed agent paths must forward that one too, and that machine must be able to reach it.

Claude API keys entered in the Accounts screen stay on the hub, and the machines send their model requests through it (`/agent/model/`). Whatever proxy you use must treat that path like this, or long answers and large requests fail:

- no response buffering, so the answer streams back as it is written;
- a read timeout of at least 1 hour, because an answer can pause for a long time;
- a request body limit of at least 32 MB, which leaves room for large images.

Caddy's defaults already meet all three. For nginx, put this in the `location /agent` block (nginx buffers by default, stops reading after 60 seconds and accepts only 1 MB):

```nginx
proxy_buffering off;
proxy_read_timeout 3600s;
client_max_body_size 32m;
```

A service in front of the proxy (a CDN, for example) has limits of its own; the same three needs apply to it.

The hub's `hub.json` made by `hub init` already sets `trustProxy` for an `https://` origin, so the login rate limit sees the real client address. Only keep it on when a proxy you control sets `X-Forwarded-For`.

## 4. Run it as a service

```sh
bun packages/cli/bin/scherff.ts install hub
```

On Linux this creates `~/.config/systemd/user/scherff.hub.service`; on macOS `~/Library/LaunchAgents/scherff.hub.plist`. On a Linux server run `sudo loginctl enable-linger $USER` once, otherwise the service stops when you log out. `bun packages/cli/bin/scherff.ts install hub --dry-run` prints what it would do (on the hub machine the `scherff` command does not exist; it is installed only by the agent installer). The log is `~/.scherff-hub/service.log` and is not rotated.

```sh
bun packages/cli/bin/scherff.ts status
systemctl --user status scherff.hub      # Linux
```

The service remembers the `bun` found on your path when you installed it. After upgrading or moving Bun, run `bun packages/cli/bin/scherff.ts install hub` again.

Remove the service with `bun packages/cli/bin/scherff.ts uninstall hub`; your data in `~/.scherff-hub` stays.

## Upgrade

```sh
git pull
bun install --frozen-lockfile
systemctl --user restart scherff.hub                 # Linux
launchctl kickstart -k gui/$(id -u)/scherff.hub      # macOS
```

Keep the agents and the hub on the same version; an agent with a different protocol is refused (see [../troubleshooting.md](../troubleshooting.md)).

## Backup

Copy `~/.scherff-hub` (it holds `hub.json`, `hub.db` when you use SQLite, transcripts, files, the web adapter's data under `adapters/`, and `git/memory.git`, the shared memory kept in Scherff). With PostgreSQL also dump the database with `pg_dump`.

## Rolling back

Before an older hub version runs on a database that a hub with read ticks has used, turn the `read` delivery state back into `delivered`; an older hub cannot load a row or a stored event that holds `read`. Stop the hub first, and keep a backup.

SQLite (`~/.scherff-hub/hub.db`):

```sh
sqlite3 ~/.scherff-hub/hub.db "update messages set delivery = 'delivered' where delivery = 'read'; update events set data = replace(data, '\"delivery\":\"read\"', '\"delivery\":\"delivered\"') where type in ('message.created', 'message.updated') and data like '%\"delivery\":\"read\"%';"
```

PostgreSQL:

```sql
update messages set delivery = 'delivered' where delivery = 'read';
update events set data = replace(data, '"delivery":"read"', '"delivery":"delivered"') where type in ('message.created', 'message.updated') and data like '%"delivery":"read"%';
```

Panels and apps of the older version show those messages as delivered. The newer hub never sends `read` to a client that does not declare the newer API version, so older apps keep working while the hub is new.

## On a Mac

The same steps work on macOS. The Mac must not sleep for the hub to answer; check System Settings, Battery or Energy, or run the hub on a server instead.
