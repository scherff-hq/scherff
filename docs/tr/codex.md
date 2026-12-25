# Codex

OpenAI Codex, Claude Code ve Gemini'nin yanında agent'ın içine yerleşiktir. Scherff onu resmî `@agentclientprotocol/codex-acp` bağdaştırıcısıyla çalıştırır; bağdaştırıcı da OpenAI'ın kendi `codex` programını başlatır.

## Kurulum

1. Santral'i, sonra Hesaplar'ı ve Hesap ekle'yi açın, makineyi ve Codex'i seçin. O makinede henüz yoksa Devam önce kurar, sonra girişi açar.
2. "Giriş sayfasını aç"a basın, ChatGPT'ye giriş yapın ve pencerede görünen tek kullanımlık kodu girin. Giriş bitince pencere kapanır. Kod 15 dakika geçerlidir.
3. Bir oturum başlatın ve Codex'i seçin.

Giriş sayfası kod kabul etmiyorsa önce cihaz koduyla girişe izin verin: kişisel hesapta ChatGPT'nin güvenlik ayarlarından, çalışma alanında çalışma alanı izinlerinden.

O makinede agent'ı çalıştıran kullanıcıyla daha önce `codex login` yaptıysanız 2. adım gerekmez: varsayılan hesap aynı `~/.codex` klasörünü kullanır.

## Ne kurulur

Agent, bağdaştırıcıyı ve Codex programını npm'den `~/.scherff/providers/codex` klasörüne indirir (yaklaşık 400 MB). Sürümler ve sağlama toplamları `packages/agent/vendor/codex` içindeki kilit dosyasıyla sabittir ve paket betikleri çalışmaz. Kendi kurduğunuz Codex kullanılmaz ve değiştirilmez. Bir Scherff güncellemesi daha yeni bir kilit dosyası getirirse agent bir sonraki açılışta kendi kopyasını yeniler; indirme başarısız olursa eskisini korur.

## Model

Oturum başlatırken modeli ve ne kadar uzun düşüneceğini seçin. Liste hesabınızdan gelir. "Varsayılan" seçimi Codex'e bırakır: `~/.codex/config.toml` içindeki `model` ya da kendi varsayılanı. Açık bir oturumda, oturum boştayken modeli başlıktaki menüden değiştirin; sohbet kaldığı yerden sürer. Son seçiminiz her hesap için hatırlanır.

Gemini'de de aynı şekilde çalışır.

Claude aboneliği de modellerini ve beş düşünme seviyesini sunar. "Varsayılan" seçimi Claude Code'a bırakır. Açık bir oturumda Scherff, Claude Code'un kendi `/model` menüsünü kullanır ve değişikliği yalnız o oturuma uygular; bilgisayardaki varsayılan değişmez. Değişiklikten sonra Claude konuşmayı bir kez baştan okur; bu yüzden sonraki cevap daha yavaş gelir ve kotanızdan daha çok harcar. Planınız modeli içermiyorsa oturum kendi modelinde kalır ve size söylenir.

## İzinler

Oturumlar Codex'in `read-only` kipinde başlar. Codex dosya okuyabilir ve hiçbir şeyi değiştirmeyen komutları çalıştırabilir. Yazmayı ve ağ erişimini Codex'in kendi korumalı alanı engeller; Codex bu alanın dışında bir şey çalıştırmadan önce size sorar. Onayınızı atlayan kipler kullanılmaz.

Scherff'in kendi araçları (devir, alarm, iş kartı, size dosya gönderme) sormadan çalışır. Sizin eklediğiniz araçlar yine sorar.

Otomatik mod ve Jev denetimleri Codex'in sorularını yanıtlamaz; bu sorular her zaman size gelir.

## Birden çok hesap

Eklenen her hesabın kendi girişini tutan ayrı bir `.codex` klasörü vardır. Konuşmalar (`sessions`, `archived_sessions`), `config.toml`, `AGENTS.md` ve `skills` varsayılan hesapla ortaktır; böylece bir oturum başka bir hesapta sürebilir.

## Ortak hafıza

[Ortak hafıza](shared-memory.md) açıkken `~/.codex/AGENTS.md`, Gemini'nin de kullandığı talimatlara bağlantı olur; böylece Codex aynı hafızayı okur ve yazar. Kendi `AGENTS.md` dosyanız varsa ona dokunulmaz ve Hafıza ekranı bunu söyler.

## Limitler

Panel, Codex'in hesap için bildirdiği limitleri (örneğin beş saatlik ve haftalık) sıfırlanma saatleriyle gösterir.

## Bulunmayanlar

- Canlı terminal, compact, alt ajan listesi ve oturumu başka bir makineye taşıma. Bunlar yalnızca Claude içindir; Codex oturumlarında salt okunur etkinlik görünümü vardır.
- Panelden API anahtarıyla giriş.
