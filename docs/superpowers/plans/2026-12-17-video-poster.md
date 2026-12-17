# Video Poster and Slim Player Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Videos in chat show their own first frame (blurred until opened once) on phone, desktop and web; no video byte loads before play; desktop/web get a slim hover bar instead of native controls.

**Architecture:** The core file store writes `<id>.poster.jpg` next to the blob with ffmpeg when a video is stored. The web adapter serves it at `api/files/<id>/poster`. `UiHost` gains `posterUrl(fileId)`; the web inline video and the phone video tile render it, blurred until opened.

**Tech Stack:** Bun, TypeScript, React / React Native (react-native-web for desktop/web), ffmpeg CLI.

**Spec:** `docs/superpowers/specs/2026-12-17-video-poster-design.md`

## Global Constraints

- Code in English, no comments, match existing style; one-sentence commit messages, no prefix, no AI name.
- No commits/pushes to this repo or scherff-mobile-public 09:00–18:00 local (`date +%H:%M` before each).
- Tests never touch real `~/.claude`, `~/.scherff`; run UI tests as `HOME=$(mktemp -d) bun test packages/ui packages/client` twice.
- Files under packages/ui/src without a `.native` twin run on the phone: no DOM there. `Inline.tsx` is web-only (it has `Inline.native.tsx`).
- `bun install` flips scherff-web.ts mode and bun.lock: revert both.
- Poster: first frame at 0.5 s (0 s when shorter), 320 px wide (`scale=320:-2`), JPEG quality `-q:v 6`; ffmpeg time limit 10 s.

## Review Focus

- Video shorter than 0.5 s: poster still made (fall back to frame 0); test in Task 1.
- ffmpeg missing or failing: `put` still succeeds, no poster file, route answers 404; test in Task 1 and Task 2.
- Non-video upload: no ffmpeg run, no poster; test in Task 1.
- Poster request for a file id that is not a video or does not exist: 404, never the video bytes; test in Task 2.
- Desktop/web: rendering a chat with a video must not call `fileUrl` until play is pressed; test in Task 3.

---

### Task 1: Core poster store

**Files:**

- Modify: `packages/core/src/store/files.ts`
- Modify: `packages/sdk/src/adapter.ts:71`
- Modify: wherever `fileRepo(...)` is constructed and `AdapterContext.files` is wired (find with grep)
- Test: `packages/core/test/store/files-poster.test.ts`

**Interfaces:**

- Produces: `FileRepo.poster(fileId: Ulid): Promise<Uint8Array | undefined>`; `posterPath(dir: string, fileId: Ulid): string` (`join(dir, fileId + '.poster.jpg')`); `removeBlob` also removes the poster; `AdapterContext.files.poster(fileId: Ulid): Promise<Uint8Array | undefined>`.
- `fileRepo(db, home, clock, makePoster = ffmpegPoster)` where `type PosterMaker = (videoPath: string, posterPath: string) => Promise<void>`; `ffmpegPoster` runs `ffmpeg -y -loglevel error -ss 0.5 -i <video> -frames:v 1 -vf scale=320:-2 -q:v 6 <poster>`, retries once with `-ss 0` when no file came out, killed after 10 s; never throws.

- [ ] Step 1: Tests: `put` of `video/mp4` calls the maker once with the blob path and `posterPath`, and `poster(id)` returns the bytes written; `put` of `image/png` never calls it; a maker that throws still lets `put` resolve and `poster` returns undefined; `removeBlob` removes both files; one test with the real `ffmpegPoster` on a 0.2 s clip made by `ffmpeg -f lavfi -i testsrc=duration=0.2:size=640x360:rate=25 <tmp>.mp4` returns JPEG bytes (starts with `0xff 0xd8`).
- [ ] Step 2: Run, see them fail.
- [ ] Step 3: Implement; `put` awaits the maker after writing the blob, only when `mime.startsWith('video/')`.
- [ ] Step 4: Run the core tests plus the full sqlite×2 + postgres suite (store code changed). All pass.
- [ ] Step 5: Commit "Make a small poster image when a video is stored".

### Task 2: Poster route

**Files:**

- Modify: `packages/adapter-web/src/server/api/files.ts` (`downloadRoute`)
- Test: the existing adapter-web files route test (find with grep), add cases

**Interfaces:**

- Consumes: `ctx.files.poster(fileId)`.
- Produces: `GET api/files/<ulid>/poster` → 200 `image/jpeg`, same headers as images (`inline`, CSP sandbox, nosniff, `cache-control: private, no-store`); 404 `action_stale` when no poster; any other suffix → 404 `bad_request`. Same auth as the file route.

- [ ] Step 1: Tests: poster present → 200 + `image/jpeg` + exact bytes; absent → 404; `<ulid>/other` → 404; plain `<ulid>` unchanged.
- [ ] Step 2: Run, fail. Step 3: Implement. Step 4: Run adapter-web tests + lint/typecheck. Step 5: Commit "Serve video posters from the files route".

### Task 3: Web/desktop inline video

**Files:**

- Modify: `packages/ui/src/host.ts` (`UiHost.posterUrl(fileId: string): Promise<string>`), `packages/ui/web/host.web.ts` (`${hubOrigin(base)}/api/files/${fileId}/poster`), `apps/desktop/src/host.ts` (bearer fetch → object URL, like `fileUrl`), every test/fake host that builds a `UiHost`
- Create: `packages/ui/src/ui/usePosterUrl.ts` (`usePosterUrl(fileId: string): string | undefined`, cached per host like `useFileUrl`, a failed fetch leaves it undefined)
- Modify: `packages/ui/src/media/Inline.tsx`, `packages/ui/src/media/Attachment.tsx` (`WebMedia` passes `fileId`; video asks `useFileUrl(fileId, started)` so nothing loads before play; audio keeps today's behaviour)
- Test: `packages/ui/test/media/files.test.tsx`

**Behaviour:**

- Before play: poster image (or black when none) with ▶; blurred (`blur(16px)`, `scale(1.1)`) unless `host.storage.get('video.opened.' + fileId) === '1'`.
- Pressing ▶: sets that key to `'1'`, sets started, fetches the url, plays when ready (`autoPlay`), `preload="none"`, `poster` attribute set.
- After start: native controls off; slim bar at the bottom (about 32 px, dark translucent gradient) visible only while the pointer is over the video or it is paused: play/pause, progress line (click to seek, shows elapsed fraction), mute toggle, fullscreen (`requestFullscreen` on the wrapper). Clicking the video toggles play. Buttons have aria-labels via `ui(...)`: reuse `files.play`, add `files.pause`, `files.mute`, `files.unmute`, `files.fullscreen`, `files.seek` in en and tr.

- [ ] Step 1: Tests: rendering a video attachment never calls `fileUrl`; it shows the poster from `posterUrl`; blurred when storage lacks the key, not blurred when it holds `'1'`; pressing play stores the key and calls `fileUrl` once; after start the bar's play/pause, mute and fullscreen buttons exist and toggle `paused`/`muted`.
- [ ] Step 2: Fail. Step 3: Implement. Step 4: lint, typecheck, format:check, unused, dup + UI tests twice. Step 5: Commit "Show a blurred poster and a slim player bar for chat videos".

### Task 4: Phone video tile

**Files:**

- Modify: `packages/ui/src/media/LocalFile.tsx` (tile)
- Test: `packages/ui/test/media/files.test.tsx`

**Behaviour:** The video tile shows `usePosterUrl(block.fileId)` as a full-tile `Image` (`resizeMode="cover"`) under the badge and size text; `blurRadius={16}` while `state.status !== 'ready'`, none when ready (downloaded = opened once). No poster → today's `#101010` tile.

- [ ] Step 1: Tests: tile has an image with the poster uri; blurRadius 16 when idle, absent when ready. Step 2: Fail. Step 3: Implement. Step 4: Same checks as Task 3. Step 5: Commit "Show the blurred video poster on the phone tile".

### Task 5: Phone host

**Files:**

- Modify: `~/PycharmProjects/scherff-mobile-public/src/host.native.ts` (`posterUrl`: bearer fetch of `/api/files/<id>/poster` → data URI, reusing `fetchFile`'s pattern), `core` submodule to the commit with Tasks 1–4
- Test: `src/__tests__/host.test.ts`

- [ ] Step 1: Test: `posterUrl('01HFILE')` fetches `https://hub.example.test/scherff/api/files/01HFILE/poster` with the bearer header and returns a data URI. Step 2: Fail. Step 3: Implement. Step 4: `bun run typecheck`, `bun run lint`, `bun run test` (jest). Step 5: Commit "Load video posters on the phone".

### Release (coordinator, not an agent)

1. Hub deploy (recipe), then backfill posters for existing videos on the hub with the same ffmpeg arguments, as the files' owner, skipping ones that have a poster.
2. Mac agent update.
3. Desktop 0.2.15 release, job card + alarm.
4. Phone OTA.
