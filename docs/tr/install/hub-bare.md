[English](../../install/hub-bare.md)

# Docker'sız hub

Bunu bir Linux sunucusunda (küçük bir VPS yeter) ya da hep açık duran bir Mac'te kullanın. Hub tek bir Bun sürecidir. Verileri varsayılan olarak SQLite'ta (veritabanı sunucusu gerekmez) ya da PostgreSQL'de tutar.

[Bun](https://bun.sh) 1.4 veya daha yenisi, Git ve HTTPS'i sonlandıran bir ters vekil sunucu gerekir; hub HTTPS'i kendisi yapmaz. Tek makinede hızlı bir deneme için vekili atlayabilirsiniz: `--origin http://127.0.0.1:7788` ile ilkleyin (bkz. 1. adım) ve o adresi açın.

## 1. Kodu alın ve yapılandırmayı yazın

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
bun install --frozen-lockfile
bun packages/cli/bin/scherff.ts hub init --origin https://scherff.example.com
```

Vekilsiz deneme için bunun yerine `--origin http://127.0.0.1:7788` kullanın; giriş bağlantısı ve her istek tam olarak bu adresi kullanmalı, yoksa hub 403 döner. Vekili sonradan eklediğinizde `hub init --force --origin https://your.domain` çalıştırın.

`hub init`, web panelinin açık olduğu `~/.scherff-hub/hub.json` dosyasını yazar (kip 600). `--origin`, insanların tarayıcıda yazdığı adrestir: şema ve alan adı, yol yok. PostgreSQL kullanmak için `--database postgres://user:password@host/db`, var olan dosyayı değiştirmek için `--force` ekleyin. Klasör `SCHERFF_HUB_DIR` ile taşınabilir. Tüm ayarlar [../configuration.md](../configuration.md) sayfasında anlatılır.

## 2. Önce ön planda deneyin

```sh
bun packages/core/bin/scherff-hub.ts serve
```

Aynı klasörde ikinci bir terminalde:

```sh
bun packages/adapter-web/bin/scherff-web.ts login-link
bun packages/core/bin/scherff-hub.ts machine add laptop
```

İlki tek kullanımlık bir giriş bağlantısı yazdırır (10 dakika geçerli); bağlantıyı açıp Sign in düğmesine basın, bu o tarayıcıyı 30 gün oturum açık tutar. İkincisi bir agent için tek bir satır yazdırır: makine kimliği, ardından token. Başka tarayıcılardan girmek için bir parola belirleyin (en az 12 karakter) ve istemde yazın:

```sh
bun packages/adapter-web/bin/scherff-web.ts password
```

İhtiyaç duydukça yeni bir giriş bağlantısı üretebilirsiniz. Hub'ı Ctrl-C ile durdurun.

Hub `127.0.0.1:7787` (agent'lar, yol `/agent`) ve `127.0.0.1:7788` (web paneli ve telefon API'si) adreslerini dinler. Üçüncü bir port olan 7789, loopback'e bağlıdır ve uygulama güncellemelerini yüklemek için yönetim portudur; yönetici token'ı ister (bkz. [../security.md](../security.md)).

## 3. Önüne HTTPS koyun

Vekiliniz `/agent` yolunu 7787'ye, geri kalan her şeyi 7788'e göndermeli ve WebSocket yükseltmelerine izin vermeli. Caddy ile (paket yöneticinizden kurulmuş) dosyanın tamamı şudur:

```caddyfile
scherff.example.com {
	@agent path /agent /agent/*
	handle @agent {
		reverse_proxy 127.0.0.1:7787
	}
	handle {
		reverse_proxy 127.0.0.1:7788
	}
}
```

Bunu `/etc/caddy/Caddyfile` dosyasına koyun (pakettle gelen örneğin yerine) ve `sudo systemctl reload caddy` ile uygulayın. Caddy sertifikayı kendisi alır ve yeniler; alan adı sunucuyu göstermeli (`dig +short scherff.example.com` ile kontrol edin) ve 80 ile 443 portları açık olmalı: ufw açıksa `sudo ufw allow 80,443/tcp`, ayrıca bulut sağlayıcınızın güvenlik duvarında ya da güvenlik grubunda da açın. nginx için `/` yolunda `packages/adapter-web/README.md` içindeki örneği kullanın ve aynı yükseltme başlıklarıyla `http://127.0.0.1:7787` adresine vekillik yapan bir `location /agent` ekleyin. Hafıza ve devir'deki "Scherff'te tut" için hub'da `git` kurulu olmalı: hub hafıza deposunu `/agent/` üzerinden sunar; bu yüzden yukarıdaki Caddy kuralı `/agent /agent/*` onu çalıştırır ve nginx'teki `location /agent` `/agent/` yolunu da kapsamalıdır. `start_job` ile başlatılan işler, çalıştıkları makineden `/agent/job/` yoluna rapor verir; yalnız saydığınız agent yollarını ileten bir vekil bunu da iletmeli ve o makine buraya ulaşabilmelidir.

Hesaplar ekranından girilen Claude API anahtarları hub'da kalır ve makineler model isteklerini hub üzerinden (`/agent/model/`) gönderir. Kullandığınız vekil bu yola şöyle davranmalıdır, aksi halde uzun yanıtlar ve büyük istekler başarısız olur:

- yanıt tamponlanmaz, böylece yazıldıkça geri akar;
- okuma zaman aşımı en az 1 saattir, çünkü bir yanıt uzun süre duraklayabilir;
- istek gövdesi sınırı en az 32 MB'tır, böylece büyük görsellere yer kalır.

Caddy'nin varsayılanları üçünü de zaten karşılar. nginx için şunu `location /agent` bloğuna koyun (nginx varsayılan olarak tamponlar, 60 saniye sonra okumayı bırakır ve yalnızca 1 MB kabul eder):

```nginx
proxy_buffering off;
proxy_read_timeout 3600s;
client_max_body_size 32m;
```

Vekilin önündeki bir hizmetin (örneğin bir CDN) kendi sınırları vardır; aynı üç gereksinim onun için de geçerlidir.

`hub init`'in yazdığı `hub.json`, `https://` ile başlayan bir origin için `trustProxy` ayarını zaten açar; böylece giriş hız sınırı gerçek istemci adresini görür. Bunu yalnızca `X-Forwarded-For` başlığını sizin kontrol ettiğiniz bir vekil koyuyorsa açık tutun.

## 4. Hizmet olarak çalıştırın

```sh
bun packages/cli/bin/scherff.ts install hub
```

Linux'ta bu `~/.config/systemd/user/scherff.hub.service` dosyasını, macOS'ta `~/Library/LaunchAgents/scherff.hub.plist` dosyasını oluşturur. Linux sunucusunda bir kez `sudo loginctl enable-linger $USER` çalıştırın; yoksa oturumu kapattığınızda hizmet durur. `bun packages/cli/bin/scherff.ts install hub --dry-run` yapacaklarını yazdırır (hub makinesinde `scherff` komutu yoktur; onu yalnızca agent kurucusu kurar). Günlük dosyası `~/.scherff-hub/service.log`'dur ve döndürülmez.

```sh
bun packages/cli/bin/scherff.ts status
systemctl --user status scherff.hub      # Linux
```

Hizmet, kurarken yolunuzda bulunan `bun`'ı hatırlar. Bun'ı yükseltir ya da taşırsanız `bun packages/cli/bin/scherff.ts install hub` komutunu yeniden çalıştırın.

Hizmeti `bun packages/cli/bin/scherff.ts uninstall hub` ile kaldırın; `~/.scherff-hub` içindeki verileriniz kalır.

## Güncelleme

```sh
git pull
bun install --frozen-lockfile
systemctl --user restart scherff.hub                 # Linux
launchctl kickstart -k gui/$(id -u)/scherff.hub      # macOS
```

Agent'ları ve hub'ı aynı sürümde tutun; protokolü farklı olan bir agent reddedilir (bkz. [../troubleshooting.md](../troubleshooting.md)).

## Yedekleme

`~/.scherff-hub` klasörünü kopyalayın (içinde `hub.json`, SQLite kullanıyorsanız `hub.db`, konuşma kayıtları, dosyalar, web adapter'ın `adapters/` altındaki verileri ve Scherff'te tutulan ortak hafıza olan `git/memory.git` bulunur). PostgreSQL ile ayrıca veritabanını `pg_dump` ile alın.

## Geri alma

Read tikli bir hub'ın kullandığı veritabanında eski bir hub sürümünü çalıştırmadan önce `read` iletim durumunu `delivered` yapın; eski hub, `read` içeren bir satırı ya da saklı olayı yükleyemez. Önce hub'ı durdurun ve yedek alın.

SQLite (`~/.scherff-hub/hub.db`):

```sh
sqlite3 ~/.scherff-hub/hub.db "update messages set delivery = 'delivered' where delivery = 'read'; update events set data = replace(data, '\"delivery\":\"read\"', '\"delivery\":\"delivered\"') where type in ('message.created', 'message.updated') and data like '%\"delivery\":\"read\"%';"
```

PostgreSQL:

```sql
update messages set delivery = 'delivered' where delivery = 'read';
update events set data = replace(data, '"delivery":"read"', '"delivery":"delivered"') where type in ('message.created', 'message.updated') and data like '%"delivery":"read"%';
```

Eski sürümün panelleri ve uygulamaları bu mesajları iletildi olarak gösterir. Yeni hub, yeni API sürümünü bildirmeyen bir istemciye asla `read` göndermez; bu yüzden hub yeniyken eski uygulamalar çalışmaya devam eder.

## Mac'te

Aynı adımlar macOS'ta da çalışır. Hub'ın yanıt verebilmesi için Mac uykuya geçmemeli; Sistem Ayarları'nda Pil ya da Enerji bölümüne bakın, ya da hub'ı bir sunucuda çalıştırın.
