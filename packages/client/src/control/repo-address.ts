const REPO_PART = /^(?![-.])[A-Za-z0-9._-]+$/
const GITHUB_ADDRESS = /^(?:git@github\.com:|https:\/\/github\.com\/)([^/]+)\/([^/]+)$/

export function githubRepoName(address: string): string | undefined {
  const match = GITHUB_ADDRESS.exec(address)
  if (match === null) return undefined
  const name = (match[2] ?? '').replace(/\.git$/, '')
  return REPO_PART.test(match[1] ?? '') && REPO_PART.test(name) ? name : undefined
}

function normalize(url: string): string {
  const trimmed = url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  const web = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?(\/.*)?$/i.exec(trimmed)
  if (web !== null) return `${(web[1] ?? '').toLowerCase()}${web[2] ?? ''}`
  const scp = /^(?:[^@/]+@)?([^/:]+):(.+)$/.exec(trimmed)
  return scp === null ? trimmed : `${(scp[1] ?? '').toLowerCase()}/${(scp[2] ?? '').replace(/^\/+/, '')}`
}

export function sameRemote(a: string, b: string): boolean {
  return normalize(a) === normalize(b)
}
