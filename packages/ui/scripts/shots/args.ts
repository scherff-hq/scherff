export interface ShotArgs {
  base: string
  out: string
  widths: number[]
  landscape: boolean
  font: number
  login: string | undefined
  home: string | undefined
  control: string
  only: string[]
}

export function flag(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(`--${name}`)
  return at < 0 ? undefined : argv[at + 1]
}

export function parseShotArgs(argv: string[]): ShotArgs {
  const base = flag(argv, 'base')
  const out = flag(argv, 'out')
  if (base === undefined || out === undefined)
    throw new Error(
      'usage: shots.ts --base <url> --out <dir> [--widths 1440,1024,390,360,320] [--landscape] [--font 2] [--login <link> | --home <dir>] [--control <url>] [--only a,b]',
    )
  return {
    base: base.replace(/\/$/, ''),
    out,
    widths: (flag(argv, 'widths') ?? '1440,1024,390,360,320').split(',').map(Number),
    landscape: argv.includes('--landscape'),
    font: Number(flag(argv, 'font') ?? '1'),
    login: flag(argv, 'login'),
    home: flag(argv, 'home'),
    control: flag(argv, 'control') ?? 'http://127.0.0.1:17789',
    only: (flag(argv, 'only') ?? '').split(',').filter((item) => item !== ''),
  }
}
