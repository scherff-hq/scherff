[Türkçe](../tr/install/hub-docker.md)

# Hub with Docker

The fastest way to run a hub on a server. The stack is three containers: the hub, PostgreSQL and Caddy, which fetches and renews the HTTPS certificate.

Needs Docker Engine with the compose plugin. On Ubuntu follow [Docker's Ubuntu install steps](https://docs.docker.com/engine/install/ubuntu/) and install the `docker-compose-plugin` package listed on that page. Docker commands need `sudo` unless your user is in the `docker` group.

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

Run every `docker compose` command on this page in the `scherff` folder.

Edit `.env` in any editor (for example `nano .env`): set `SCHERFF_SITE` and `SCHERFF_PUBLIC_ORIGIN` to your domain (its DNS record must point at this machine, which `dig +short scherff.example.com` (or `getent hosts scherff.example.com` if `dig` is not installed) should confirm before the first start because Caddy backs off after a failed certificate request; ports 80 and 443 must be open on the machine and in your cloud provider's firewall or security group) and give `POSTGRES_PASSWORD` a long random value, for example the output of `openssl rand -hex 24`. `SCHERFF_LOCALE` (`en` or `tr`) is optional and sets the default panel language.

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
```

On the first start Caddy needs a few seconds (about 10) to get the certificate; a browser that opens the link sooner shows a certificate warning. Open the printed link and press Sign in. That signs this browser in for 30 days. To sign in from other browsers, set a password (at least 12 characters); run this and type it at the prompt (nothing is shown):

```sh
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password
```

You can print a new login link at any time.

To try it on one machine without a domain, use `cp .env.localhost.example .env` instead (plain HTTP on `http://localhost`, no certificate, a throwaway database password already set). An agent on the same machine then uses `ws://localhost/agent`, not `127.0.0.1`. A phone cannot reach `http://localhost`.

## Pairing a machine

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

It prints one line, `<id> <token>`, separated by a space: the machine id (the name you gave, lower case) and the token. Give them to the agent on that machine (see [agent.md](agent.md)). Agents connect to `wss://<your domain>/agent`.

## Data and upgrades

- Conversations live in the `postgres-data` volume, hub files (password hash, update packages) in `hub-data`, certificates in `caddy-data`.
- The bundled Caddy config (`deploy/Caddyfile`) already meets what the model proxy under `/agent/model/` needs (no response buffering, a 1 hour read timeout, a 32 MB request body); see [hub-bare.md](hub-bare.md#3-put-https-in-front).
- The image includes `git`, which "Keep it in Scherff" in Memory and handoff needs.
- Upgrade: `git pull && docker compose up -d --build`.
- Back up: `docker compose exec -T postgres pg_dump -U scherff scherff > backup.sql` and copy the `hub-data` volume (it includes `git/memory.git`, the shared memory kept in Scherff). Restore into an empty database with `docker compose exec -T postgres psql -U scherff scherff < backup.sql`.
- Rolling back to an older version: first stop the hub (`docker compose stop hub`), then turn the `read` delivery state back into `delivered` (an older hub cannot load it): `docker compose exec -T postgres psql -U scherff scherff -c "update messages set delivery = 'delivered' where delivery = 'read'" -c "update events set data = replace(data, '\"delivery\":\"read\"', '\"delivery\":\"delivered\"') where type in ('message.created', 'message.updated') and data like '%\"delivery\":\"read\"%'"`.
- The hub config is generated from `.env` on every start. To use your own `hub.json` (plugins, Telegram), copy the generated one out, edit it, and write it back as the container user with mode 600 (a plain `docker compose cp` would make it root-owned and unreadable):

  ```sh
  docker compose exec -T hub cat /data/hub.json > hub.json
  ```

  Edit `hub.json` on your machine, then:

  ```sh
  docker compose exec -T hub sh -c 'umask 077 && cat > /data/hub.json' < hub.json
  rm hub.json
  ```

  `hub.json` holds the database password and bot token, so delete the local copy. Set `SCHERFF_CUSTOM_CONFIG=1` in `.env` and run `docker compose up -d`; if `/data/hub.json` is missing the container stops with a message saying so. Modules named in it can be `@scherff/adapter-web` and `@scherff/adapter-telegram`; other plugins need an absolute path inside the container, for example from an extra bind mount.

- The update admin port (7789) takes uploads of app updates. It needs the admin token (the file `adapters/web/ota/admin-token` in the hub's data folder, `/data` in the container) but is still not published by the stack. To use `scripts/release-desktop.sh` or upload an Android update, either add a `docker-compose.override.yml` with `services: { hub: { ports: ['127.0.0.1:7789:7789'] } }` while you upload and remove it afterwards, or run the upload inside the container with `docker compose exec`.

## Push notifications

The hub sends phone push notifications through Firebase when it has a service account file. Create the Firebase project and download the key as described in the mobile app's [push-firebase.md](https://github.com/scherff-hq/scherff-mobile/blob/main/docs/install/push-firebase.md). The service account must come from the same Firebase project as the `google-services.json` built into the APK. Then:

1. Put the file on the host, for example `./secrets/fcm.json`, and make it readable by the hub's user inside the container (uid 1000) only: `sudo chown 1000:1000 secrets/fcm.json && chmod 600 secrets/fcm.json`. A root-owned file cannot be read by the hub; it then starts without push and prints a warning.
2. Add a `docker-compose.override.yml`:

   ```yaml
   services:
     hub:
       volumes:
         - ./secrets/fcm.json:/run/secrets/fcm.json:ro
   ```

3. Set `SCHERFF_FCM_SERVICE_ACCOUNT_FILE=/run/secrets/fcm.json` in `.env` and run `docker compose up -d`.

The generated `hub.json` then includes the file path; with `SCHERFF_CUSTOM_CONFIG=1` set `fcmServiceAccountFile` in your own `hub.json` instead.

## Settings in `.env`

| Variable                                  | Default     | Meaning                                                                                                    |
| ----------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `SCHERFF_SITE`                            | required    | Address Caddy serves, for example `scherff.example.com`. Use `http://localhost` for a trial without HTTPS. |
| `SCHERFF_PUBLIC_ORIGIN`                   | required    | The same address with its scheme, as people type it in the browser.                                        |
| `POSTGRES_PASSWORD`                       | required    | Password of the database user.                                                                             |
| `POSTGRES_USER`, `POSTGRES_DB`            | `scherff`   | Database user and name.                                                                                    |
| `SCHERFF_LOCALE`                          | empty       | `en` or `tr`, the default panel language.                                                                  |
| `SCHERFF_HTTP_PORT`, `SCHERFF_HTTPS_PORT` | `80`, `443` | Host ports Caddy listens on.                                                                               |
| `SCHERFF_CUSTOM_CONFIG`                   | `0`         | `1` stops the container from regenerating `hub.json`.                                                      |
| `SCHERFF_FCM_SERVICE_ACCOUNT_FILE`        | empty       | Path inside the container of the Firebase key (push).                                                      |

## Telegram

Telegram needs your own `hub.json`. Follow [../telegram.md](../telegram.md) for the bot and the adapter entry, then run the stack with `SCHERFF_CUSTOM_CONFIG=1` as described under data and upgrades. Copy the generated file first so you keep the database and web adapter entries, as shown under data and upgrades.

## Stop and remove

`docker compose down` stops the stack and keeps your data. `docker compose down -v` also deletes the volumes (conversations, password, certificates).
