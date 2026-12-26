[English](../security.md)

# Güvenlik modeli

Scherff, giriş yapan kişiye makinelerinizde kodlama ajanları, dolayısıyla komutlar çalıştırma gücü verir. Hub'a, bağlı her makineye kabuk erişimi olan bir sunucu gibi davranın ve ona göre koruyun. Bu sayfa neyin nasıl korunduğunu, hub'ın neyi görüp neyi yapabildiğini ve neyin korunmadığını anlatır. Bir açık bildirmek için [../../SECURITY.md](../../SECURITY.md) dosyasına bakın (İngilizce).

## Kime güvenilir

Tek bir sahip vardır. Başka kullanıcı, rol ya da paylaşım yoktur. Panele giriş yapabilen ya da eşlenmiş bir telefona veya masaüstü uygulamasına sahip olan herkes sahibin yapabildiği her şeyi yapabilir: her konuşmayı okur, oturumlara mesaj ve tuş vuruşu gönderir, agent'ın izin verdiği klasörlerde oturum başlatır, dosya gönderir ve alır. Eşlenmiş bir cihazın yapamadığı tek şey yeni eşleme bağlantısı oluşturmaktır.

## Hub neyi görür ve neyi yapabilir

- Her konuşmayı saklar: mesajlarınızı, ajanın yanıtlarını, araç çıktısını, sizin gönderdiğiniz ya da oturumun ürettiği dosyaları ve terminal ekran görüntülerini. Konuşma kayıtları ve dosyalar saklama süresi boyunca durur (`retention`, varsayılan 60 gün; olaylar 7). Veri diskte şifrelenmez; diski ve yedeklerinizi koruyun.
- Claude oturumlarının canlı terminalini ve diğer ajanların etkinlik görünümünü görür.
- Her agent'a, o agent'ın açtığı bağlantı üzerinden komut gönderebilir: oturum başlatma, sürdürme ve durdurma, terminale yazma, izin isteklerini yanıtlama, agent'ın gelen kutusu klasörüne dosya koyma, bir oturumun sunduğu dosyaları alma ve `reposDir` altına depo klonlama. Yol vererek rastgele dosya okuyamaz, ama denetlediği bir oturum okuyabilir. Dolayısıyla ele geçirilmiş bir hub, bağlı her makinenin, agent'ı çalıştıran kullanıcının yetkileriyle ele geçirilmesi demektir.
- Sağlayıcı girişlerini saklamaz; girişler her makinede kalır. Makinelerde durmasın diye iki tür sırrı saklar: üçüncü taraf MCP sunucuları için girdiğiniz başlık ve ortam değişkeni değerleri, `toolkit/secrets.json` dosyasında ([toolkit.md](toolkit.md)), ve Hesaplar ekranından eklediğiniz Claude API anahtarları, `connections/secrets.json` dosyasında. İki dosya da kip 600'dür; bir değer bir daha gösterilmez ve günlüğe yazılmaz. Tek istisna, Claude dışındaki sağlayıcılar için Santral ekranındaki isteğe bağlı girişlerdir: tek kullanımlık kodu sohbete yapıştırırsınız, agent onu yazar ve mesaj silinir; kod günlüğe yazılmaz ve saklanmaz.
- Claude API anahtarı Hesaplar ekranında bir kez girilir ve hub'da kalır. Hub, kaydettiğinizde anahtarı sağlayıcıda dener. Makine anahtarı hiç almaz: bağlantının adını, model listesini ve kendi makine kimlik bilgisini (Araç takımındakiyle aynı) alır ve model isteklerini hub'daki `/agent/model/<id>` yoluna gönderir. Hub makineyi tanır, gerçek anahtarı ekler ve isteği iletir; yanıtlar da değişmeden döner (401, 429 ve `retry-after` dahil). İstemler ve yanıtlar hub'dan geçer; proxy bunları saklamaz, yalnızca yöntemi, bağlantıyı, yolu, makineyi, durumu ve süreyi günlüğe yazar. Yalnızca mesaj, token sayımı ve model listesi isteklerini iletir. Bir bağlantıyı makine başına kapatabilirsiniz; yeni makineler her bağlantıyı varsayılan olarak alır. Bağlantıyı kaldırmak anahtarı hub'dan siler; artık ihtiyacınız yoksa anahtarı sağlayıcıda da iptal edin. Hub kapalıysa API oturumları yanıt alamaz; abonelik oturumları etkilenmez.
- Gemini ya da OpenAI uyumlu her bağlantının Hesaplar ekranında iki izin denetimi vardır; ikisi de kapalı başlar. Otomatik modda hub, izin isteyen her terminal komutunu aynı bağlantı üzerinden oturumdaki modele sorar. Jev için TypeSafe anahtarı gerekir; komutun metni ve klasör yolu `api.typesafe.ai` adresine gönderilir. İkisi de açıksa komutu ikisinin de güvenli bulması gerekir. Bir komuta size sorulmadan izin verilmesi için komutun tamamı bilinmeli, komut her zaman sorulanlar listesinde (silme, `git push`, `rsync` ve benzerleri) olmamalı ve bütün yanıtlar güvenli tarafta kalmalıdır. `ssh`, `scp` ya da `sudo` içeren komutlara yalnız Jev açıkken izin verilebilir; çalıştırdıkları komut yine bu listeyle karşılaştırılır. Diğer bütün durumlarda eskisi gibi size sorulur. "Geçemeyenleri bana sor" düğmesini kapatırsanız, bu listedeki ya da güvenli bulunmayan komutlar engellenir; denetimden yanıt gelmezse yine size sorulur. İzin verilen ve engellenen her komut sohbette gösterilir. Denetim yanılabilir; onu yalıtım yerine koymayın. TypeSafe anahtarı `connections/guard.json` dosyasında, kip 600 ile tutulur ve hiçbir makineye gönderilmez.
- Bu sürümden önce yapılan bağlantılar, olduğu gibi tek makinede kalır (anahtar `~/.scherff/accounts/<id>/.claude.json` dosyasında, kip 600): listelenir, kullanılır ve kaldırılır ama hub'a taşınmaz. Taşımak için anahtarı Hesaplar ekranında yeniden ekleyin ve eski bağlantıyı kaldırın.
- Cihazlarınız ile hub arasında uçtan uca şifreleme yoktur. Trafik yolda TLS ile şifrelenir ve hub onu okuyabilir.

## Bağlantılar ve TLS

- Hub kendisi düz HTTP ve WebSocket konuşur ve `127.0.0.1`'i dinler (Docker yığınında konteyner ağının içine bağlanır ve yayımlanmaz; yalnızca Caddy dışarı açıktır). HTTPS, önündeki bir ters vekilin işidir (Docker yığınında Caddy). 7787, 7788 ya da 7789 portlarını doğrudan yayımlamayın.
- Agent hub'a dışarı doğru bağlanır, bu yüzden makinenin açık portu olması gerekmez. `localhost`, `127.x.x.x` ve `[::1]` dışında `wss://` olmayan bir hub adresini reddeder.
- Agent'ın kendi yardımcıları (Claude kancası, MCP köprüsü) onunla ana klasöründeki yerel bir soket üzerinden konuşur. Kanca gönderileri o klasörde tutulan bir sır taşımalıdır; böylece makinedeki başka programlar ya da başka araçlardan kalan kancalar yok sayılır.
- Sır tutan yapılandırma dosyaları (`hub.json`, `agent.json`) kip 600 olmalıdır; aksi halde programlar başlamayı reddeder. Ana klasörler kip 700 ile oluşturulur.

## Makine token'ları

`bun packages/core/bin/scherff-hub.ts machine add <ad>` rastgele bir token üretir, bir kez gösterir ve yalnızca özetini (hash) saklar. Agent bağlanırken bunu taşıyıcı (bearer) token olarak sunar. Aynı adı yeniden eklemek token'ı değiştirir, `machine revoke <id>` (aynı betik) makinenin bağını keser. Çalınan bir token, birinin o makine olarak bağlanmasına (sahte oturumlar duyurmasına, ona ait komutları almasına) izin verir; sahip olarak değil. Onu kabuk geçmişinden uzak tutun: kılavuzlardaki gibi kurucunun sorusuna yapıştırın ya da betiklerde `read -rs SCHERFF_TOKEN` kullanın.

Araç takımıyla her makine ayrıca ayrı bir proxy token'ı taşır. Agent'ın `credential` dosyasında ve hub'ın MCP proxy'sine işaret eden sağlayıcı yapılandırma dosyalarında, kip 600 ile durur. Aynı kimlik bilgisi hub'daki `/agent/mcp/<id>` ve `/agent/model/<id>` yollarını açar, başka bir şeyi açmaz. Çalınırsa, yenilenene kadar biri listelediğiniz uzak MCP sunucularını kullanabilir ve API bağlantılarınıza istek gönderebilir; sağlayıcı bunları sizin anahtarınıza faturalar. Hiçbir anahtarı göstermez. İptal edilebilir: Araç takımı ekranındaki "Erişim anahtarını yenile" onu değiştirir, makineyi iptal etmek kaldırır ([toolkit.md](toolkit.md)). Yenilemeden sonra, zaten açık olan API oturumları yeniden açılmalıdır.

## İş anahtarları

`start_job` ile başlatılan her iş için ([jobs.md](jobs.md)) hub, yalnız o işin durumunu `/agent/job/<id>` adresine yazabilen rastgele bir anahtar verir. Anahtar hiçbir şey okuyamaz, başka işe dokunamaz, komut çalıştıramaz; hub da rapor veren betiğe komut göndermez. Hub yalnızca özetini (hash) saklar. İşin çalıştığı makinede anahtar yalnız o kullanıcının okuyabildiği bir dosyadadır (kip 600, klasör 700), hiçbir komut satırında yer almaz ve iş bitip betik raporlamayı tamamlayınca dosya silinir. Anahtar; iş bitince, izleme bırakılınca, `jobs.ticketDays` (7) gün rapor gelmeyince ya da agent'ın makinesi iptal edilince geçersiz olur. İşin komutu ve logu hub'a hiç gönderilmez. `start_job`, agent'ın makinesinde ya da ssh anahtarlarınızla ssh üzerinden istenen kabuk komutunu çalıştırır: Codex çalıştırmadan önce sorar, Claude Code'da izin kurallarınız geçerlidir.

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
