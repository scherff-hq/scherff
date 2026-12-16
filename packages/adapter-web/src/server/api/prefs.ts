import {
  folderArrangeRequestSchema,
  folderCreateRequestSchema,
  folderRemoveRequestSchema,
  folderUpdateRequestSchema,
  prefsPatchSchema,
} from '@scherff/client/schemas'
import type { ClientState } from './client-state'
import { badRequest, fail, readJson } from './http'
import type { Route } from './routes'

export function prefsRoutes(state: ClientState): Route[] {
  return [
    { method: 'GET', path: 'api/prefs', handle: async () => Response.json(await state.prefs()) },
    {
      method: 'POST',
      path: 'api/prefs',
      async handle({ request }) {
        const body = await readJson(request, prefsPatchSchema)
        return body instanceof Response ? body : Response.json(await state.setPrefs(body))
      },
    },
    ...folderRoutes(state),
  ]
}

function folderRoutes(state: ClientState): Route[] {
  return [
    { method: 'GET', path: 'api/folders', handle: async () => Response.json(await state.folders()) },
    {
      method: 'POST',
      path: 'api/folders/create',
      async handle({ request }) {
        const body = await readJson(request, folderCreateRequestSchema)
        if (body instanceof Response) return body
        const folder = await state.createFolder(body.name, body.parentId)
        return folder === undefined ? fail(404, { code: 'bad_request' }) : Response.json({ folder })
      },
    },
    {
      method: 'POST',
      path: 'api/folders/update',
      async handle({ request }) {
        const body = await readJson(request, folderUpdateRequestSchema)
        if (body instanceof Response) return body
        const { id, ...patch } = body
        const result = await state.updateFolder(id, patch)
        if (result.ok) return Response.json({ folder: result.folder })
        return result.code === 'cycle' ? badRequest() : fail(404, { code: 'bad_request' })
      },
    },
    {
      method: 'POST',
      path: 'api/folders/remove',
      async handle({ request }) {
        const body = await readJson(request, folderRemoveRequestSchema)
        if (body instanceof Response) return body
        return (await state.removeFolder(body.id)) ? Response.json({}) : fail(404, { code: 'bad_request' })
      },
    },
    {
      method: 'POST',
      path: 'api/folders/arrange',
      async handle({ request }) {
        const body = await readJson(request, folderArrangeRequestSchema)
        if (body instanceof Response) return body
        const result = await state.arrange(body)
        if (result === 'ok') return Response.json({})
        return result === 'cycle' ? badRequest() : fail(404, { code: 'bad_request' })
      },
    },
  ]
}
