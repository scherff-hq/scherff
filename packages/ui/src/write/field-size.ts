import type { TextStyle } from 'react-native'
import { useFieldGrowth, useInputLimit } from './input'
import type { Growing } from './input'

export function useFieldSize(): { style: TextStyle; props: { rows?: number }; onContentSizeChange: Growing['onContentSizeChange'] } {
  const limit = useInputLimit()
  const growth = useFieldGrowth()
  return { style: { maxHeight: limit, ...growth.fieldStyle }, props: growth.fieldProps ?? {}, onContentSizeChange: growth.onContentSizeChange }
}
