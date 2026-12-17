# Video poster and slim player bar

## Intent

Chat videos show a black box with a play button. The owner wants the video's own frame behind it, blurred until the video is opened once (like WhatsApp), on the phone and on desktop/web. The video itself must never download before the user presses play. On desktop the native hover controls are ugly (a glass play bar covers half the video, the volume bar the rest); replace them with a slim bar.

## Goals

- The hub makes a small JPEG poster (first frame, about 320 px wide, about 10 KB) when a video is stored, so it is ready before anyone asks for it.
- A one-time backfill makes posters for videos already on the hub.
- Phone: the video tile shows the poster, blurred while the video is not downloaded, sharp once it is (downloaded = opened once). React Native Image `blurRadius`; ships by OTA, no new APK.
- Desktop/web: the inline video shows the poster, `preload="none"`, blurred until opened once on that device (remembered in localStorage per file id).
- Desktop/web: native controls off; our own slim bottom bar shown only on hover: play/pause, progress line (seekable), mute toggle, fullscreen. Clicking the video toggles play.

## Non-goals

- Floating mini player, custom phone controls, offline replay changes (a separate, bigger job).
- A volume slider (mute toggle only).

## Anti-goals

- Any byte of the video fetched before play.
- The user waiting for a poster to be made.

## Approaches

1. Poster made on the hub at store time (chosen): cheap for clients, works for old videos via backfill, no phone native code.
2. Poster made on demand at first request: the owner rejected it; the first viewer would wait.
3. Poster made by the client from the video: needs the video downloaded, breaks the anti-goal.

## Decided

- Poster file sits next to the blob (`<id>.poster.jpg` in the files dir); no schema change. Removing a blob removes its poster.
- Served at `api/files/<id>/poster`, same auth as the file. No poster (ffmpeg missing or failed) means 404 and the tile stays black as today; this is stated, not hidden.
- "Opened once": phone = local download exists; desktop/web = localStorage flag set on first play.

## Left to the builder

- Exact ffmpeg arguments, frame offset for very short clips, the route and client plumbing, the bar's styling within the existing tokens.
