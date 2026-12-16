import { tokens } from '../theme/tokens'

export function avatarColors(avatar: string): readonly [string, string] {
  return tokens.avatar[Number(avatar.slice(-1))] ?? ['#ff885e', '#ff516a']
}
