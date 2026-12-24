export const OWN_AGENT_KEYS = [
  'own.type',
  'own.section',
  'own.command',
  'own.command_hint',
  'own.secret_name',
  'own.secret_value',
  'own.secrets_hint',
  'own.mode',
  'own.mode_missing',
  'own.remove',
  'own.remove_confirm',
] as const

export type OwnAgentKey = (typeof OWN_AGENT_KEYS)[number]

export const ownAgentEn: Record<OwnAgentKey, string> = {
  'own.type': 'My own agent (ACP)',
  'own.section': 'My own agents',
  'own.command': 'Command',
  'own.command_hint': 'The command that starts the agent in ACP mode, for example: gemini --acp. It runs on that machine with your rights.',
  'own.secret_name': 'Secret name (optional)',
  'own.secret_value': 'Secret value',
  'own.secrets_hint': 'Secrets are given to the agent as environment variables. They stay on that machine and are not shown again.',
  'own.mode': 'Permission mode',
  'own.mode_missing': 'Choose how this agent asks for permission. No session can start with it before that.',
  'own.remove': 'Remove agent',
  'own.remove_confirm': 'Remove {name} from {machine}? Its secrets are deleted from that machine.',
}

export const ownAgentTr: Record<OwnAgentKey, string> = {
  'own.type': 'Kendi ajanım (ACP)',
  'own.section': 'Kendi ajanlarım',
  'own.command': 'Komut',
  'own.command_hint': 'Ajanı ACP kipinde açan komut, örneğin: gemini --acp. O makinede senin yetkilerinle çalışır.',
  'own.secret_name': 'Gizli değerin adı (isteğe bağlı)',
  'own.secret_value': 'Gizli değer',
  'own.secrets_hint': 'Gizli değerler ajana ortam değişkeni olarak verilir. O makinede kalır ve bir daha gösterilmez.',
  'own.mode': 'İzin kipi',
  'own.mode_missing': 'Bu ajanın nasıl izin isteyeceğini seç. Seçmeden onunla oturum açılamaz.',
  'own.remove': 'Ajanı kaldır',
  'own.remove_confirm': '{name}, {machine} makinesinden kaldırılsın mı? Gizli değerleri o makineden silinir.',
}
