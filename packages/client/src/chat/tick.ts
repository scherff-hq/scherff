export type DeliveryTick = 'stored' | 'delivered' | 'read'

export function tickOf(delivery: string | undefined): DeliveryTick | undefined {
  if (delivery === undefined) return undefined
  return delivery === 'stored' || delivery === 'read' ? delivery : 'delivered'
}
