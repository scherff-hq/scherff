import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { createReleaseStore } from './release'

const DESKTOP_PLATFORMS = ['darwin-aarch64', 'darwin-x86_64'] as const

export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number]

const VERSION_PATTERN = '(?:0|[1-9]\\d{0,8})\\.(?:0|[1-9]\\d{0,8})\\.(?:0|[1-9]\\d{0,8})'
const PLATFORM_PATTERN = DESKTOP_PLATFORMS.join('|')

export const DESKTOP_VERSION = new RegExp(`^${VERSION_PATTERN}$`)
export const DESKTOP_SIGNATURE = /^[A-Za-z0-9+/]+={0,2}$/
export const DESKTOP_ARTIFACT = new RegExp(`^(${VERSION_PATTERN})/(${PLATFORM_PATTERN})\\.app\\.tar\\.gz$`)
export const DESKTOP_MANIFEST = new RegExp(`^(${PLATFORM_PATTERN})/latest\\.json$`)

const desktopArtifact = (version: string, platform: DesktopPlatform): string => `${version}/${platform}.app.tar.gz`

const latestSchema = z.strictObject({
  version: z.string().regex(DESKTOP_VERSION),
  notes: z.string(),
  pub_date: z.iso.datetime(),
  platforms: z.partialRecord(z.enum(DESKTOP_PLATFORMS), z.strictObject({ signature: z.string().regex(DESKTOP_SIGNATURE), url: z.string().min(1) })),
})

type DesktopLatest = z.output<typeof latestSchema>

interface DesktopRelease {
  version: string
  platform: DesktopPlatform
  signature: string
  notes: string
}

export interface DesktopStore {
  latest: (platform: DesktopPlatform) => Promise<DesktopLatest | undefined>
  publish: (release: DesktopRelease, body: ReadableStream<Uint8Array> | null) => Promise<'ok' | 'stale' | 'too-large'>
  serve: (version: string, platform: DesktopPlatform) => Promise<Response>
  sweep: (olderThanMs: number) => Promise<void>
}

export function isDesktopPlatform(value: string): value is DesktopPlatform {
  return DESKTOP_PLATFORMS.some((platform) => platform === value)
}

export function createDesktopStore(dir: string, maxUploadBytes: number, keep: number, urlOf: (artifact: string) => string): DesktopStore {
  const manifestOf = (platform: DesktopPlatform): string => `${platform}.latest.json`

  async function prune(root: string): Promise<void> {
    const versions = (await readdir(root)).filter((name) => DESKTOP_VERSION.test(name)).sort((a, b) => Bun.semver.order(b, a))
    for (const version of versions.slice(keep)) await rm(join(root, version), { recursive: true, force: true })
  }

  const store = createReleaseStore(dir, maxUploadBytes, latestSchema, prune)

  return {
    latest: (platform) => store.latest(manifestOf(platform)),
    publish: (release, body) =>
      store.publish(
        {
          manifest: manifestOf(release.platform),
          file: desktopArtifact(release.version, release.platform),
          stale: (current) => Bun.semver.order(release.version, current.version) <= 0,
          build: () =>
            Promise.resolve({
              version: release.version,
              notes: release.notes,
              pub_date: new Date().toISOString(),
              platforms: {
                [release.platform]: { signature: release.signature, url: urlOf(desktopArtifact(release.version, release.platform)) },
              },
            }),
        },
        body,
      ),
    serve: (version, platform) => store.serve(desktopArtifact(version, platform)),
    sweep: store.sweep,
  }
}
