#!/bin/sh
set -eu

config="${SCHERFF_HUB_DIR:-/data}/hub.json"

if [ "${SCHERFF_CUSTOM_CONFIG:-0}" = "1" ]; then
  [ -r "$config" ] || {
    echo "SCHERFF_CUSTOM_CONFIG=1 but $config is missing or not readable by this user; see docs/install/hub-docker.md" >&2
    exit 1
  }
else
  : "${SCHERFF_PUBLIC_ORIGIN:?set SCHERFF_PUBLIC_ORIGIN, for example https://scherff.example.com}"
  : "${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD}"
  umask 077
  script=$(cat <<'JS'
    const env = process.env
    const user = encodeURIComponent(env.POSTGRES_USER ?? "scherff")
    const password = encodeURIComponent(env.POSTGRES_PASSWORD ?? "")
    const database = encodeURIComponent(env.POSTGRES_DB ?? "scherff")
    const config = {
      hostname: "0.0.0.0",
      publicOrigin: env.SCHERFF_PUBLIC_ORIGIN,
      database: { url: `postgres://${user}:${password}@postgres:5432/${database}` },
      adapters: [
        {
          module: "@scherff/adapter-web",
          options: {
            hostname: "0.0.0.0",
            publicOrigin: env.SCHERFF_PUBLIC_ORIGIN,
            trustProxy: true,
            otaAdminHostname: "0.0.0.0",
            ...(env.SCHERFF_LOCALE ? { locale: env.SCHERFF_LOCALE } : {}),
            ...(env.SCHERFF_FCM_SERVICE_ACCOUNT_FILE ? { fcmServiceAccountFile: env.SCHERFF_FCM_SERVICE_ACCOUNT_FILE } : {}),
          },
        },
      ],
    }
    await Bun.write(process.argv[1], JSON.stringify(config, null, 2) + "\n")
JS
  )
  bun -e "$script" "$config"
  chmod 600 "$config"
fi

if [ -n "${SCHERFF_FCM_SERVICE_ACCOUNT_FILE:-}" ] && [ ! -r "$SCHERFF_FCM_SERVICE_ACCOUNT_FILE" ]; then
  echo "warning: $SCHERFF_FCM_SERVICE_ACCOUNT_FILE is missing or not readable by this user (uid $(id -u)), push notifications stay off" >&2
fi

exec "$@"
