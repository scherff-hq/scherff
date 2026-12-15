const LINE_PX = 16

export interface WheelInput {
  deltaX: number
  deltaY: number
  deltaMode: number
  ctrlKey: boolean
  page: number
}

export function wheelStep(input: WheelInput): number | undefined {
  if (input.ctrlKey || Math.abs(input.deltaX) > Math.abs(input.deltaY) || input.deltaY === 0) return undefined
  if (input.deltaMode === 1) return -input.deltaY * LINE_PX
  if (input.deltaMode === 2) return -input.deltaY * input.page
  return -input.deltaY
}
