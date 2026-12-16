import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { timingSafeEqual, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { createHotUpdater } from '@hot-updater/server'
import { kyselyAdapter } from '@hot-updater/server/adapters/kysely'
import { Kysely } from 'kysely'
import { BunSqliteDialect } from 'kysely-bun-sqlite'
import { ADMIN_APK, ADMIN_DESKTOP, ADMIN_FILES, createAdminRoutes, PUBLIC_FILES, status } from './admin'
import { createApkStore } from './apk'
import type { ApkStore } from './apk'
import { createDesktopStore, DESKTOP_ARTIFACT, DESKTOP_MANIFEST, isDesktopPlatform } from './desktop'
import type { DesktopPlatform, DesktopStore } from './desktop'
import { CorruptManifest } from './release'
import { securityHeaders } from '../headers'
import { createDiskFiles, createDiskStorage } from './storage'
import type { DiskFiles } from './storage'

export interface OtaOptions {
  dir: string
  publicOrigin: string
  basePath: string
  maxUploadBytes: number
  keepApks: number
  keepDesktop: number
  log: (message: string) => void
}

export interface Ota {
  enabled: boolean
  handle: (request: Request, rest: string) => Promise<Response | undefined>
  close: () => void
}

const CLIENT_PREFIX = 'ota/hot-updater'
const ADMIN_PREFIX = 'ota/admin/hot-updater'
const APK_LATEST = 'ota/apk/latest.json'
const APK_FILE = /^ota\/apk\/(\d+)\.apk$/
const DESKTOP_PREFIX = 'ota/desktop/'
const JSON_HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store' }

function loadToken(dir: string): string {
  const file = join(dir, 'admin-token')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  const token = randomBytes(32).toString('hex')
  writeFileSync(file, `${token}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  return token
}

function sameToken(given: string, expected: string): boolean {
  const left = Buffer.from(given)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function rebase(request: Request, path: string): Request {
  const url = new URL(request.url)
  url.pathname = path
  return new Request(url, request)
}

async function desktopRoute(desktops: DesktopStore, rest: string): Promise<Response | undefined> {
  if (!rest.startsWith(DESKTOP_PREFIX)) return undefined
  const path = rest.slice(DESKTOP_PREFIX.length)
  const file = DESKTOP_ARTIFACT.exec(path)
  if (file !== null) return desktops.serve(file[1] ?? '', file[2] as DesktopPlatform)
  const platform = DESKTOP_MANIFEST.exec(path)?.[1]
  if (platform === undefined || !isDesktopPlatform(platform)) return undefined
  const manifest = await desktops.latest(platform)
  return manifest === undefined ? status(204) : new Response(JSON.stringify(manifest), { headers: JSON_HEADERS })
}

async function openDatabase(
  dir: string,
  files: DiskFiles,
  fileUrl: (key: string) => string,
): Promise<{ sqlite: Database; hotUpdater: ReturnType<typeof createHotUpdater> }> {
  const sqlite = new Database(join(dir, 'ota.sqlite'))
  try {
    const db = new Kysely<object>({ dialect: new BunSqliteDialect({ database: sqlite }) })
    const database = kyselyAdapter({ db, provider: 'sqlite' })
    const migrator = database.createMigrator?.()
    if (migrator === undefined) throw new Error('the update database cannot be migrated')
    await (await migrator.migrateToLatest({ updateSettings: true })).execute()
    return { sqlite, hotUpdater: createHotUpdater({ database, storage: createDiskStorage(files, fileUrl), clientAccess: 'public' }) }
  } catch (error) {
    sqlite.close()
    throw error
  }
}

function createReleaseStores(options: OtaOptions, publicBase: string): { apks: ApkStore; desktops: DesktopStore } {
  return {
    apks: createApkStore(
      join(options.dir, 'apk'),
      options.maxUploadBytes,
      options.keepApks,
      (versionCode) => `${publicBase}ota/apk/${String(versionCode)}.apk`,
    ),
    desktops: createDesktopStore(
      join(options.dir, 'desktop'),
      options.maxUploadBytes,
      options.keepDesktop,
      (artifact) => `${publicBase}${DESKTOP_PREFIX}${artifact}`,
    ),
  }
}

async function guarded(log: (message: string) => void, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (error) {
    if (!(error instanceof CorruptManifest)) throw error
    log(error.message)
    return status(500)
  }
}

export async function createOta(options: OtaOptions): Promise<Ota> {
  const maxUploadBytes = options.maxUploadBytes
  mkdirSync(options.dir, { recursive: true, mode: 0o700 })
  const token = loadToken(options.dir)
  const publicBase = `${options.publicOrigin}${options.basePath}`
  const files = createDiskFiles(join(options.dir, 'files'), maxUploadBytes)
  const fileUrl = (key: string): string => `${publicBase}${PUBLIC_FILES}${key.split('/').map(encodeURIComponent).join('/')}`
  const { apks, desktops } = createReleaseStores(options, publicBase)
  await Promise.all([files.sweep(0), apks.sweep(0), desktops.sweep(0)])
  const { sqlite, hotUpdater } = await openDatabase(options.dir, files, fileUrl)

  const authorized = (request: Request): boolean => {
    const header = request.headers.get('authorization') ?? ''
    return header.startsWith('Bearer ') && sameToken(header.slice('Bearer '.length), token)
  }

  const routes = createAdminRoutes(files, apks, desktops)
  const headers = securityHeaders(options.publicOrigin)

  const { client, admin } = hotUpdater.handlers

  async function publicRoute(request: Request, rest: string): Promise<Response | undefined> {
    if (rest === CLIENT_PREFIX || rest.startsWith(`${CLIENT_PREFIX}/`)) return client(rebase(request, rest.slice(CLIENT_PREFIX.length) || '/'))
    if (request.method !== 'GET' && request.method !== 'HEAD') return undefined
    const apk = APK_FILE.exec(rest)
    if (apk !== null) return apks.serve(Number(apk[1]))
    const desktop = await desktopRoute(desktops, rest)
    if (desktop !== undefined) return desktop
    if (rest.startsWith(PUBLIC_FILES)) return routes.publicFile(rest)
    if (rest !== APK_LATEST) return undefined
    const latest = await apks.latest()
    return latest === undefined ? status(404) : new Response(JSON.stringify(latest), { headers: JSON_HEADERS })
  }

  async function adminRoute(request: Request, rest: string): Promise<Response> {
    if (!rest.startsWith('ota/admin/')) return status(404)
    if (!authorized(request)) return status(401)
    if (rest === ADMIN_PREFIX || rest.startsWith(`${ADMIN_PREFIX}/`)) return admin(rebase(request, rest.slice(ADMIN_PREFIX.length) || '/'))
    if (rest.startsWith(ADMIN_FILES)) return routes.files(request, rest)
    if (rest.startsWith(ADMIN_APK)) return routes.apk(request, rest)
    if (rest.startsWith(ADMIN_DESKTOP)) return routes.desktop(request, rest)
    return status(404)
  }

  const route = (request: Request, rest: string): Promise<Response> =>
    guarded(options.log, async () => (await publicRoute(request, rest)) ?? (await adminRoute(request, rest)))

  async function sealable(request: Request, rest: string): Promise<[BodyInit | null, ResponseInit]> {
    const response = await route(request, rest)
    return [response.body, response]
  }

  return {
    enabled: true,
    async handle(request, rest) {
      if (!rest.startsWith('ota/')) return undefined
      const sealed = new Response(...(await sealable(request, rest)))
      for (const [name, value] of Object.entries(headers)) sealed.headers.set(name, value)
      if (!sealed.headers.has('cache-control')) sealed.headers.set('cache-control', 'no-store')
      return sealed
    },
    close() {
      sqlite.close()
    },
  }
}
