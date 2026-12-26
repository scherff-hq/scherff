import type { JobSnapshot } from '@scherff/protocol'
import type { JobRecord, RemoteJob } from './record'

export interface JobBoard {
  exclusive<T>(work: () => Promise<T>): Promise<T>
  load(key: string): Promise<JobRecord | undefined>
  find(jobId: string): Promise<JobRecord | undefined>
  records(): Promise<JobRecord[]>
  apply(machineId: string, job: JobSnapshot, remote?: RemoteJob): Promise<void>
  discard(key: string): Promise<void>
  knows(machineId: string): Promise<boolean>
}
