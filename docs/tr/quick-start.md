[English](../quick-start.md)

# Hızlı başlangıç

Bu sayfa sizi sıfırdan telefonunuzdaki ilk oturuma götürür. Hub için Docker kullanır; en kısa yol budur. Her adım ayrıntılı kılavuza bağlanır.

Gerekenler:

- Herkese açık adresi olan bir sunucu; Docker ve compose eklentisi kurulu olmalı. Ubuntu'da [Docker'ın Ubuntu kurulum adımlarını](https://docs.docker.com/engine/install/ubuntu/) izleyin ve o sayfada yazan `docker-compose-plugin` paketini de kurun. Küçük bir VPS yeter. Kullanıcınız `docker` grubunda değilse Docker komutları `sudo` ister.
- DNS kaydı bu sunucuyu gösteren bir alan adı (`dig +short scherff.example.com` ile, `dig` kurulu değilse `getent hosts scherff.example.com` ile kontrol edin: ilk başlatmadan önce sunucunun adresini yazdırmalı, çünkü Caddy başarısız bir sertifika isteğinden sonra bekler) ve sunucuda ile bulut sağlayıcınızın güvenlik duvarında ya da güvenlik grubunda açık 80 ile 443 portları.
- Claude Code çalıştıran (ya da çalıştıracak) bir Mac veya Linux makinesi. `git`, `tmux`, `unzip` ve `curl` (Ubuntu ya da Debian: `sudo apt install -y git tmux unzip curl`), [Bun](https://bun.sh) 1.4 veya daha yenisi (kurduktan sonra yeni bir terminal açın ki `bun` yolda olsun) ve giriş yapılmış `claude` komutu gerekir. Tam adımlar: [install/agent.md](install/agent.md#gerekenler).

Önce her şeyi tek makinede, alan adı olmadan denemek isterseniz 1. adımda anlatılan localhost yöntemini kullanın.

## 1. Hub'ı başlatın

Sunucuda:

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

Aşağıdaki her `docker compose` komutunu bu `scherff` klasöründe çalıştırın.

`.env` dosyasını herhangi bir düzenleyicide açın (örneğin `nano .env`) ve şunları ayarlayın:

- `SCHERFF_SITE`: alan adınız, örneğin `scherff.example.com`.
- `SCHERFF_PUBLIC_ORIGIN`: aynısı, başına `https://` eklenmiş hali.
- `POSTGRES_PASSWORD`: uzun, rastgele bir değer; örneğin `openssl rand -hex 24` çıktısı.
- `SCHERFF_LOCALE` (isteğe bağlı): `en` ya da `tr`, panelin varsayılan dili.

Sonra:

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
```

Yazdırılan bağlantıyı tarayıcıda açın ve Sign in düğmesine basın. Bu, bu tarayıcıyı 30 gün oturum açık tutar. HTTPS sertifikasını Caddy kendisi alır; ilk başlatmada birkaç saniye (yaklaşık 10) sürebilir, bağlantıyı daha erken açan tarayıcı sertifika uyarısı gösterir.

Başka tarayıcılardan girmek için bir parola belirleyin (en az 12 karakter). Şunu çalıştırıp parolayı istemde yazın (ekranda görünmez):

```sh
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password
```

Yeni bir giriş bağlantısını istediğiniz zaman yukarıdaki `login-link` komutuyla yazdırabilirsiniz.

Tek makinede deneme için `.env` dosyasını düzenlemek yerine `cp .env.localhost.example .env` çalıştırın; içinde zaten at-kullan bir veritabanı parolası vardır. Panel o zaman `http://localhost` adresinde olur; aynı makinedeki agent `ws://localhost/agent` adresine bağlanır (düz `ws://` yalnızca loopback adreslerinde kabul edilir; `127.0.0.1` değil `localhost` kullanın, çünkü proxy yalnızca `.env` içindeki isme yanıt verir). Telefon `http://localhost` adresine erişemez; telefon eşlemek için alan adı kurulumu ya da bir LAN ya da Tailscale adresi gerekir.

Ayrıntılar: [install/hub-docker.md](install/hub-docker.md). Docker'sız kurulum: [install/hub-bare.md](install/hub-bare.md).

## 2. Makinenizi ekleyin

Sunucuda, `scherff` klasöründe, makine için bir token üretin:

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Komut boşlukla ayrılmış tek bir satır, `<kimlik> <token>`, yazdırır: makine kimliği (`laptop`, verdiğiniz ad küçük harfle) ve token. Token yalnızca bir kez gösterilir; komutu aynı adla yeniden çalıştırırsanız yeni bir token verilir.

Linux sunucuda, oturumunuzu kapatınca da agent'ın çalışması için bunu bir kez root olarak (ya da `sudo` ile) çalıştırın; `dev` yerine kendi kullanıcı adınızı yazın. Sonra `su` ile değil `ssh` ile yeniden girin:

```sh
loginctl enable-linger dev
```

Sonra şunu çalıştırın. Kurucu token'ı sorar: yapıştırıp Enter'a basın (yapıştırırken ekranda bir şey görünmez). `SCHERFF_FOLDER` projelerinizin durduğu klasördür (oturumlar yalnızca sizin yazdığınız klasörleri kullanabilir; mutlak yol ya da `$HOME/...` kullanın). `SCHERFF_REPOS` isteğe bağlıdır: Repo ekle'nin yeni depoları klonladığı yerdir; yazmazsanız Repo ekle çalışmaz. Kurucu, iki klasör yoksa onları oluşturur ve size söyler:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://scherff.example.com/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" SCHERFF_REPOS="$HOME/code" sh
```

Kurucu kodu varsayılan olarak `https://github.com/scherff-hq/scherff.git` adresinden indirir; anahtar ya da hesap gerekmez. Bir fork ya da yansıdan kurmak için aynı komuta `SCHERFF_REPO=<git adresi>` (ve `SCHERFF_REF=<dal ya da etiket>`) ekleyin.

Localhost denemesi için `SCHERFF_HUB_URL=ws://localhost/agent` kullanın. Betik agent'ı arka plan hizmeti olarak kurar (macOS'ta launchd, Linux'ta systemd kullanıcı hizmeti) ve hub ile eşler. Kontrol edin:

```sh
~/.local/bin/scherff status
```

Bu yalnızca bu makinedeki agent'ı kontrol eder. Hub'a ulaştığını görmek için makineyi panelde arayın (Santral, sonra makine listesi); ya da sunucuda, `scherff` klasöründe `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine list` çalıştırın.

Ayrıntılar, güncelleme ve kaldırma: [install/agent.md](install/agent.md).

Makine bağlanınca Santral'i, sonra Hafıza ve devir'i açın. Yeni bir hub'da ekran ilk girişinizden sonra kendiliğinden açılır. Varsayılanlar: devir açık (200000 ve 300000 token'da, yeni oturumu 90000 ms bekleyerek) ve hafıza Scherff'te tutulur; olduğu gibi Kaydet'e basabilirsiniz. Sonradan eklediğiniz her makine aynı ayarlara uyar. Ayrıntı: [shared-memory.md](shared-memory.md).

## 3. Bir oturum başlatın

Paneli açın ve Santral düğmesine basın (arama kutusunun yanındaki kareler simgesi). Yeni oturum'u seçin, makineyi ve bir klasörü belirleyin, ilk mesajınızı yazın. Klasör listesi agent'ın `agent.json` dosyasındaki `favorites` alanından gelir; kurucuya verdiğiniz `SCHERFF_FOLDER` ilk kayıttır. Daha fazlasını eklemek için `~/.scherff/agent.json` dosyasını düzenleyin (mutlak yollar), örneğin `"favorites": [{ "label": "my-app", "path": "/Users/me/code/my-app" }]`, sonra agent'ı yeniden başlatın: `systemctl --user restart scherff.agent` (Linux) ya da `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS). Repo ekle, depoları `SCHERFF_REPOS` içine klonlar (`reposDir`, bkz. [configuration.md](configuration.md#agent-agentjson)).

Konuşma listede görünür. Oturumdan gelen sorular ve izin istekleri düğmeli kartlar olarak size ulaşır; sohbet başlığındaki terminal düğmesi canlı terminali açar.

## 4. Telefonunuzu bağlayın

Telefon için 1. adımdaki alan adı kurulumu (ya da bir LAN ya da Tailscale adresi) gerekir, localhost denemesi yetmez. Uygulamayı [install/phone.md](install/phone.md) sayfasındaki gibi kurun (kaynaktan derlediğiniz Android APK; iPhone uygulaması planlanıyor). Panelde Santral, Cihazlar, Cihaz bağla yolunu izleyin. QR kodu uygulamayla okutun ya da bağlantıyı telefonda açın. Kod 10 dakika geçerlidir ve bir kez kullanılır.

## 5. İsteğe bağlı

- Telegram: [telegram.md](telegram.md).
- Android'de push bildirimleri: [install/hub-docker.md](install/hub-docker.md#push-bildirimleri).
- macOS masaüstü uygulaması: [install/desktop.md](install/desktop.md).
- Bir şey çalışmazsa: [troubleshooting.md](troubleshooting.md).
