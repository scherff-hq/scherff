#!/usr/bin/env bash
set -euo pipefail

: "${SCHERFF_HUB_ORIGIN:?set SCHERFF_HUB_ORIGIN to the hub admin address, for example http://127.0.0.1:7789}"

VERSION="${1:?usage: $0 <version> <notes>}"
NOTES="${2:?usage: $0 <version> <notes>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DESKTOP="$ROOT/apps/desktop"
SECRETS_DIR="${SCHERFF_SECRETS_DIR:-$HOME/.config/scherff-desktop}"
TOKEN_FILE="${SCHERFF_OTA_TOKEN_FILE:-$HOME/.config/scherff-android/ota-admin-token}"
BUNDLE="$DESKTOP/src-tauri/target/release/bundle/macos"
export PATH="$HOME/.cargo/bin:$PATH"

for tool in bun cargo curl jq sed tr mktemp uname; do
  command -v "$tool" >/dev/null || { echo "$tool is required but not installed" >&2; exit 1; }
done

case "$(uname -m)" in
  arm64) PLATFORM=darwin-aarch64 ;;
  x86_64) PLATFORM=darwin-x86_64 ;;
  *) echo "unsupported machine $(uname -m)" >&2; exit 1 ;;
esac

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "version must look like 1.2.3" >&2; exit 1; }
for file in updater.key updater.key.pub updater-key.password; do
  [ -r "$SECRETS_DIR/$file" ] || { echo "missing $SECRETS_DIR/$file" >&2; exit 1; }
done
[ -r "$TOKEN_FILE" ] || { echo "missing $TOKEN_FILE" >&2; exit 1; }

declared() { sed -n "s/^[[:space:]]*\"version\": \"\([^\"]*\)\".*/\1/p" "$1" | head -1; }
CONF_VERSION="$(declared "$DESKTOP/src-tauri/tauri.conf.json")"
PACKAGE_VERSION="$(declared "$DESKTOP/package.json")"
CARGO_VERSION="$(sed -n 's/^version = "\(.*\)"/\1/p' "$DESKTOP/src-tauri/Cargo.toml" | head -1)"
for found in "$CONF_VERSION" "$PACKAGE_VERSION" "$CARGO_VERSION"; do
  [ "$found" = "$VERSION" ] || { echo "tauri.conf.json, package.json and Cargo.toml must all say $VERSION (found $CONF_VERSION, $PACKAGE_VERSION, $CARGO_VERSION)" >&2; exit 1; }
done

BUILD_CONFIG="$(jq -nc --arg key "$(tr -d '\n' < "$SECRETS_DIR/updater.key.pub")" '{plugins:{updater:{pubkey:$key}},bundle:{createUpdaterArtifacts:true}}')"

AUTH_HEADER="$(mktemp)"
trap 'rm -f "$AUTH_HEADER"' EXIT
printf 'authorization: Bearer %s\n' "$(tr -d '\n' < "$TOKEN_FILE")" > "$AUTH_HEADER"

cd "$DESKTOP"
rm -f "$BUNDLE/Scherff.app.tar.gz" "$BUNDLE/Scherff.app.tar.gz.sig"
TAURI_SIGNING_PRIVATE_KEY="$(cat "$SECRETS_DIR/updater.key")" \
TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat "$SECRETS_DIR/updater-key.password")" \
bun run tauri build --bundles app --config "$BUILD_CONFIG"

SIGNATURE="$(tr -d '\n' < "$BUNDLE/Scherff.app.tar.gz.sig")"
curl --fail-with-body -sS -X PUT -H "@$AUTH_HEADER" -H "x-platform: $PLATFORM" -H "x-signature: $SIGNATURE" \
  -H "x-notes: $(printf '%s' "$NOTES" | jq -sRr @uri)" --data-binary "@$BUNDLE/Scherff.app.tar.gz" "$SCHERFF_HUB_ORIGIN/ota/admin/desktop/$VERSION"
