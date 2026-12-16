[Türkçe](../tr/install/desktop.md)

# Desktop app

The desktop app shows the same screens as the web panel in its own window. It pairs with your hub like a phone does: in the web panel open Control, Devices, Connect a device, and paste the link into the app (or open the `scherff://` link). You do not need it; the panel works in any browser.

macOS only. Download the `.dmg` for your Mac from the latest `desktop-v*` release at [github.com/scherff-hq/scherff/releases](https://github.com/scherff-hq/scherff/releases) (Apple menu, About This Mac: a chip named "Apple M..." means `aarch64`, "Intel" means `x86_64`), open it and drag Scherff to Applications.

The builds are signed ad hoc, not notarized, so macOS blocks the first open. On macOS 15 and later: try to open the app once, then go to System Settings, Privacy & Security, scroll to the message about Scherff and click Open Anyway. On older macOS, right click the app and choose Open. Or remove the quarantine flag in a terminal:

```sh
xattr -dr com.apple.quarantine /Applications/Scherff.app
```

The app is paired with your own hub by origin: update checks go to `<your hub>/ota/desktop/<target>/latest.json`, so a hub owner decides which version their app sees.

## Your own build and updates

Builds are attached to GitHub releases by the `release-desktop` workflow, pushed with a tag such as `desktop-v0.2.0` that matches the version in `apps/desktop/src-tauri/tauri.conf.json`. Each release has a `.dmg` per Mac type. The workflow creates the release as a draft; open it on GitHub and publish it when the files are attached.

Anyone can publish their own desktop build from a fork. The updater public key is not stored in the repository; the workflow adds it when it builds. Self-update is switched on only when both of these are configured:

- Repository variable `TAURI_UPDATER_PUBKEY`: the public key (the content of the `.key.pub` file).
- Repository secrets `TAURI_SIGNING_PRIVATE_KEY` (the private key, file content) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (its password).

Generate the pair with `bun run tauri signer generate` in `apps/desktop`. Keep the private key: apps built with one public key only accept updates signed by the matching private key.

If the variable or the private key is missing, the build still succeeds, with a warning. That build has no updater artifacts and the app never checks for updates; users install the next `.dmg` by hand.

## Publishing updates to your hub

`scripts/release-desktop.sh <version> <notes>` builds on your Mac and uploads the signed update to a hub, so its apps update themselves. It reads `updater.key`, `updater.key.pub` and `updater-key.password` from `~/.config/scherff-desktop` (override with `SCHERFF_SECRETS_DIR`), the hub admin token (the `adapters/web/ota/admin-token` file of the hub) from `~/.config/scherff-android/ota-admin-token` (override with `SCHERFF_OTA_TOKEN_FILE`) and the admin address from `SCHERFF_HUB_ORIGIN`. The admin port is not published by the Docker stack; see `hub-docker.md`.
