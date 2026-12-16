export function isAway(): boolean {
  return document.hidden || !document.hasFocus()
}
