export const SECRET_SCAN_MAX_BYTES = 1_048_576

export const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{82}\b/,
  /\bglpat-[A-Za-z0-9_-]{20}\b/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\b[sr]k_live_[A-Za-z0-9]{24,}\b/,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
]

export function hasSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text))
}
