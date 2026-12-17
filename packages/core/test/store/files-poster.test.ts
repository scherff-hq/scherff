import { afterEach, expect, test } from 'bun:test'
import { copyFileSync } from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../src/store/db'
import type { Db } from '../../src/store/db'
import { blobPath, ffmpegPoster, fileRepo, posterPath, removeBlob } from '../../src/store/files'
import type { PosterMaker } from '../../src/store/files'
import { migrate } from '../../src/store/migrate'
import type { Clock } from '../../src/util/clock'

const REAL_FFMPEG_TIMEOUT_MS = 30_000

const homes: string[] = []
const dbs: Db[] = []

afterEach(async () => {
  for (const db of dbs.splice(0)) await db.sql.close()
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'sh-poster-'))
  homes.push(home)
  return home
}

async function repoWith(makePoster?: PosterMaker) {
  const home = tempHome()
  const db = await openDb(`sqlite:${join(home, 'hub.db')}`, home)
  dbs.push(db)
  await migrate(db)
  const clock: Clock = { now: () => 1_700_000_000_000, setTimeout, clearTimeout }
  return { dir: join(home, 'files'), repo: fileRepo(db, home, clock, makePoster) }
}

const writing: PosterMaker = async (_video, target) => {
  await writeFile(target, new Uint8Array([0xff, 0xd8, 7]))
}

test('storing a video makes a poster once and returns its bytes', async () => {
  const calls: [string, string][] = []
  const { dir, repo } = await repoWith(async (video, target) => {
    calls.push([video, target])
    await writing(video, target)
  })
  const file = await repo.put(new Uint8Array([1, 2, 3]), 'clip.mp4', 'video/mp4')
  expect(calls).toEqual([[blobPath(dir, file.fileId), posterPath(dir, file.fileId)]])
  expect(await repo.poster(file.fileId)).toEqual(new Uint8Array([0xff, 0xd8, 7]))
})

test('storing a non-video never runs the poster maker', async () => {
  let calls = 0
  const { repo } = await repoWith(() => {
    calls += 1
    return Promise.resolve()
  })
  const file = await repo.put(new Uint8Array([1]), 'a.png', 'image/png')
  expect(calls).toBe(0)
  expect(await repo.poster(file.fileId)).toBeUndefined()
})

test('a failing poster maker still lets the video be stored', async () => {
  const { repo } = await repoWith(() => Promise.reject(new Error('no ffmpeg')))
  const file = await repo.put(new Uint8Array([1, 2]), 'clip.mp4', 'video/mp4')
  expect((await repo.read(file.fileId))?.bytes).toEqual(new Uint8Array([1, 2]))
  expect(await repo.poster(file.fileId)).toBeUndefined()
})

test('removing a blob removes its poster', async () => {
  const { dir, repo } = await repoWith(writing)
  const file = await repo.put(new Uint8Array([1]), 'clip.mp4', 'video/mp4')
  expect(existsSync(posterPath(dir, file.fileId))).toBe(true)
  removeBlob(dir, file.fileId)
  expect(existsSync(blobPath(dir, file.fileId))).toBe(false)
  expect(existsSync(posterPath(dir, file.fileId))).toBe(false)
})

test(
  'ffmpeg makes a jpeg poster even for a clip shorter than half a second',
  async () => {
    const home = tempHome()
    const video = join(home, 'clip.mp4')
    const made = Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=0.2:size=640x360:rate=25', video])
    expect(await made.exited).toBe(0)
    const target = join(home, 'clip.poster.jpg')
    await ffmpegPoster(video, target)
    const bytes = new Uint8Array(await readFile(target))
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8])
  },
  REAL_FFMPEG_TIMEOUT_MS,
)

test(
  'the real poster maker leaves no file for a video ffmpeg cannot read',
  async () => {
    const home = tempHome()
    const video = join(home, 'bad.mp4')
    await writeFile(video, new Uint8Array([1, 2, 3]))
    await ffmpegPoster(video, join(home, 'bad.poster.jpg'))
    expect(existsSync(join(home, 'bad.poster.jpg'))).toBe(false)
  },
  REAL_FFMPEG_TIMEOUT_MS,
)

async function lavfi(home: string, name: string, codec: string[]): Promise<string> {
  const path = join(home, name)
  const made = Bun.spawn(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=25', ...codec, path])
  expect(await made.exited).toBe(0)
  return path
}

async function posterOf(video: string): Promise<Uint8Array | undefined> {
  const target = `${video}.poster.jpg`
  await ffmpegPoster(video, target)
  return existsSync(target) ? new Uint8Array(await readFile(target)) : undefined
}

test(
  'the real poster maker handles mp4, mov, webm, avi and mkv',
  async () => {
    const home = tempHome()
    const mp4 = await lavfi(home, 'a.mp4', [])
    const mov = join(home, 'b.mov')
    copyFileSync(mp4, mov)
    const files = [mp4, mov, await lavfi(home, 'c.webm', ['-c:v', 'libvpx']), await lavfi(home, 'd.avi', []), await lavfi(home, 'e.mkv', [])]
    for (const file of files) {
      const bytes = await posterOf(file)
      expect([file, bytes?.[0], bytes?.[1]]).toEqual([file, 0xff, 0xd8])
    }
  },
  REAL_FFMPEG_TIMEOUT_MS,
)

test(
  'playlists and concat scripts disguised as mp4 give no poster',
  async () => {
    const home = tempHome()
    const real = await lavfi(home, 'real.mp4', [])
    const concat = join(home, 'concat')
    await writeFile(concat, `ffconcat version 1.0\nfile 'real.mp4'\n`)
    const absolute = join(home, 'absolute')
    await writeFile(absolute, `ffconcat version 1.0\nfile '${real}'\n`)
    const hls = join(home, 'hls')
    await writeFile(hls, `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${real}\n#EXT-X-ENDLIST\n`)
    expect(await posterOf(concat)).toBeUndefined()
    expect(await posterOf(absolute)).toBeUndefined()
    expect(await posterOf(hls)).toBeUndefined()
  },
  REAL_FFMPEG_TIMEOUT_MS,
)

test(
  'a playlist pointing at a local http server gives no poster and makes no request',
  async () => {
    const home = tempHome()
    let requests = 0
    const server = Bun.serve({
      port: 0,
      fetch() {
        requests += 1
        return new Response('x')
      },
    })
    try {
      const hls = join(home, 'net')
      await writeFile(hls, `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://127.0.0.1:${String(server.port)}/seg.ts\n#EXT-X-ENDLIST\n`)
      const concat = join(home, 'net-concat')
      await writeFile(concat, `ffconcat version 1.0\nfile 'http://127.0.0.1:${String(server.port)}/seg.mp4'\n`)
      expect(await posterOf(hls)).toBeUndefined()
      expect(await posterOf(concat)).toBeUndefined()
      expect(requests).toBe(0)
    } finally {
      await server.stop(true)
    }
  },
  REAL_FFMPEG_TIMEOUT_MS,
)

test(
  'a hanging ffmpeg is killed for good and the wait stays within ten seconds',
  async () => {
    const home = tempHome()
    const bin = join(home, 'bin')
    mkdirSync(bin)
    const pidFile = join(home, 'pid')
    await writeFile(join(bin, 'ffmpeg'), `#!/bin/sh\necho $$ > ${pidFile}\nexec sleep 60\n`, { mode: 0o755 })
    const video = join(home, 'hang.mp4')
    await writeFile(video, new Uint8Array([1]))
    const path = process.env.PATH
    process.env.PATH = `${bin}:${path ?? ''}`
    const started = Date.now()
    try {
      await ffmpegPoster(video, join(home, 'hang.poster.jpg'))
    } finally {
      process.env.PATH = path
    }
    expect(Date.now() - started).toBeLessThan(11_000)
    const pid = Number((await readFile(pidFile, 'utf8')).trim())
    expect(() => process.kill(pid, 0)).toThrow()
    expect(existsSync(join(home, 'hang.poster.jpg'))).toBe(false)
  },
  REAL_FFMPEG_TIMEOUT_MS,
)
