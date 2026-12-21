[English](../security.md)

# Güvenlik modeli

Scherff, giriş yapan kişiye makinelerinizde kodlama ajanları, dolayısıyla komutlar çalıştırma gücü verir. Hub'a, bağlı her makineye kabuk erişimi olan bir sunucu gibi davranın ve ona göre koruyun. Bu sayfa neyin nasıl korunduğunu, hub'ın neyi görüp neyi yapabildiğini ve neyin korunmadığını anlatır. Bir açık bildirmek için [../../SECURITY.md](../../SECURITY.md) dosyasına bakın (İngilizce).

## Kime güvenilir

Tek bir sahip vardır. Başka kullanıcı, rol ya da paylaşım yoktur. Panele giriş yapabilen ya da eşlenmiş bir telefona veya masaüstü uygulamasına sahip olan herkes sahibin yapabildiği her şeyi yapabilir: her konuşmayı okur, oturumlara mesaj ve tuş vuruşu gönderir, agent'ın izin verdiği klasörlerde oturum başlatır, dosya gönderir ve alır. Eşlenmiş bir cihazın yapamadığı tek şey yeni eşleme bağlantısı oluşturmaktır.

## Hub neyi görür ve neyi yapabilir

- Her konuşmayı saklar: mesajlarınızı, ajanın yanıtlarını, araç çıktısını, sizin gönderdiğiniz ya da oturumun ürettiği dosyaları ve terminal ekran görüntülerini. Konuşma kayıtları ve dosyalar saklama süresi boyunca durur (`retention`, varsayılan 60 gün; olaylar 7). Veri diskte şifrelenmez; diski ve yedeklerinizi koruyun.
- Claude oturumlarının canlı terminalini ve diğer ajanların etkinlik görünümünü görür.
- Her agent'a, o agent'ın açtığı bağlantı üzerinden komut gönderebilir: oturum başlatma, sürdürme ve durdurma, terminale yazma, izin isteklerini yanıtlama, agent'ın gelen kutusu klasörüne dosya koyma, bir oturumun sunduğu dosyaları alma ve `reposDir` altına depo klonlama. Yol vererek rastgele dosya okuyamaz, ama denetlediği bir oturum okuyabilir. Dolayısıyla ele geçirilmiş bir hub, bağlı her makinenin, agent'ı çalıştıran kullanıcının yetkileriyle ele geçirilmesi demektir.
- Model API anahtarı ve sağlayıcı kimlik bilgisi saklamaz; girişler her makinede kalır. Araç takımı bunun istisnasıdır: üçüncü taraf MCP sunucuları için girdiğiniz başlık ve ortam değişkeni değerleri, makinelerde durmasın diye hub'da `toolkit/secrets.json` dosyasında (kip 600, bir daha gösterilmez, günlüğe yazılmaz) saklanır ([toolkit.md](toolkit.md)). Tek istisna, Claude dışındaki sağlayıcılar için Santral ekranındaki isteğe bağlı girişlerdir: tek kullanımlık kodu sohbete yapıştırırsınız, agent onu yazar ve mesaj silinir; kod günlüğe yazılmaz ve saklanmaz.
- Modeller ekranından eklediğiniz API anahtarı, seçtiğiniz makinelere giderken hub'dan geçer. Hub onu saklamaz ve günlüğe yazmaz. Makinede o bağlantının kendi klasöründe, `~/.scherff/accounts/<id>/.claude.json` dosyasında durur (kip 600, klasör 700); Claude Code bu dosyanın yedeklerini aynı klasörde tutabilir. Bağlantıyı kaldırmak klasörü siler. Anahtara artık ihtiyacınız yoksa onu sağlayıcıda da iptal edin.
- Cihazlarınız ile hub arasında uçtan uca şifreleme yoktur. Trafik yolda TLS ile şifrelenir ve hub onu okuyabilir.

## Bağlantılar ve TLS

- Hub kendisi düz HTTP ve WebSocket konuşur ve `127.0.0.1`'i dinler (Docker yığınında konteyner ağının içine bağlanır ve yayımlanmaz; yalnızca Caddy dışarı açıktır). HTTPS, önündeki bir ters vekilin işidir (Docker yığınında Caddy). 7787, 7788 ya da 7789 portlarını doğrudan yayımlamayın.
- Agent hub'a dışarı doğru bağlanır, bu yüzden makinenin açık portu olması gerekmez. `localhost`, `127.x.x.x` ve `[::1]` dışında `wss://` olmayan bir hub adresini reddeder.
- Agent'ın kendi yardımcıları (Claude kancası, MCP köprüsü) onunla ana klasöründeki yerel bir soket üzerinden konuşur. Kanca gönderileri o klasörde tutulan bir sır taşımalıdır; böylece makinedeki başka programlar ya da başka araçlardan kalan kancalar yok sayılır.
- Sır tutan yapılandırma dosyaları (`hub.json`, `agent.json`) kip 600 olmalıdır; aksi halde programlar başlamayı reddeder. Ana klasörler kip 700 ile oluşturulur.

## Makine token'ları

`bun packages/core/bin/scherff-hub.ts machine add <ad>` rastgele bir token üretir, bir kez gösterir ve yalnızca özetini (hash) saklar. Agent bağlanırken bunu taşıyıcı (bearer) token olarak sunar. Aynı adı yeniden eklemek token'ı değiştirir, `machine revoke <id>` (aynı betik) makinenin bağını keser. Çalınan bir token, birinin o makine olarak bağlanmasına (sahte oturumlar duyurmasına, ona ait komutları almasına) izin verir; sahip olarak değil. Onu kabuk geçmişinden uzak tutun: kılavuzlardaki gibi kurucunun sorusuna yapıştırın ya da betiklerde `read -rs SCHERFF_TOKEN` kullanın.

Araç takımıyla her makine ayrıca ayrı bir proxy token'ı taşır. Agent'ın `credential` dosyasında ve hub'ın MCP proxy'sine işaret eden sağlayıcı yapılandırma dosyalarında, kip 600 ile durur. Yalnızca hub'daki `/agent/mcp/<id>` yolunu açar; çalınırsa biri listelediğiniz uzak MCP sunucularını hub üzerinden kullanabilir, başka bir şey yapamaz. İptal edilebilir: Araç takımı ekranındaki "Erişim anahtarını yenile" onu değiştirir, makineyi iptal etmek kaldırır ([toolkit.md](toolkit.md)).

## Panele giriş

- Sahip parolası en az 12 karakterdir ve argon2id özeti olarak saklanır. Değiştirmek tüm panel oturumlarını kapatır.
- Giriş bağlantısı tek kullanımlıktır, 10 dakika geçerlidir ve özet olarak saklanır. Hub makinesinde `bun packages/adapter-web/bin/scherff-web.ts login-link` ile (Docker'da `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link`) oluşturulur; güven kökünün hub'a kabuk erişimi olmasının nedeni budur.
- Tek adresten beş başarısız giriş o adresi 15 dakika engeller; bir saatte 50 başarısız giriş, eski başarısızlıklar eskiyene kadar tüm adresleri engeller.
- Oturum, bir `HttpOnly`, `SameSite=Strict` çerezindeki rastgele bir kimliktir (özet olarak saklanır); HTTPS üzerinde `Secure`'dür ve son kullanımdan itibaren 30 gün geçerlidir. Her yazma isteği ve her WebSocket yükseltmesi `Origin` olarak ayarlı `publicOrigin` değerini taşımalıdır; bu, siteler arası istekleri engeller.

## Telefon ve masaüstü uygulamasını eşleme

Eşleme kodu Santral, Cihazlar, Cihaz bağla yolundan (ya da `bun packages/adapter-web/bin/scherff-web.ts pair-link` komutundan) gelir. Tek kullanımlık, 10 dakikalık bir sırdır; özet olarak saklanır ve bağlantının `#` sonrasındaki kısmına konur, böylece sayfa açılırken sunucu onu hiç görmez. Uygulama onu bir cihaz token'ı ile takas eder (taşıyıcı token; hub yalnızca SHA-256 özetini tutar). Eşleme ucunun kendi hız sınırı vardır. Cihazlar Cihazlar altında listelenir ve tek tek kaldırılabilir; "her yerden çıkış" (`bun packages/adapter-web/bin/scherff-web.ts revoke`) her panel oturumunu ve her cihazı sonlandırır; `deviceIdleDays` (180) boyunca kullanılmayan cihaz çalışmaz olur. Parola değişikliği cihazların oturumunu kapatmaz. Cihaz istekleri asla çerez kullanmaz ve token'ı asla adresten almaz.

Android eşleme sayfası uygulamayı `appId` içinde ayarlı uygulama kimliğiyle açar; böylece başka bir uygulama kodu sahiplenemez.

## Uygulama güncellemeleri

Hub, kendi derlediğiniz ya da kurduğunuz uygulamalara güncelleme sunabilir. Bir güncelleme yüklemek, yalnızca loopback'te dinleyen yönetim portunda (7789; Docker yığınında konteyner ağının içine bağlanır ve yayımlanmaz) yönetici token'ını ister (hub ana klasöründeki `adapters/web/ota/admin-token`, kip 600). Uygulamaların neyi doğruladığı:

- Masaüstü: Tauri, güncellemenin minisign imzasını uygulamaya derlenmiş açık anahtara karşı denetler. Eşleşen özel anahtarı elinde tutan kişi uygulamanın neyi kuracağına karar verir; tek başına bir hub güncelleme itemez. `TAURI_UPDATER_PUBKEY` olmadan yapılan derleme kendini asla güncellemez.
- Android APK: Android yalnızca kurulu uygulamayla aynı anahtarla imzalanmış güncellemeyi kurar. `latest.json` dosyanın SHA-256 değerini listeler.
- Uygulama paketi (JavaScript) güncellemeleri: mobil deponun derlemesindeki bir anahtarla imzalanır; o depoya bakın.

## Üçüncü taraflar

- **Telegram** (açarsanız): bot gönderdiklerini görür ve mesajlar Telegram sunucularında şifresiz durur. Yalnızca ayarlı kullanıcı ve grup kabul edilir. Bkz. [telegram.md](telegram.md).
- **Firebase push** (kurarsanız): bildirim başlıkları ve önizlemeleri Google'ın push hizmetinden geçer. Bunları `pushTitleMaxChars` ve `pushPreviewMaxChars` ile kısaltın. Servis hesabı dosyası olmadan hiç push gönderilmez.
- **Yapay zekâ sağlayıcıları:** agent'lar sizin kurduğunuz CLI'ları çalıştırır; onların sağlayıcılarına ne gönderdiği o araçlara bağlıdır.
- **Fiyat listesi:** bir makinede API bağlantısı varken agent'ı günde bir kez `models.dev` adresinden herkese açık model fiyatlarını indirir. Kapatmak için `agent.json` içinde `prices.url` değerini `null` yapın.

## İzin istekleri

Scherff, ajanın kendi izin sorularını size aktarır; onları zayıflatmaz. Diğer sağlayıcılarda `yolo` onay kipi reddedilir; yani her araç çağrısı sorar. Bir kartta "Her zaman kabul et" seçmek, otomatik kabulü yalnızca o konuşma için açar.

## Pratik öneriler

- Uzun, rastgele bir parola kullanın; isterseniz vekilde ikinci bir güvenlik katmanı da tutun (örneğin panelin önünde bir VPN ya da erişim vekili).
- Agent'ı normal kullanıcı olarak çalıştırın, asla root olarak değil (kurulum root'u reddeder).
- Kullanmadığınız makine token'larını ve cihazları iptal edin.
- Hub'ı ve agent'ları birlikte güncel tutun.
