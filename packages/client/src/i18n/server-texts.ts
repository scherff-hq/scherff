export const SERVER_KEYS = [
  'server.choice',
  'server.group',
  'server.connection',
  'server.paid',
  'server.no_models',
  'server.change_model',
  'server.move',
  'server.move_start',
  'server.stop',
  'server.close',
  'server.close_confirm',
  'server.close_confirm_busy',
] as const

export type ServerKey = (typeof SERVER_KEYS)[number]

export const serverEn: Record<ServerKey, string> = {
  'server.choice': 'Server',
  'server.group': 'Server chats',
  'server.connection': 'Connection',
  'server.paid': 'Answers use the API key of this connection, the cost is charged to that account',
  'server.no_models': 'No models could be read for this connection yet, so a chat cannot start with it',
  'server.change_model': 'Change model',
  'server.move': 'Move to a computer',
  'server.move_start': 'Move',
  'server.stop': 'Stop answering',
  'server.close': 'Close chat',
  'server.close_confirm': 'Close the chat?',
  'server.close_confirm_busy': 'The chat is still answering. Close it anyway?',
}

export const serverTr: Record<ServerKey, string> = {
  'server.choice': 'Sunucu',
  'server.group': 'Sunucu sohbetleri',
  'server.connection': 'Bağlantı',
  'server.paid': 'Yanıtlar bu bağlantının API anahtarıyla üretilir, harcama o hesaptan düşer',
  'server.no_models': 'Bu bağlantının modelleri henüz okunamadı, bu yüzden bununla sohbet başlatılamaz',
  'server.change_model': 'Modeli değiştir',
  'server.move': 'Bilgisayara taşı',
  'server.move_start': 'Taşı',
  'server.stop': 'Yanıtı durdur',
  'server.close': 'Sohbeti kapat',
  'server.close_confirm': 'Sohbet kapatılsın mı?',
  'server.close_confirm_busy': 'Sohbet hâlâ yanıt veriyor. Yine de kapatılsın mı?',
}
