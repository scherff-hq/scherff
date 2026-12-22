export const GUARD_KEYS = [
  'guard.auto',
  'guard.jev',
  'guard.ask',
  'guard.key',
  'guard.save',
  'guard.key_saved',
  'guard.remove',
  'guard.remove_confirm',
  'guard.about_auto',
  'guard.about_jev',
  'guard.about_both',
  'guard.about_block',
  'guard.privacy',
] as const

type GuardKey = (typeof GUARD_KEYS)[number]

export const guardEn: Record<GuardKey, string> = {
  'guard.auto': 'Automatic mode',
  'guard.jev': 'Jev',
  'guard.ask': 'Ask me about the rest',
  'guard.key': 'TypeSafe (Jev) key',
  'guard.save': 'Check and turn on',
  'guard.key_saved': 'The Jev key is saved on the hub.',
  'guard.remove': 'Delete Jev key',
  'guard.remove_confirm': 'Delete the Jev key? Jev stops on every connection.',
  'guard.about_auto':
    'The model of the session looks at each terminal command that needs permission. Commands it finds safe run without asking you, the rest are asked. It can be wrong, and each check uses this connection.',
  'guard.about_jev':
    'Jev looks at each terminal command that needs permission. Commands it finds safe run without asking you, the rest are asked. It can be wrong.',
  'guard.about_both':
    'A terminal command runs without asking you only when both the model of the session and Jev find it safe. The rest are asked. They can be wrong.',
  'guard.about_block':
    'Terminal commands that are not found safe are blocked without asking you, also deleting and git push. When a check gives no answer you are still asked.',
  'guard.privacy': 'The text of the command and the folder path are sent to TypeSafe. Checks are charged to your TypeSafe account.',
}

export const guardTr: Record<GuardKey, string> = {
  'guard.auto': 'Otomatik mod',
  'guard.jev': 'Jev',
  'guard.ask': 'Geçemeyenleri bana sor',
  'guard.key': 'TypeSafe (Jev) anahtarı',
  'guard.save': 'Dene ve aç',
  'guard.key_saved': "Jev anahtarı hub'da kayıtlı.",
  'guard.remove': 'Jev anahtarını sil',
  'guard.remove_confirm': 'Jev anahtarı silinsin mi? Jev bütün bağlantılarda durur.',
  'guard.about_auto':
    'İzin isteyen her terminal komutuna oturumdaki model bakar. Güvenli bulduğu komut sana sorulmadan çalışır, diğerleri sana sorulur. Yanılabilir; her denetim bu bağlantının kullanımından düşer.',
  'guard.about_jev': 'İzin isteyen her terminal komutuna Jev bakar. Güvenli bulduğu komut sana sorulmadan çalışır, diğerleri sana sorulur. Yanılabilir.',
  'guard.about_both': 'Bir terminal komutu ancak hem oturumdaki model hem Jev güvenli bulursa sana sorulmadan çalışır. Diğerleri sana sorulur. Yanılabilirler.',
  'guard.about_block':
    'Güvenli bulunmayan terminal komutları sana sorulmadan engellenir; silme ve git push da buna girer. Denetimden cevap gelmezse yine sana sorulur.',
  'guard.privacy': "Komutun metni ve klasör yolu TypeSafe'e gönderilir. Denetim ücreti TypeSafe hesabından düşer.",
}
