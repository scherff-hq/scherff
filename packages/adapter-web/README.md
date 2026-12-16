# @scherff/adapter-web

The Scherff web panel. It runs inside the hub process, talks to the core only through the adapter interface, and serves a single page application plus the client API (HTTP and a WebSocket event stream) on its own port. The browser code is the shared React Native Web UI from `@scherff/ui` (the same screens the phone app uses), bundled in memory from `packages/ui/web` when the adapter starts.

## Enable it

Add an entry to the `adapters` list in the hub's `hub.json` (the hub home is `~/.scherff-hub` unless `SCHERFF_HUB_DIR` is set):

```json
{
  "adapters": [
    {
      "module": "@scherff/adapter-web",
      "options": {
        "port": 7788,
        "publicOrigin": "https://panel.example.com"
      }
    }
  ]
}
```

The hub logs `web adapter listening` with the host, port and base path when it is up. Options are strict: an unknown key stops the start with a message that names it.

| Option         | Default     | Meaning                                                                                                                                                                        |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `port`         | `7788`      | TCP port. `0` picks a free one (tests).                                                                                                                                        |
| `hostname`     | `127.0.0.1` | Interface to bind. Keep the loopback address and put a reverse proxy in front; the adapter never terminates TLS.                                                               |
| `basePath`     | `/`         | URL prefix the panel is served under. Must start and end with a slash, for example `/scherff/`. Requests outside it get 404.                                                   |
| `publicOrigin` | required    | The origin people type in the browser (scheme, host, port; no path). Every write and every socket upgrade must carry exactly this `Origin`, and login links are built from it. |
| `trustProxy`   | `false`     | Read the client address from the last `X-Forwarded-For` hop (for the login rate limit). Turn it on only behind a proxy that sets the header.                                   |
| `locale`       | hub locale  | `en` or `tr`; the default language of the panel. Each user can override it in the panel.                                                                                       |

The adapter keeps its data in the hub's store (folders, placements, preferences, web sessions, login link redemptions) and in `<hub home>/adapters/web/` (the password hash, the pending login links, a generation counter). That directory is created with mode 0700.

## Sign in

There is one owner. Set a password on the hub machine, or print a single-use link:

```sh
bun packages/adapter-web/bin/scherff-web.ts password     # reads the new password from stdin
bun packages/adapter-web/bin/scherff-web.ts login-link   # prints a link that works once, for 10 minutes
```

- The password has at least 12 characters, no other rules, and never expires. It is stored as an argon2id hash. Setting a new one signs out every web session, including in a running hub.
- A login link is meant for the first login and for new devices. It is stored hashed and is redeemed once.
- After five failed logins from one client address that address is refused for 15 minutes; 50 failures in an hour refuse every address until the older failures age out.
- A session is an opaque random id (stored hashed) in an `HttpOnly`, `SameSite=Strict` cookie scoped to the base path, valid for 30 days since the last use. The cookie is `Secure` unless `publicOrigin` is `http://127.0.0.1` or `http://localhost`. The panel has a "sign out everywhere" action; it ends every panel session and every paired phone.

Both commands read `adapters` from `hub.json` in the hub home, so run them as the user who runs the hub, with the same `SCHERFF_HUB_DIR` if you set one.

## Behind a reverse proxy

TLS belongs to the proxy. Forward the whole base path, including WebSocket upgrades on `<base>ws`, and keep the `Origin` header.

Caddy:

```caddyfile
panel.example.com {
  reverse_proxy 127.0.0.1:7788
}
```

nginx:

```nginx
server {
  listen 443 ssl;
  server_name panel.example.com;

  location / {
    proxy_pass http://127.0.0.1:7788;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_read_timeout 3600s;
    client_max_body_size 25m;
  }
}
```

`$connection_upgrade` comes from `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block. Set `"trustProxy": true` in the options when the proxy sets `X-Forwarded-For`.

To serve the panel under a path, set `basePath` (for example `/scherff/`) and `publicOrigin` to the origin only, then proxy that prefix without rewriting it:

```nginx
location /scherff/ {
  proxy_pass http://127.0.0.1:7788;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $connection_upgrade;
}
```

```caddyfile
panel.example.com {
  handle /scherff/* {
    reverse_proxy 127.0.0.1:7788
  }
}
```

## What the panel does

- **Conversation titles** show the lead only: the name, else the title from the transcript, else the first prompt. A conversation keeps that title. A rollover to a fresh session continues the title as `base`, `base 2`, `base 3` and files the whole chain in one folder named after the first title. "Continue with another model" does the same on another provider or account; "Open beside this one" keeps the old conversation open next to the new one.
- **Live only.** A global switch above the list hides ended conversations. A folder can override it: its own setting is live only, show all, or inherit. The setting of a folder applies to it and to everything inside it, the nearest explicit setting wins, and a folder set to inherit follows its parent and finally the global switch. Showing all in one folder lets you read its ended conversations while the rest of the list stays live only. Settings are saved on the hub, so they follow you to another browser.
- Folders, muting, hiding, pinning, unread marks (read in one tab clears in the others), drafts, uploads and downloads, the control view (machines, sessions, accounts, new session) and the live terminal.

## Client API

The panel is the first client of the same HTTP and WebSocket API a mobile app uses. Its request and response schemas are exported as `@scherff/adapter-web/api` and described in [docs/architecture.md](../../docs/architecture.md#client-api). This package contains no browser code of its own: the panel lives in `packages/ui`, and every string a person reads comes from the catalogs there and in `@scherff/sdk`.

## Development

```sh
bun test packages/adapter-web
bun test test/e2e/web.test.ts
```

Server tests run against a real server on port 0; the panel itself is tested in `packages/ui`. The end-to-end test starts a real core, a real agent and this adapter, signs in with a password and drives the panel through HTTP and the socket.
