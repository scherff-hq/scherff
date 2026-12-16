[Türkçe](../tr/install/phone.md)

# Phone app

The phone app is in its own repository, [scherff-hq/scherff-mobile](https://github.com/scherff-hq/scherff-mobile). It is an Android app for now; an iPhone app is planned. There are no prebuilt downloads: you build the APK yourself from source, following that repository's README and its guides (`docs/install/android-build.md`, `docs/install/push-firebase.md`).

You need a running hub first ([../quick-start.md](../quick-start.md)).

## Android

1. Build the APK as the mobile README describes. You need your own signing key, your own Firebase project with its `google-services.json` (the build stops without it), and an update signing key pair. The app code expects Firebase, so a build without a Firebase project is not supported.
2. Copy the APK to the phone and open it. Android asks to allow installing apps from this source (your browser or file manager). Allow it for this one install.
3. Open the app and pair it (below).

Push notifications also need the hub to have a service account key from the same Firebase project; see [hub-docker.md](hub-docker.md#push-notifications). Without that key the app works but the hub sends no push.

An APK signed with a different key cannot be installed over another one: uninstall first, which loses the pairing.

## iPhone

An iPhone app is planned and is open for contributors (see the roadmap in [../../README.md](../../README.md#roadmap--contributions-welcome)). Until it exists, use the web panel in the phone's browser, or Telegram ([../telegram.md](../telegram.md)) for alerts.

## Pair the app with your hub

1. In the web panel open Control, then Devices, then Connect a device. A QR code and a link appear. They work once and expire after 10 minutes (Make a new code renews them).
2. In the app scan the QR code, or paste the link. On Android, opening the link on the phone also offers an Open in the app button.
3. The phone is now listed under Devices, where you can remove it. A device that is not used for 180 days stops working (`deviceIdleDays` in [../configuration.md](../configuration.md#web-adapter-options)).

The hub address you pair with is the one the app uses for everything. Changing the hub's domain means pairing again.
