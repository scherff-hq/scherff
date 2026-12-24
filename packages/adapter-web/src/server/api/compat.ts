import type { CoreEvent, Message } from '@scherff/sdk'
import { API_HEADER, API_QUERY, DASHBOARD_PATCH_API, MISSED_EVENTS_API, READ_TICK_API } from '@scherff/client/schemas'

function versionOf(raw: string | null): number {
  return raw !== null && /^\d{1,4}$/.test(raw) ? Number(raw) : 1
}

export function apiOfRequest(request: Request): number {
  return versionOf(request.headers.get(API_HEADER))
}

export function apiOfUrl(url: URL): number {
  return versionOf(url.searchParams.get(API_QUERY))
}

export function understandsRead(api: number): boolean {
  return api >= READ_TICK_API
}

export function understandsMissed(api: number): boolean {
  return api >= MISSED_EVENTS_API
}

export function understandsPatches(api: number): boolean {
  return api >= DASHBOARD_PATCH_API
}

export function hasRead(event: CoreEvent): boolean {
  return (event.type === 'message.created' || event.type === 'message.updated') && event.message.delivery === 'read'
}

function forApi(api: number, message: Message): Message {
  return understandsRead(api) || message.delivery !== 'read' ? message : { ...message, delivery: 'delivered' }
}

export function forApiAll(api: number, messages: Message[]): Message[] {
  return understandsRead(api) ? messages : messages.map((message) => forApi(api, message))
}

export function eventForApi(api: number, event: CoreEvent): CoreEvent {
  if (understandsRead(api) || !hasRead(event)) return event
  if (event.type === 'message.created' || event.type === 'message.updated') return { ...event, message: forApi(api, event.message) }
  return event
}
