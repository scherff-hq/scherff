[English](../troubleshooting.md)

# Sorun giderme

Günlüklerle ve `scherff status` ile başlayın.

| Ne                       | Nerede                                                             |
| ------------------------ | ------------------------------------------------------------------ |
| Agent hizmet günlüğü     | `~/.scherff/service.log`                                           |
| Agent günlüğü            | `~/.scherff/daemon.log`                                            |
| Hub günlüğü (Docker'sız) | `~/.scherff-hub/hub.log`, hizmet için `~/.scherff-hub/service.log` |
| Hub günlüğü (Docker)     | `docker compose exec hub tail -n 50 /data/hub.log`                 |
| Caddy günlüğü (Docker)   | `docker compose logs caddy`                                        |

Docker'da `docker compose logs hub` yalnızca hub'ın konsol çıktısını gösterir; makinelerin bağlanma ve kopma satırları kapsayıcının içindeki `/data/hub.log` dosyasına yazılır.

`scherff status`; agent yapılandırmasının geçerli olup olmadığını, agent sürecinin soketinin bulunup bulunmadığını, hizmetin kurulu ve çalışır olup olmadığını ve `tmux`'ın nerede olduğunu yazdırır. `hub connection:` satırı `connected` ya da `not connected` (varsa son hatayla) der. Yeniden başlatmadan hemen sonra birkaç saniye `not connected` yazabilir; sorun aramadan önce yeniden çalıştırın.

## Makine panelde görünmüyor

1. `scherff status`: yapılandırma için `missing` yazıyorsa yeniden `scherff pair` çalıştırın. Hizmet için `not installed` ya da `installed but not running` yazıyorsa `scherff install agent` çalıştırın ve `~/.scherff/service.log` dosyasını okuyun.
2. Günlükte `agent config ... is accessible by other users` yazıyorsa: `chmod 600 ~/.scherff/agent.json` çalıştırın.
3. Günlükte hub adresinin `wss://` olması gerektiği yazıyorsa: `wss://your.domain/agent` adresini kullanın. Düz `ws://` yalnızca localhost için kabul edilir.
4. Bağlantı reddediliyor ya da hemen kapanıyor: makine kimliğinin ve token'ın `bun packages/core/bin/scherff-hub.ts machine list` ve `machine add` çıktılarıyla uyuştuğunu kontrol edin (hub'ın klasöründe çalıştırın; Docker'da `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine list`). Yeniden verilen bir token ya da `machine revoke`, eskisini geçersiz kılar.
5. Adresi makineden deneyin: `curl -I https://your.domain/` yanıt vermeli. Panel açılıyor ama agent bağlanamıyorsa vekil, `/agent` yolunu 7787 portuna göndermiyor ya da WebSocket yükseltmelerine izin vermiyordur (bkz. [install/hub-bare.md](install/hub-bare.md)).
6. Günlükte agent'ın hub'dan `older` ya da `newer` olduğu yazıyorsa (bağlantı kodu 4426): protokol sürümleri farklıdır. Agent'ı ya da hub'ı ikisi de aynı sürümde olacak şekilde güncelleyin, sonra agent'ı yeniden başlatın.

## Kurulum yarıda kesiliyor

- `systemd is not running here`: WSL2'de `/etc/wsl.conf` içinde systemd'yi açın (bkz. [install/agent.md](install/agent.md)).
- `Bun ... is too old`: Bun'ı 1.4 veya daha yeniye yükseltin (`bun upgrade`).
- Bun'ı yeni kurduktan sonra ya da kurucuyu `ssh host '...'` ile çalıştırınca `bun is required but was not found`: Bun'ın kurucusu yalnızca `~/.bashrc` dosyasını düzenler, etkileşimsiz kabuklar onu okumaz. Normal bir giriş kabuğu açın ya da `~/.profile` dosyasına `export PATH="$HOME/.bun/bin:$PATH"` ekleyin.
- `tmux is required but was not found` (ya da `git` için aynısı): paket yöneticinizle kurun.
- `run this as your normal user, not as root`: oturumlarını denetlemek istediğiniz Claude Code kullanıcısıyla giriş yapın.
- `scherff: command not found`: `~/.local/bin` klasörünü `PATH`'inize ekleyin.
- Windows: desteklenmez; WSL2 kullanın.

## Oturumlar

- Yeni oturum, sağlayıcıda giriş yapılmadığı notuyla başlamıyor: önce makinede o CLI'a giriş yapın (terminalde bir kez `claude`).
- Oturumlar `claude`'u ya da başka araçları bulamıyor: hizmetin `PATH`'i kısadır. `agent.json` içindeki `sessionPath` değerini terminalinizde kullandığınız `PATH` olarak ayarlayın.
- Linux agent'ı, SSH oturumundan çıkınca duruyor: bir kez `sudo loginctl enable-linger $USER` çalıştırın.
- Uykuya geçen bir Mac'te oturumlar mesaj almaz olur. `agent.json` içinde `keepAwake` değerini `true` yapın ya da Mac'i uyanık tutun.
- Bir oturum klasör güveni sorusunda bekliyor: klasörünü `trustedDirs` listesine ekleyin.
- Repo ekle reddediliyor: `agent.json` içinde `reposDir` değerini mutlak bir klasör olarak ayarlayın.

## API bağlantıları

- Hub, sağlayıcının reddettiği bir anahtarı (yanlış yazılmış, iptal edilmiş ya da başka bir sağlayıcıya ait) kaydetmez; hiçbir şey saklanmaz. Yeni bir anahtar oluşturup yeniden ekleyin.
- Hub, kaydederken 15 saniye içinde sağlayıcıya ulaşamadı: hub'ın internet erişimini ya da vekil sunucusunu kontrol edin. Makinelerin sağlayıcıya ulaşması gerekmez; yalnızca hub ulaşır.
- "Anahtar çalışıyor ama sağlayıcı hiç model listelemedi": anahtarın çalışma alanının model erişimi yok; sağlayıcıdaki sınırlarına bakın.
- Bu adla bir bağlantı zaten var: adlar hub genelinde tektir, her makinenin hesap e-postalarıyla da çakışamaz.
- Bir API anahtarının altında makinede "ajan güncellenmeli" yazıyor: agent'ı bu özellikten eski. Güncelleyin ([install/agent.md](install/agent.md)); o makinede daha önce yapılmış bağlantılar çalışmaya devam eder.
- "Erişim anahtarını yenile"den sonra API bağlantısındaki oturumlar başarısız oluyor ya da 401 dönüyor: yenilemeden önce açık olan oturumlar eski anahtarı tutuyor. Yeniden açın.
- Uzun yanıtlar bir dakika sonra kesiliyor ya da büyük bir görsel 413 ile reddediliyor: ters vekil `/agent/model/` yolunda tamponluyor, zaman aşımına uğratıyor ya da gövdeyi sınırlıyor. Bkz. [install/hub-bare.md](install/hub-bare.md#3-önüne-https-koyun).
- Siz seçmedikçe hiçbir oturum API bağlantısıyla başlamaz; sonraki yeni oturum yine abonelik hesabınızla açılır.
- Oturumun dolar tutarı, konuşma kaydından ve herkese açık fiyatlardan yapılan bir tahmindir. Oturumun o bağlantıya geçtiği andan sonrasını kapsar ve Claude Code'un konuşma kaydına yazmadığı istekleri içermez; sağlayıcının faturası bu yüzden biraz daha yüksek olabilir. Yalnızca token görünüyorsa fiyat listesinde o model yoktur ya da liste henüz inmemiştir.

## Panel

- **Giriş, bağlantının geçersiz ya da süresi dolmuş olduğunu söylüyor:** giriş bağlantıları bir kez ve 10 dakika çalışır. hub'ın klasöründe `bun packages/adapter-web/bin/scherff-web.ts login-link` ile yenisini oluşturun. Docker'da: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link`.
- **15 dakikalığına kilitlendiniz:** tek adresten beş yanlış parola onu engeller. Bekleyin, ya da hub makinesinde `bun packages/adapter-web/bin/scherff-web.ts password` ile (Docker'da: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password`) yeni parola belirleyin; bu aynı zamanda tüm panel oturumlarını kapatır.
- **İşlemler 403 veriyor ya da soket bağlanmıyor:** `publicOrigin`, tarayıcının adres çubuğundaki adresle tam olarak aynı olmalıdır (şema, alan adı ve port). `hub.json` içinde ya da `.env` içinde (`SCHERFF_PUBLIC_ORIGIN`) düzeltin ve yeniden başlatın.
- **Bir yol ya da vekil arkasında giriş veya canlı görünüm bozuluyor:** vekil, `<base>ws` üzerindeki WebSocket yükseltmelerini iletmeli ve `Origin` başlığını korumalıdır. Bkz. `packages/adapter-web/README.md`.
- **Hız sınırlarında yanlış istemci adresi:** `trustProxy` yalnızca `X-Forwarded-For` başlığını sizin kontrol ettiğiniz bir vekil koyuyorsa ayarlanmalıdır.
- **Hub başlamayı reddediyor:** hata ilgili alanın adını verir. `hub.json is accessible by other users` demek `chmod 600` demektir. `cannot load adapter module ...`, modülün ne hub ana klasöründe ne de hub ile kurulan paketler arasında bulunamadığı anlamına gelir; mutlak yol ya da hub ana klasöründen başlayan göreli bir yol kullanın.

## Docker

- `set POSTGRES_PASSWORD in .env` ya da `set SCHERFF_SITE in .env`: `.env` içindeki üç zorunlu değeri doldurun.
- HTTPS sertifikası yok: alan adı sunucuyu göstermeli ve 80 ile 443 portlarına erişilebilmeli. `docker compose logs caddy` çıktısına bakın.
- İlk başlangıçtan sonra Postgres parolasını değiştirdiniz: veritabanı eskisini tutar. Parolayı veritabanının içinde değiştirin ya da `postgres-data` birimini silin (bu konuşmalarınızı siler).
- Üretilen `hub.json`, düzenlemelerinizin üstüne yazdı: `SCHERFF_CUSTOM_CONFIG=1` olmadıkça konteyner onu her başlangıçta yeniden yazar.

## Telefon

- **QR kod ya da bağlantı geçersiz veya süresi dolmuş diyor:** kodlar bir kez ve 10 dakika çalışır; Santral, Cihazlar bölümünden yeni kod oluşturun.
- **Uygulama hub'a ulaşamıyor:** önce hub adresini telefonun tarayıcısında açın. Yalnızca ev ağınızdan erişilebilen bir hub, mobil veride erişilemez.
- **Android'de bildirim yok:** hub'da APK'nın derlendiği Firebase projesi için servis hesabı anahtarı yoktur. Bkz. [install/phone.md](install/phone.md). Ayrıca hub'da `fcmServiceAccountFile` ayarlı olduğunu ve Santral'de bildirimlerin açık olduğunu kontrol edin.
- **Bir cihaz aylar sonra oturumdan çıkmış:** `deviceIdleDays` gün boyunca kullanılmadı. Yeniden eşleyin.

## Hâlâ çözülmedi

`scherff status` çıktısı, ilgili günlük satırları (token'ları, alan adlarını ve özel olan her şeyi çıkarın) ve denedikleriniz ile bir sorun (issue) açın. Güvenlik sorunları için [../../SECURITY.md](../../SECURITY.md) dosyasına bakın (İngilizce).
