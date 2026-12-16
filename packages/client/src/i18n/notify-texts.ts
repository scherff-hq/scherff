export const NOTIFY_KEYS = [
  'notify.title',
  'notify.open',
  'notify.empty',
  'notify.urgent',
  'notify.count',
  'notify.on',
  'notify.off',
  'notify.turn_on',
  'notify.turn_off',
  'notify.hint',
  'notify.dismiss',
  'notify.read_all',
] as const

type NotifyKey = (typeof NOTIFY_KEYS)[number]

export const notifyEn: Record<NotifyKey, string> = {
  'notify.title': 'Notifications',
  'notify.open': 'Open notifications',
  'notify.empty': 'No new notifications',
  'notify.urgent': 'Needs your action',
  'notify.count': '{count} new',
  'notify.on': 'On',
  'notify.off': 'Off',
  'notify.turn_on': 'Turn notifications on',
  'notify.turn_off': 'Turn notifications off',
  'notify.hint': 'When off, new messages still appear in the list but nothing alerts you.',
  'notify.dismiss': 'Close notifications',
  'notify.read_all': 'Mark all as read',
}

export const notifyTr: Record<NotifyKey, string> = {
  'notify.title': 'Bildirimler',
  'notify.open': 'Bildirimleri aç',
  'notify.empty': 'Yeni bildirim yok',
  'notify.urgent': 'İşlem bekliyor',
  'notify.count': '{count} yeni',
  'notify.on': 'Açık',
  'notify.off': 'Kapalı',
  'notify.turn_on': 'Bildirimleri aç',
  'notify.turn_off': 'Bildirimleri kapat',
  'notify.hint': 'Kapalıyken yeni mesajlar listede görünür ama sizi uyarmaz.',
  'notify.dismiss': 'Bildirimleri kapat',
  'notify.read_all': 'Tümünü okundu yap',
}
