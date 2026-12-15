import { isAbsolute, join } from 'node:path'

export interface Dialect {
  kind: 'postgres' | 'sqlite'
  identity: string
  pragmas: readonly string[]
}

const POSTGRES_URL = /^postgres(ql)?:\/\//i
const SQLITE_URL = /^(sqlite:|file:|:memory:$)/i

const postgres: Dialect = {
  kind: 'postgres',
  identity: 'bigint generated always as identity primary key',
  pragmas: [],
}

const sqlite: Dialect = {
  kind: 'sqlite',
  identity: 'integer primary key autoincrement',
  pragmas: ['PRAGMA journal_mode = WAL', 'PRAGMA foreign_keys = ON', 'PRAGMA busy_timeout = 5000'],
}

export function dialectOf(url: string): Dialect {
  if (POSTGRES_URL.test(url)) return postgres
  if (SQLITE_URL.test(url)) return sqlite
  throw new Error('unsupported database url: expected postgres://, postgresql://, sqlite:, sqlite://, file: or :memory:')
}

export interface SqliteTarget {
  filename: string
  file: string | undefined
}

export function sqliteTarget(url: string, home: string): SqliteTarget {
  const rest = url.replace(/^(sqlite|file):\/\//i, '').replace(/^(sqlite|file):/i, '')
  if (rest === ':memory:') return { filename: ':memory:', file: undefined }
  const [path = '', query] = rest.split('?')
  const file = isAbsolute(path) ? path : join(home, path)
  return { filename: query === undefined ? file : `${file}?${query}`, file }
}
