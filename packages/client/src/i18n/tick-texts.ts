export const TICK_KEYS = [
  'list.tick_stored',
  'list.tick_read',
  'list.tick_delivered',
  'chat.tick_sending',
  'chat.tick_stored',
  'chat.tick_read',
  'chat.tick_delivered',
] as const

type TickKey = (typeof TICK_KEYS)[number]

export const tickEn: Record<TickKey, string> = {
  'list.tick_stored': 'Saved',
  'list.tick_read': 'Read',
  'list.tick_delivered': 'Delivered',
  'chat.tick_sending': 'Sending',
  'chat.tick_stored': 'Saved, not delivered to the session yet',
  'chat.tick_read': 'Read, the session started answering',
  'chat.tick_delivered': 'Delivered to the session',
}

export const tickTr: Record<TickKey, string> = {
  'list.tick_stored': 'Kaydedildi',
  'list.tick_read': 'Okundu',
  'list.tick_delivered': 'İletildi',
  'chat.tick_sending': 'Gönderiliyor',
  'chat.tick_stored': 'Kaydedildi, oturuma henüz iletilmedi',
  'chat.tick_read': 'Okundu, oturum cevaplamaya başladı',
  'chat.tick_delivered': 'Oturuma iletildi',
}
