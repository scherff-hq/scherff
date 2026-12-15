import { SQL } from 'bun'
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { dialectOf, sqliteTarget } from './dialect'
import type { Dialect } from './dialect'

export interface Db {
  sql: SQL
  dialect: Dialect
  file: string | undefined
}

export async function openDb(url: string, home: string): Promise<Db> {
  const dialect = dialectOf(url)
  if (dialect.kind === 'postgres') return { sql: new SQL(url), dialect, file: undefined }
  const target = sqliteTarget(url, home)
  if (target.file !== undefined) {
    mkdirSync(dirname(target.file), { recursive: true, mode: 0o700 })
    closeSync(openSync(target.file, 'a', 0o600))
  }
  const sql = new SQL({ adapter: 'sqlite', filename: target.filename })
  for (const pragma of dialect.pragmas) await sql.unsafe(pragma)
  return { sql, dialect, file: target.file }
}

export function protectFiles(db: Db): void {
  if (db.file === undefined) return
  for (const path of [db.file, `${db.file}-wal`, `${db.file}-shm`]) {
    if (existsSync(path)) chmodSync(path, 0o600)
  }
}

export function num(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint' || typeof value === 'string') return Number(value)
  throw new Error('expected a number column')
}

export function optNum(value: unknown): number | undefined {
  return value === null || value === undefined ? undefined : num(value)
}

export function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function flag(value: unknown): boolean {
  return num(value) !== 0
}

export function omitUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}
