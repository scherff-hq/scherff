[English](../../install/hub-docker.md)

# Docker ile hub

Sunucuda hub çalıştırmanın en hızlı yolu. Yığın üç konteynerden oluşur: hub, PostgreSQL ve HTTPS sertifikasını alıp yenileyen Caddy.

Docker ve compose eklentisi gerekir. Ubuntu'da [Docker'ın Ubuntu kurulum adımlarını](https://docs.docker.com/engine/install/ubuntu/) izleyin ve o sayfada yazan `docker-compose-plugin` paketini de kurun. Kullanıcınız `docker` grubunda değilse Docker komutları `sudo` ister.

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

Bu sayfadaki her `docker compose` komutunu `scherff` klasöründe çalıştırın.

`.env` dosyasını herhangi bir düzenleyicide (örneğin `nano .env`) düzenleyin: `SCHERFF_SITE` ve `SCHERFF_PUBLIC_ORIGIN` değerlerini alan adınıza ayarlayın (DNS kaydı bu makineyi göstermeli; Caddy başarısız bir sertifika isteğinden sonra beklediği için `dig +short scherff.example.com` (`dig` kurulu değilse `getent hosts scherff.example.com`) bunu ilk başlatmadan önce doğrulamalı; 80 ve 443 portları makinede ve bulut sağlayıcınızın güvenlik duvarında ya da güvenlik grubunda açık olmalı) ve `POSTGRES_PASSWORD`'e uzun, rastgele bir değer verin; örneğin `openssl rand -hex 24` çıktısı. `SCHERFF_LOCALE` (`en` ya da `tr`) isteğe bağlıdır, panelin varsayılan dilini belirler.

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
```

İlk başlatmada Caddy'nin sertifikayı alması birkaç saniye (yaklaşık 10) sürer; bağlantıyı daha erken açan tarayıcı sertifika uyarısı gösterir. Yazdırılan bağlantıyı açın ve Sign in düğmesine basın. Bu, bu tarayıcıyı 30 gün oturum açık tutar. Başka tarayıcılardan girmek için bir parola belirleyin (en az 12 karakter); şunu çalıştırıp istemde yazın (ekranda görünmez):

```sh
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password
```

Yeni bir giriş bağlantısını istediğiniz zaman yazdırabilirsiniz.

Alan adı olmadan tek makinede denemek için bunun yerine `cp .env.localhost.example .env` kullanın (`http://localhost` üzerinden düz HTTP, sertifika yok, at-kullan bir veritabanı parolası zaten ayarlı). Aynı makinedeki agent o zaman `127.0.0.1` değil `ws://localhost/agent` kullanır. Telefon `http://localhost` adresine erişemez.

## Bir makineyi eşleme

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Komut boşlukla ayrılmış tek bir satır, `<kimlik> <token>`, yazdırır: makine kimliği (verdiğiniz ad, küçük harfle) ve token. Bunları o makinedeki agent'a verin (bkz. [agent.md](agent.md)). Agent'lar `wss://<alan adınız>/agent` adresine bağlanır.

## Veri ve güncelleme

- Konuşmalar `postgres-data` biriminde, hub dosyaları (parola özeti, güncelleme paketleri) `hub-data` biriminde, sertifikalar `caddy-data` biriminde durur.
- Birlikte gelen Caddy yapılandırması (`deploy/Caddyfile`), `/agent/model/` altındaki model proxy'sinin gereksinimlerini zaten karşılar (yanıt tamponlama yok, 1 saatlik okuma zaman aşımı, 32 MB istek gövdesi); bkz. [hub-bare.md](hub-bare.md#3-önüne-https-koyun).
- İmaj `git` içerir; Hafıza ve devir'deki "Scherff'te tut" bunu ister.
- Güncelleme: `git pull && docker compose up -d --build`.
- Yedekleme: `docker compose exec -T postgres pg_dump -U scherff scherff > backup.sql` komutunu çalıştırın ve `hub-data` birimini kopyalayın (içinde `git/memory.git`, yani Scherff'te tutulan ortak hafıza vardır). Boş bir veritabanına geri yüklemek için: `docker compose exec -T postgres psql -U scherff scherff < backup.sql`.
- Eski sürüme dönmek: önce hub'ı durdurun (`docker compose stop hub`), sonra `read` iletim durumunu `delivered` yapın (eski hub bunu yükleyemez): `docker compose exec -T postgres psql -U scherff scherff -c "update messages set delivery = 'delivered' where delivery = 'read'" -c "update events set data = replace(data, '\"delivery\":\"read\"', '\"delivery\":\"delivered\"') where type in ('message.created', 'message.updated') and data like '%\"delivery\":\"read\"%'"`.
- Hub yapılandırması her başlangıçta `.env` dosyasından üretilir. Kendi `hub.json` dosyanızı (eklentiler, Telegram) kullanmak için üretileni dışarı kopyalayın, düzenleyin ve konteyner kullanıcısı olarak kip 600 ile geri yazın (düz bir `docker compose cp` dosyayı root'a ait ve okunamaz yapar):

  ```sh
  docker compose exec -T hub cat /data/hub.json > hub.json
  ```

  `hub.json` dosyasını kendi makinenizde düzenleyin, sonra:

  ```sh
  docker compose exec -T hub sh -c 'umask 077 && cat > /data/hub.json' < hub.json
  rm hub.json
  ```

  `hub.json` veritabanı parolasını ve bot token'ını içerir; yerel kopyayı silin. `.env` içinde `SCHERFF_CUSTOM_CONFIG=1` yapıp `docker compose up -d` çalıştırın; `/data/hub.json` yoksa konteyner bunu söyleyen bir iletiyle durur. İçinde adı geçen modüller `@scherff/adapter-web` ve `@scherff/adapter-telegram` olabilir; diğer eklentiler için konteyner içinde mutlak bir yol gerekir, örneğin ek bir bind mount ile.

- Yönetim portu (7789) uygulama güncellemesi yüklemelerini kabul eder. Yönetici token'ı ister (hub'ın veri klasöründeki `adapters/web/ota/admin-token` dosyası, konteynerde `/data`), ama yığın bu portu yine de dışarı açmaz. `scripts/release-desktop.sh` kullanmak ya da bir Android güncellemesi yüklemek için ya yükleme sürerken `services: { hub: { ports: ['127.0.0.1:7789:7789'] } }` içeren bir `docker-compose.override.yml` ekleyip sonra kaldırın, ya da yüklemeyi `docker compose exec` ile konteynerin içinde çalıştırın.

## Push bildirimleri

Hub, bir servis hesabı dosyası olduğunda telefon bildirimlerini Firebase üzerinden gönderir. Firebase projesini oluşturun ve anahtarı mobil uygulamanın [push-firebase.md](https://github.com/scherff-hq/scherff-mobile/blob/main/docs/install/push-firebase.md) sayfasındaki gibi indirin. Servis hesabı, APK'ya gömülü `google-services.json` ile aynı Firebase projesinden olmalıdır. Sonra:

1. Dosyayı ana makineye koyun, örneğin `./secrets/fcm.json`, ve yalnızca konteyner içindeki hub kullanıcısının (uid 1000) okuyabileceği hale getirin: `sudo chown 1000:1000 secrets/fcm.json && chmod 600 secrets/fcm.json`. root'a ait bir dosyayı hub okuyamaz; push olmadan başlar ve bir uyarı yazdırır.
2. Bir `docker-compose.override.yml` ekleyin:

   ```yaml
   services:
     hub:
       volumes:
         - ./secrets/fcm.json:/run/secrets/fcm.json:ro
   ```

3. `.env` içinde `SCHERFF_FCM_SERVICE_ACCOUNT_FILE=/run/secrets/fcm.json` yazın ve `docker compose up -d` çalıştırın.

Üretilen `hub.json` bu durumda dosya yolunu içerir; `SCHERFF_CUSTOM_CONFIG=1` kullanıyorsanız `fcmServiceAccountFile` alanını kendi `hub.json` dosyanıza yazın.

## `.env` ayarları

| Değişken                                  | Varsayılan  | Anlamı                                                                                                     |
| ----------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `SCHERFF_SITE`                            | zorunlu     | Caddy'nin sunduğu adres, örneğin `scherff.example.com`. HTTPS'siz deneme için `http://localhost` kullanın. |
| `SCHERFF_PUBLIC_ORIGIN`                   | zorunlu     | Aynı adres, tarayıcıda yazıldığı gibi şemasıyla.                                                           |
| `POSTGRES_PASSWORD`                       | zorunlu     | Veritabanı kullanıcısının parolası.                                                                        |
| `POSTGRES_USER`, `POSTGRES_DB`            | `scherff`   | Veritabanı kullanıcısı ve adı.                                                                             |
| `SCHERFF_LOCALE`                          | boş         | `en` veya `tr`; panelin varsayılan dili.                                                                   |
| `SCHERFF_HTTP_PORT`, `SCHERFF_HTTPS_PORT` | `80`, `443` | Caddy'nin dinlediği ana makine portları.                                                                   |
| `SCHERFF_CUSTOM_CONFIG`                   | `0`         | `1` yapılırsa konteyner `hub.json` dosyasını yeniden üretmez.                                              |
| `SCHERFF_FCM_SERVICE_ACCOUNT_FILE`        | boş         | Firebase anahtarının (push) konteyner içindeki yolu.                                                       |

## Telegram

Telegram için kendi `hub.json` dosyanız gerekir. Bot ve adapter kaydı için [../telegram.md](../telegram.md) sayfasını izleyin, sonra yığını veri ve güncelleme bölümünde anlatıldığı gibi `SCHERFF_CUSTOM_CONFIG=1` ile çalıştırın. Veritabanı ve web adapter kayıtlarını kaybetmemek için önce üretilen dosyayı veri ve güncelleme bölümünde gösterildiği gibi kopyalayın.

## Durdurma ve kaldırma

`docker compose down` yığını durdurur, verilerinizi korur. `docker compose down -v` ayrıca birimleri de siler (konuşmalar, parola, sertifikalar).
