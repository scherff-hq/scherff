export const ACCOUNT_MODEL_KEYS = [
  'models.default',
  'models.current',
  'models.level',
  'models.level_low',
  'models.level_medium',
  'models.level_high',
  'models.level_xhigh',
  'models.level_max',
  'models.level_ultra',
  'models.level_hint',
  'models.install_first',
  'models.installing',
  'models.install_failed',
] as const

type AccountModelKey = (typeof ACCOUNT_MODEL_KEYS)[number]

export const accountModelEn: Record<AccountModelKey, string> = {
  'models.default': 'Default',
  'models.current': 'Model: {model}',
  'models.level': 'Thinking level',
  'models.level_low': 'low',
  'models.level_medium': 'medium',
  'models.level_high': 'high',
  'models.level_xhigh': 'very high',
  'models.level_max': 'highest',
  'models.level_ultra': 'ultra',
  'models.level_hint': 'A higher level thinks longer and usually uses more of your quota.',
  'models.install_first': '{provider} is not on {machine} yet. Continue installs it first, then the login opens.',
  'models.installing': 'Installing {provider} on {machine}. The login opens when it is done.',
  'models.install_failed': '{provider} could not be installed. The reason is in the Control conversation.',
}

export const accountModelTr: Record<AccountModelKey, string> = {
  'models.default': 'Varsayılan',
  'models.current': 'Model: {model}',
  'models.level': 'Düşünme seviyesi',
  'models.level_low': 'düşük',
  'models.level_medium': 'orta',
  'models.level_high': 'yüksek',
  'models.level_xhigh': 'çok yüksek',
  'models.level_max': 'en yüksek',
  'models.level_ultra': 'ultra',
  'models.level_hint': 'Seviye yükseldikçe daha uzun düşünür, genelde kotandan daha çok gider.',
  'models.install_first': '{provider} henüz {machine} makinesinde yok. Devam dersen önce kurulur, sonra giriş açılır.',
  'models.installing': '{provider}, {machine} makinesine kuruluyor. Bitince giriş açılır.',
  'models.install_failed': '{provider} kurulamadı. Nedeni Santral sohbetinde yazıyor.',
}
