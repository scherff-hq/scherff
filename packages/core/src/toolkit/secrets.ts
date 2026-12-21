import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'

export const TOOLKIT_DIR = 'toolkit'
export const SECRETS_FILE = 'secrets.json'

const valueMap = z.record(z.string(), z.string())
const fileSchema = z.object({ version: z.literal(1), entries: z.record(z.string(), z.object({ headers: valueMap, env: valueMap })) })

export type SecretField = 'header' | 'env'

export interface EntrySecrets {
  headers: Record<string, string>
  env: Record<string, string>
}

export interface ToolkitSecrets {
  get(id: string): Promise<EntrySecrets>
  names(id: string): Promise<string[]>
  set(id: string, field: SecretField, name: string, value: string): Promise<void>
  replace(id: string, secrets: EntrySecrets): Promise<void>
  keep(id: string, field: SecretField, names: string[]): Promise<void>
  remove(id: string): Promise<void>
}

const empty = (): EntrySecrets => ({ headers: {}, env: {} })

const slot = (field: SecretField): 'headers' | 'env' => (field === 'header' ? 'headers' : 'env')

async function readEntries(file: string): Promise<Record<string, EntrySecrets>> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
  return fileSchema.parse(JSON.parse(text)).entries
}

async function writeEntries(file: string, entries: Record<string, EntrySecrets>): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${String(process.pid)}.${crypto.randomUUID()}.tmp`
  try {
    await writeFile(temp, JSON.stringify({ version: 1, entries }), { mode: 0o600 })
    await chmod(temp, 0o600)
    await rename(temp, file)
  } catch (e) {
    await rm(temp, { force: true })
    throw e
  }
}

function without(map: Record<string, string>, drop: (name: string) => boolean): Record<string, string> {
  return Object.fromEntries(Object.entries(map).filter(([name]) => !drop(name)))
}

function withValue(current: EntrySecrets, field: SecretField, name: string, value: string): EntrySecrets {
  const key = slot(field)
  return { ...current, [key]: { ...without(current[key], (other) => other === name), ...(value === '' ? {} : { [name]: value }) } }
}

export function createToolkitSecrets(home: string): ToolkitSecrets {
  return createSecretsFile(join(home, TOOLKIT_DIR, SECRETS_FILE))
}

export function createSecretsFile(file: string): ToolkitSecrets {
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work)
    queue = run.catch(() => undefined)
    return run
  }
  const change = (id: string, edit: (current: EntrySecrets) => EntrySecrets | undefined): Promise<void> =>
    serial(async () => {
      const { [id]: current, ...others } = await readEntries(file)
      const next = edit(current ?? empty())
      await writeEntries(file, next === undefined ? others : { ...others, [id]: next })
    })
  return {
    get: (id) => serial(async () => (await readEntries(file))[id] ?? empty()),
    names: (id) =>
      serial(async () => {
        const found = (await readEntries(file))[id] ?? empty()
        return [...Object.keys(found.headers), ...Object.keys(found.env)]
      }),
    set: (id, field, name, value) => change(id, (current) => withValue(current, field, name, value)),
    replace: (id, secrets) => change(id, () => secrets),
    keep: (id, field, names) => change(id, (current) => ({ ...current, [slot(field)]: without(current[slot(field)], (name) => !names.includes(name)) })),
    remove: (id) => change(id, () => undefined),
  }
}
