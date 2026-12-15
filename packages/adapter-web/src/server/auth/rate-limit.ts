const MINUTE = 60_000

export interface RateLimit {
  attempt(ip: string): (() => void) | undefined
  retryAfterSeconds(ip: string): number
}

export interface RateLimitOptions {
  now?: () => number
  perIp?: number
  perIpWindowMs?: number
  overall?: number
  overallWindowMs?: number
}

interface Attempt {
  ip: string
  at: number
}

export function createRateLimit(options: RateLimitOptions = {}): RateLimit {
  const now = options.now ?? Date.now
  const perIp = options.perIp ?? 5
  const perIpWindow = options.perIpWindowMs ?? 15 * MINUTE
  const overall = options.overall ?? 50
  const overallWindow = options.overallWindowMs ?? 60 * MINUTE
  let attempts: Attempt[] = []

  return {
    retryAfterSeconds(ip) {
      const time = now()
      const inOverall = attempts.filter((entry) => time - entry.at < overallWindow)
      const inIp = attempts.filter((entry) => entry.ip === ip && time - entry.at < perIpWindow)
      const frees: number[] = [time]
      if (inOverall.length >= overall) frees.push((inOverall[0]?.at ?? time) + overallWindow)
      if (inIp.length >= perIp) frees.push((inIp[0]?.at ?? time) + perIpWindow)
      return Math.max(1, Math.ceil((Math.max(...frees) - time) / 1000))
    },
    attempt(ip) {
      const time = now()
      attempts = attempts.filter((entry) => time - entry.at < Math.max(perIpWindow, overallWindow))
      const inOverall = attempts.filter((entry) => time - entry.at < overallWindow).length
      const inIp = attempts.filter((entry) => entry.ip === ip && time - entry.at < perIpWindow).length
      if (inOverall >= overall || inIp >= perIp) return undefined
      const entry: Attempt = { ip, at: time }
      attempts.push(entry)
      return () => {
        attempts = attempts.filter((other) => other !== entry)
      }
    },
  }
}
