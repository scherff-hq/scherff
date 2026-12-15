import { sameRemote } from '@scherff/protocol'
import type { MachineFavorite } from '@scherff/protocol'

function trimSlash(path: string): string {
  return path.replace(/(?<=.)\/+$/, '')
}

export function inside(path: string, root: string): boolean {
  const p = trimSlash(path)
  const r = trimSlash(root)
  return p === r || p.startsWith(r.endsWith('/') ? r : `${r}/`)
}

export function favoriteRepoAt(favorites: MachineFavorite[], cwd: string): string | undefined {
  return favorites.find((f) => f.repo !== undefined && inside(cwd, f.path))?.repo
}

export function claims(favorites: MachineFavorite[], remote: string): boolean {
  return favorites.some((f) => f.repo !== undefined && sameRemote(f.repo, remote))
}
