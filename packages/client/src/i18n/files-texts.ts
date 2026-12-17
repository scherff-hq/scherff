export const FILE_KEYS = [
  'files.open',
  'files.save',
  'files.share',
  'files.saved',
  'files.cancel',
  'files.close_player',
  'files.play',
  'files.pause',
  'files.mute',
  'files.unmute',
  'files.fullscreen',
  'files.seek',
  'files.progress',
  'files.failed',
] as const

type FileKey = (typeof FILE_KEYS)[number]

export const filesEn: Record<FileKey, string> = {
  'files.open': 'Open',
  'files.save': 'Save to Downloads',
  'files.share': 'Share',
  'files.saved': 'Saved to Downloads',
  'files.cancel': 'Cancel download',
  'files.close_player': 'Close player',
  'files.play': 'Play',
  'files.pause': 'Pause',
  'files.mute': 'Mute',
  'files.unmute': 'Unmute',
  'files.fullscreen': 'Full screen',
  'files.seek': 'Seek',
  'files.progress': '{done} of {total}',
  'files.failed': 'The file could not be opened',
}

export const filesTr: Record<FileKey, string> = {
  'files.open': 'Aç',
  'files.save': 'İndirilenlere kaydet',
  'files.share': 'Paylaş',
  'files.saved': 'İndirilenlere kaydedildi',
  'files.cancel': 'İndirmeyi iptal et',
  'files.close_player': 'Oynatıcıyı kapat',
  'files.play': 'Oynat',
  'files.pause': 'Duraklat',
  'files.mute': 'Sesi kapat',
  'files.unmute': 'Sesi aç',
  'files.fullscreen': 'Tam ekran',
  'files.seek': 'Konum',
  'files.progress': '{done} / {total}',
  'files.failed': 'Dosya açılamadı',
}
