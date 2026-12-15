import type { ApkStore } from './apk'
import { DESKTOP_SIGNATURE, DESKTOP_VERSION, isDesktopPlatform } from './desktop'
import type { DesktopStore } from './desktop'
import { safeKey, TooLarge } from './storage'
import type { DiskFiles } from './storage'

export const ADMIN_FILES = 'ota/admin/files/'
export const ADMIN_APK = 'ota/admin/apk/'
export const ADMIN_DESKTOP = 'ota/admin/desktop/'
export const PUBLIC_FILES = 'ota/files/'
const PUBLIC_FILE_CACHE = 'public, max-age=31536000, immutable'

export function status(code: number, body: string | null = null): Response {
  return new Response(body, { status: code })
}

function notesOf(request: Request): string | undefined {
  try {
    return decodeURIComponent(request.headers.get('x-notes') ?? '')
  } catch {
    return undefined
  }
}

export interface AdminRoutes {
  files: (request: Request, rest: string) => Promise<Response>
  apk: (request: Request, rest: string) => Promise<Response>
  desktop: (request: Request, rest: string) => Promise<Response>
  publicFile: (rest: string) => Promise<Response>
}

export function createAdminRoutes(files: DiskFiles, apks: ApkStore, desktops: DesktopStore): AdminRoutes {
  return {
    async files(request, rest) {
      const key = safeKey(rest.slice(ADMIN_FILES.length))
      if (key === undefined) return status(400)
      if (request.method === 'PUT') {
        try {
          await files.write(key, request.body)
        } catch (error) {
          if (error instanceof TooLarge) return status(413)
          throw error
        }
        return status(204)
      }
      if (request.method === 'DELETE') {
        await files.remove(key)
        return status(204)
      }
      if (request.method === 'GET' || request.method === 'HEAD') return status((await files.has(key)) ? 200 : 404)
      return status(405)
    },
    async apk(request, rest) {
      const versionCode = Number(rest.slice(ADMIN_APK.length))
      const versionName = request.headers.get('x-version-name') ?? ''
      if (request.method !== 'PUT') return status(405)
      if (!Number.isInteger(versionCode) || versionCode < 1 || versionName === '') return status(400)
      const notes = notesOf(request)
      if (notes === undefined) return status(400)
      const result = await apks.publish(versionCode, versionName, notes, request.body)
      if (result === 'stale') return status(409)
      return status(result === 'too-large' ? 413 : 204)
    },
    async desktop(request, rest) {
      const version = rest.slice(ADMIN_DESKTOP.length)
      const platform = request.headers.get('x-platform') ?? ''
      const signature = request.headers.get('x-signature') ?? ''
      if (request.method !== 'PUT') return status(405)
      if (!DESKTOP_VERSION.test(version) || !isDesktopPlatform(platform) || !DESKTOP_SIGNATURE.test(signature)) return status(400)
      const notes = notesOf(request)
      if (notes === undefined) return status(400)
      const result = await desktops.publish({ version, platform, signature, notes }, request.body)
      if (result === 'stale') return status(409)
      return status(result === 'too-large' ? 413 : 204)
    },
    async publicFile(rest) {
      const key = safeKey(rest.slice(PUBLIC_FILES.length))
      if (key === undefined) return status(400)
      const served = await files.serve(key)
      served.headers.set('cache-control', PUBLIC_FILE_CACHE)
      return served
    },
  }
}
