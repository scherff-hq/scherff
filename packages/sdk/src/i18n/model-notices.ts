type ModelNotice = 'connection_model_required' | 'model_unavailable' | 'model_not_changed'

export const modelNoticesEn: Record<ModelNotice, string> = {
  connection_model_required: 'Pick a model of this connection first',
  model_unavailable: 'This account cannot use {model} right now. The session stays on its model.',
  model_not_changed: 'The model could not be changed. Try again when the session is idle, or type /model in the terminal.',
}

export const modelNoticesTr: Record<ModelNotice, string> = {
  connection_model_required: 'Önce bu bağlantının bir modelini seç',
  model_unavailable: 'Bu hesap şu anda {model} kullanamıyor. Oturum kendi modelinde kaldı.',
  model_not_changed: 'Model değiştirilemedi. Oturum boştayken yeniden dene ya da terminale /model yaz.',
}
