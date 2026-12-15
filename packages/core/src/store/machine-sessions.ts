import { flag, num, optNum, optStr } from './db'
import type { Db } from './db'

export interface StoredSession {
  sessionId: string
  machineId: string
  cwd: string
  branch?: string | undefined
  remote?: string | undefined
  at?: number | undefined
  handedOff: boolean
  account?: string | undefined
}

export interface MachineSessionRepo {
  list(): Promise<StoredSession[]>
  save(entry: StoredSession): Promise<void>
}

interface Raw {
  session_id: string
  machine_id: string
  cwd: string
  branch: string | null
  remote: string | null
  at: unknown
  handed_off: unknown
  account: string | null
}

function toStored(r: Raw): StoredSession {
  const at = optNum(r.at)
  const branch = optStr(r.branch)
  const remote = optStr(r.remote)
  const account = optStr(r.account)
  return {
    sessionId: r.session_id,
    machineId: r.machine_id,
    cwd: r.cwd,
    handedOff: flag(num(r.handed_off)),
    ...(branch === undefined ? {} : { branch }),
    ...(remote === undefined ? {} : { remote }),
    ...(at === undefined ? {} : { at }),
    ...(account === undefined ? {} : { account }),
  }
}

export function machineSessionRepo(db: Db): MachineSessionRepo {
  const { sql } = db
  return {
    async list() {
      const rows = await sql<Raw[]>`select * from machine_sessions order by session_id`
      return rows.map(toStored)
    },
    async save(e) {
      await sql`insert into machine_sessions (session_id, machine_id, cwd, branch, remote, at, handed_off, account)
        values (${e.sessionId}, ${e.machineId}, ${e.cwd}, ${e.branch ?? null}, ${e.remote ?? null}, ${e.at ?? null}, ${e.handedOff ? 1 : 0}, ${e.account ?? null})
        on conflict (session_id) do update set machine_id = excluded.machine_id, cwd = excluded.cwd, branch = excluded.branch,
          remote = excluded.remote, at = excluded.at, handed_off = excluded.handed_off, account = excluded.account`
    },
  }
}
