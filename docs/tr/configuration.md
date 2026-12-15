[English](../configuration.md)

# Yapılandırma başvurusu

Scherff'te yapılandırılacak üç şey vardır: hub (`hub.json`), her makinedeki agent (`agent.json`) ve birkaç ortam değişkeni. İki JSON dosyası da belirtilen yerlerde isteğe bağlıdır, başlangıçta bir kez okunur ve yalnızca sahibi tarafından okunabilir olmalıdır (kip 600); aksi halde program başlamayı reddeder ve `chmod 600` çalıştırmanızı söyler. Geçersiz bir dosya, alan adı ve nedenle birlikte başlangıcı durdurur. Bir değişiklikten sonra hub'ı ya da agent'ı yeniden başlatın: agent'ı `systemctl --user restart scherff.agent` (Linux) ya da `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS) ile; hub'ı `systemctl --user restart scherff.hub`, `launchctl kickstart -k gui/$(id -u)/scherff.hub` ya da Docker'da `docker compose up -d` ile.

## Dosyalar nerede

| Ne                                                                                                | Varsayılan                               | Değiştirmek için                 |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------- |
| Hub ana klasörü (`hub.json`, `hub.db`, `transcripts/`, `files/`, `hub.log`, `adapters/`)          | `~/.scherff-hub`                         | `SCHERFF_HUB_DIR`                |
| Agent ana klasörü (`agent.json`, `daemon.sock`, `daemon.log`, `state.json`, `inbox/`, `handoff/`) | `~/.scherff`                             | `SCHERFF_DIR`                    |
| Agent kodu ve komutu (`install.sh` üretir)                                                        | `~/.scherff-src`, `~/.local/bin/scherff` | `SCHERFF_SRC`, `SCHERFF_BIN_DIR` |

Docker yığınında hub ana klasörü `/data`'dır (`hub-data` birimi) ve `SCHERFF_CUSTOM_CONFIG=1` olmadıkça `hub.json` `.env` dosyasından üretilir.

## Ortam değişkenleri

| Değişken                                                                                                                                                                                                               | Kullanan                     | Anlamı                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SCHERFF_HUB_DIR`                                                                                                                                                                                                      | hub, `scherff-web`, CLI      | Hub ana klasörü.                                                                                                                                                                                                           |
| `SCHERFF_DIR`                                                                                                                                                                                                          | agent, CLI                   | Agent ana klasörü.                                                                                                                                                                                                         |
| `SCHERFF_HUB_URL`, `SCHERFF_MACHINE`, `SCHERFF_TOKEN`, `SCHERFF_NAME`                                                                                                                                                  | `scherff pair`, `install.sh` | `--hub`, `--machine`, `--token`, `--name` için varsayılanlar; `SCHERFF_FOLDER` ve `SCHERFF_REPOS` `--folder` ile `--repos` için varsayılandır. Token'ı süreç listesinde görünen `--token` yerine ortam değişkeniyle verin. |
| `SCHERFF_REPO`, `SCHERFF_REF`, `SCHERFF_SRC`, `SCHERFF_BIN_DIR`                                                                                                                                                        | `install.sh`                 | Kaynak depo, dal ya da etiket (varsayılan `main`), kopya klasörü, `scherff` komutunun klasörü.                                                                                                                             |
| `SCHERFF_SITE`, `SCHERFF_PUBLIC_ORIGIN`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `SCHERFF_LOCALE`, `SCHERFF_HTTP_PORT`, `SCHERFF_HTTPS_PORT`, `SCHERFF_CUSTOM_CONFIG`, `SCHERFF_FCM_SERVICE_ACCOUNT_FILE` | Docker yığını (`.env`)       | Bkz. [install/hub-docker.md](install/hub-docker.md#env-ayarları).                                                                                                                                                          |
| `SCHERFF_HUB_ORIGIN`, `SCHERFF_SECRETS_DIR`, `SCHERFF_OTA_TOKEN_FILE`                                                                                                                                                  | `scripts/release-desktop.sh` | Bkz. [install/desktop.md](install/desktop.md).                                                                                                                                                                             |
| `SCHERFF_TEST_PG_URL`, `SCHERFF_REQUIRE_PG`, `SCHERFF_REQUIRE_TMUX`                                                                                                                                                    | testler                      | Bkz. [../../CONTRIBUTING.md](../../CONTRIBUTING.md) (İngilizce).                                                                                                                                                           |

Agent, başlattığı oturumlar için ayrıca `SCHERFF_TAG`, `SCHERFF_ACCOUNT`, `SCHERFF_LAUNCHED`, `SCHERFF_ARGS`, `SCHERFF_WRAPPED` ve `SCHERFF_LAUNCH_FILE` değişkenlerini ayarlar. Bunlar içseldir; kendiniz ayarlamayın.

## Komut satırı

```text
scherff pair --hub wss://host/agent --machine <id> --token <token> [--name <label>] [--folder <path>] [--repos <path>]
scherff install <agent|hub> [--dry-run] [--label <name>]
scherff uninstall <agent|hub> [--dry-run] [--label <name>]
scherff hub init --origin https://panel.example.com [--database postgres://...] [--force]
scherff status

bun packages/core/bin/scherff-hub.ts serve
bun packages/core/bin/scherff-hub.ts machine add <name> | list | revoke <id>

bun packages/adapter-web/bin/scherff-web.ts password        (asks for the new password at the prompt)
bun packages/adapter-web/bin/scherff-web.ts login-link
bun packages/adapter-web/bin/scherff-web.ts pair-link
bun packages/adapter-web/bin/scherff-web.ts revoke
```

Son iki grubu hub'ın klonunda çalıştırın; Docker'da başına `docker compose exec hub` ekleyin. Diğer sayfalar bunları kısaca `scherff-hub` ve `scherff-web` diye yazar. `scherff-web`, hub ana klasöründeki `hub.json` dosyasını okur; bu yüzden onu hub'ı çalıştıran kullanıcı olarak çalıştırın. `revoke`, her panel oturumunu ve eşlenmiş her telefon ya da masaüstü uygulamasını oturumdan çıkarır.

## Hub (`hub.json`)

Dosya hiç olmayabilir; her alanın bir varsayılanı vardır.

| Alan                                                                   | Varsayılan                 | Anlamı                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`                                                                 | `7787`                     | Agent'ların bağlandığı port. `0` boş bir port seçer.                                                                                                                                      |
| `hostname`                                                             | `127.0.0.1`                | Bağlanılan adres. Ters vekil arkasında loopback'te bırakın.                                                                                                                               |
| `path`                                                                 | `/agent`                   | Agent uç noktasının WebSocket yolu; `/` ile başlamalı.                                                                                                                                    |
| `publicOrigin`                                                         | yok                        | İsteğe bağlı. Agent'ların hub'a eriştiği adres (örneğin `https://scherff.example.com`). Panelin Makine ekle kurulum komutu bunu kullanır; yoksa panel adresi açık olduğu sayfadan üretir. |
| `locale`                                                               | `en`                       | `en` ya da `tr`; bildirim metinlerinin dili.                                                                                                                                              |
| `database.url`                                                         | `sqlite:<hub home>/hub.db` | `postgres://`, `postgresql://`, `sqlite:`, `sqlite://`, `file:` ya da `:memory:`.                                                                                                         |
| `syncTimeoutSeconds`                                                   | kapalı                     | Oturumlar açılırken depo eşitlemeyi açar; bir eşitlemenin sürebileceği en uzun süre (protokol sınırlar).                                                                                  |
| `pluginSessionStartTimeoutSeconds`                                     | `300`                      | En çok `3600`. Bir eklentinin `startSession` çağrısının başlatılan oturumun bağlanmasını ne kadar bekleyeceği.                                                                            |
| `idle.closeMinutes`, `idle.warnMinutes`                                | kapalı                     | Boştaki oturumları bu süre sonra kapatır, önce uyarır (`warnMinutes` daha küçük olmalı). İkisi birlikte zorunludur.                                                                       |
| `queue.maxEntries`, `queue.previewChars`                               | `10`, `80`                 | Meşgul oturum başına bekletilen mesaj sayısı; önizleme uzunluğu.                                                                                                                          |
| `quota.warnPercent`, `quota.criticalPercent`                           | `80`, `95`                 | Bildirim çıkaran kota düzeyleri (`warnPercent` daha küçük olmalı).                                                                                                                        |
| `retention.messagesDays`, `filesDays`, `transcriptsDays`, `eventsDays` | `60`, `60`, `60`, `7`      | Saklama günleri; `null` sonsuza kadar saklar.                                                                                                                                             |
| `adapters`                                                             | `[]`                       | `{ "module": string, "options"?: object }` kayıtları. Her modül `createAdapter(options)` dışa aktarır.                                                                                    |
| `plugins`                                                              | `[]`                       | Aynı biçim; her modül `createPlugin(options)` dışa aktarır. Bkz. [plugins.md](plugins.md).                                                                                                |
| `alarms`                                                               | aşağıya bakın              | Zamanlanmış istemler; nasıl çalıştıkları [alarms.md](alarms.md) içinde.                                                                                                                   |

Modül; yalın bir paket adı, mutlak bir yol ya da `.` ile başlayan bir yoldur. Yalın ad önce hub ana klasöründe, sonra hub ile kurulan paketler arasında aranır; göreli yol, hub'ı başlattığınız klasöre değil hub ana klasörüne görelidir. Adapter'lar önce yüklenir; yüklenemeyen bir modül hub'ı `cannot load adapter module <ad>` ya da `cannot load plugin module <ad>` ile durdurur.

### `alarms`

Her anahtar isteğe bağlıdır. "Santral" işaretli anahtarlar yalnızca varsayılandır: sahip bunları Santral'in alarm ayarları panelinde geçersiz kılabilir, geçersiz kılma hub veritabanında tutulur ve hemen geçerli olur (yeniden başlatma gerekmez); bir alanı sıfırlamak `hub.json` değerini geri getirir. Değerler başlangıçta denetlenir: sınırlar pozitif tam sayı olmalıdır (`runsDays` `null` olabilir), `maxActive` en çok 500, `maxActivePerSession` ise `maxActive` değerinden büyük olamaz.

| Anahtar                   | Varsayılan | Santral | Anlamı                                                                                                                        |
| ------------------------- | ---------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `enabled`                 | `true`     | hayır   | `false` alarmları kapatır: `/alarm` ve `alarm` aracı alarmların kapalı olduğunu bildirir.                                     |
| `timezone`                | yok        | hayır   | Cron alarmları ve yerel duvar saatleri için IANA saat dilimi adı. Bilinmeyen ad başlatmayı durdurur. Yoksa bunlar reddedilir. |
| `sweepSeconds`            | 60         | hayır   | Hub'ın zamanlayıcısına ek olarak vadesi gelen alarmları ne sıklıkla yeniden denetlediği.                                      |
| `titleChars`              | 40         | hayır   | Başlık verilmediğinde istemden alınan başlığın uzunluğu.                                                                      |
| `lateAfterSeconds`        | 60         | evet    | Bu kadar geride kalan çalışma gecikmiş sayılır; bu kadar geride kalan tek seferlik alarm kaçırılmış sayılır.                  |
| `minIntervalMinutes`      | 5          | evet    | Bir cron alarmının çalışmaları arasındaki en küçük aralık.                                                                    |
| `maxActive`               | 100        | evet    | Etkin ve duraklatılmış alarmların toplam üst sınırı.                                                                          |
| `maxActivePerSession`     | 10         | evet    | Oturum zinciri başına üst sınır.                                                                                              |
| `pauseAfterFailures`      | 5          | evet    | Yinelenen bir alarm duraklatılmadan önce art arda başarısız çalışma sayısı.                                                   |
| `awaitTimeoutSeconds`     | 600        | evet    | Bir çalışmanın, soru soran bir oturumu bekleme süresi.                                                                        |
| `reconnectTimeoutSeconds` | 120        | evet    | Makine yeniden bağlandıktan sonra bir çalışmanın oturumun canlı olmasını bekleme süresi.                                      |
| `runsDays`                | 60         | evet    | Çalışma geçmişinin saklandığı gün sayısı; `null` sonsuza dek saklar.                                                          |

## Web adapter seçenekleri

`adapters` içindeki `"module": "@scherff/adapter-web"` kaydı. Seçenekler katıdır: bilinmeyen bir anahtar başlangıcı durdurur.

| Seçenek                                    | Varsayılan             | Anlamı                                                                                                                                            |
| ------------------------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicOrigin`                             | zorunlu                | İnsanların tarayıcıda yazdığı adres (şema, alan adı, port; yol yok). Yazma istekleri ve soket yükseltmeleri tam olarak bu `Origin`'i taşımalıdır. |
| `port`                                     | `7788`                 | Panel ve istemci API portu.                                                                                                                       |
| `hostname`                                 | `127.0.0.1`            | Bağlanılacak arayüz.                                                                                                                              |
| `basePath`                                 | `/`                    | URL öneki; `/` ile başlar ve biter.                                                                                                               |
| `trustProxy`                               | `false`                | İstemci adresini son `X-Forwarded-For` atlamasından okur. Yalnızca onu ayarlayan bir vekil arkasında.                                             |
| `locale`                                   | hub dili               | `en` ya da `tr`; varsayılan panel dili.                                                                                                           |
| `deviceIdleDays`                           | `180`                  | Eşlenmiş bir cihazın kullanılmadığında çalışmaz olduğu gün sayısı; `null` hiç dolmaz.                                                             |
| `appId`                                    | `com.scherffhq.mobile` | Eşleme sayfasının açmayı önerdiği Android uygulama kimliği. `com.example.app` gibi görünmeli.                                                     |
| `notificationRetentionDays`                | `30`                   | Bildirimlerin saklandığı gün sayısı.                                                                                                              |
| `notificationDelaySeconds`                 | `8`                    | Bir push'un göndermeden önce bekleme süresi; mesajı önce okursanız push düşer.                                                                    |
| `presenceIdleSeconds`                      | `120`                  | Bir istemci, son etkinliğinden sonra bu kadar süre hazır sayılır (push yok).                                                                      |
| `pushTitleMaxChars`, `pushPreviewMaxChars` | `80`, `140`            | Push bildiriminin metin sınırları.                                                                                                                |
| `fcmServiceAccountFile`                    | ayarsız                | Firebase servis hesabı anahtarının yolu; yoksa push kapalıdır.                                                                                    |
| `otaAdminHostname`, `otaAdminPort`         | `127.0.0.1`, `7789`    | Güncelleme yönetim uç noktasının dinlediği yer.                                                                                                   |
| `otaMaxUploadBytes`                        | `268435456`            | En büyük güncelleme yüklemesi.                                                                                                                    |
| `otaKeepApks`, `otaKeepDesktop`            | `5`, `5`               | Hub'ın her türden sakladığı sürüm sayısı.                                                                                                         |
| `quotaWaitSeconds`                         | `60`                   | En çok `3600`. Santral kota kartının, kullanım verisi gelmediğini bildirmeden önce ne kadar bekleme gösterdiği.                                   |

Panel, vekiller ve giriş hakkında daha fazlası: `packages/adapter-web/README.md`.

## Telegram adapter seçenekleri

`"module": "@scherff/adapter-telegram"` kaydı. Katıdır. Kurulumu [telegram.md](telegram.md) sayfasında.

| Seçenek      | Varsayılan                 | Anlamı                                                                             |
| ------------ | -------------------------- | ---------------------------------------------------------------------------------- |
| `token`      | zorunlu                    | Bot token'ı.                                                                       |
| `chatId`     | zorunlu                    | Forum grubunun kimliği.                                                            |
| `ownerId`    | zorunlu                    | Botun dinlediği tek Telegram kullanıcısı.                                          |
| `apiBase`    | `https://api.telegram.org` | Bot API adresi.                                                                    |
| `tableWidth` | `36`                       | Kutu olarak çizilen en geniş tablo (10 ile 200 karakter).                          |
| `locale`     | hub dili                   | `en` ya da `tr`.                                                                   |
| `webLogin`   | kapalı                     | Panel bağlantıları yazdıran ve web oturumlarını iptal eden `{ "command": [...] }`. |

## Agent (`agent.json`)

`scherff pair` dosyayı ilk dört alanla oluşturur. Agent, dosya olmadan başlamayı reddeder.

| Alan                       | Varsayılan                               | Anlamı                                                                                                                                                                                                                                                                            |
| -------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hubUrl`                   | zorunlu                                  | Hub'ın `/agent` yolunun `wss://` adresi. `ws://` yalnızca `localhost`, `127.x.x.x` ve `[::1]` için.                                                                                                                                                                               |
| `machineId`                | zorunlu                                  | Bu makinenin hub'daki kimliği; harf, rakam, `_` ve `-`.                                                                                                                                                                                                                           |
| `token`                    | zorunlu                                  | `scherff-hub machine add` ile verilen sır.                                                                                                                                                                                                                                        |
| `name`                     | zorunlu                                  | Görünen ad.                                                                                                                                                                                                                                                                       |
| `favorites`                | `[]`                                     | Oturumların başlayabileceği klasörler: `{ "label", "path", "repo"? }`. Hub bir depo klonladığında agent kayıt ekler.                                                                                                                                                              |
| `reposDir`                 | ayarsız                                  | Hub'ın depo klonlayabileceği mutlak klasör. Olmazsa Repo ekle reddedilir.                                                                                                                                                                                                         |
| `keepAwake`                | `false`                                  | Bir oturum canlıyken makineyi uyanık tutar. Yalnızca macOS; başka yerde açıksa agent başlamayı reddeder.                                                                                                                                                                          |
| `subagents`                | `{ "maxListed": 8, "tailBytes": 65536 }` | Listelenen çalışan alt ajanlar ve alt ajan başına okunan konuşma kaydı baytı.                                                                                                                                                                                                     |
| `rollover`                 | ayarsız                                  | `{ "thresholdTokens", "helloTimeoutMs", "subagentThresholdTokens"? }`. Bir oturum `thresholdTokens` bağlama ulaşınca agent bir devir notu ister ve aynı hesapta yeni bir oturumda devam eder. Panelde Hafıza ve devir'i kaydedince o ayarlar her makinede bu bloğun yerine geçer. |
| `sessionPath`              | ayarsız                                  | Başlatılan oturumlara ve giriş akışlarına verilen `PATH`; varsayılan yolun dışındaki araçlar için.                                                                                                                                                                                |
| `contextLimit`             | modele göre                              | Gösterge için token cinsinden bağlam penceresi boyutu.                                                                                                                                                                                                                            |
| `trustedDirs`              | ayarsız                                  | Oturumların klasör güven sorusunu atladığı mutlak klasörler.                                                                                                                                                                                                                      |
| `accounts`                 | `[]`                                     | Ek hesaplar: `{ "id", "email"?, "provider"? }`. Agent tarafından yönetilir.                                                                                                                                                                                                       |
| `locale`                   | `LANG`'den                               | `en` ya da `tr`.                                                                                                                                                                                                                                                                  |
| `tmuxPrefix`               | `scherff-`                               | tmux oturum adlarının öneki. Aynı makinedeki ikinci bir agent'a başka bir önek verin.                                                                                                                                                                                             |
| `alarmReplyTimeoutSeconds` | `30`                                     | Pozitif tam sayı. Bir oturumun `alarm` aracının, `hub_timeout` bildirmeden önce hub'ın yanıtını ne kadar bekleyeceği.                                                                                                                                                             |
| `plugins`                  | `[]`                                     | `{ "module", "options"? }`; her modül `createAgentPlugin(options)` dışa aktarır.                                                                                                                                                                                                  |
| `providers`                | `[]`                                     | Ek ACP ajanları, aşağıda.                                                                                                                                                                                                                                                         |
| `acp`                      | aşağıya bakın                            | ACP sağlayıcıları için zamanlamalar.                                                                                                                                                                                                                                              |

`acp` alanları (hepsi isteğe bağlı): `flushMs` 1500, `killMs` 5000, `drainMs` 250, `maxLineLength` 8388608, `openDeadlineMs` 45000 (hub'ın başlatma ve sürdürme komutu zaman aşımlarının altında kalmalı), `keepDays` 60 (`null` biten oturumları sonsuza kadar saklar).

### Sağlayıcılar (providers)

Claude yerleşiktir (`claude` kimliği ayrılmıştır). Antigravity'nin `agy` aracı üzerinden Gemini yerleşiktir ve ikili dosya bulunduğunda etkindir. Agent Client Protocol konuşan her diğer ajan tek bir kayıttır:

```json
{ "id": "gemini", "label": "Gemini", "cmd": ["agy", "acp"], "resume": true }
```

| Alan              | Varsayılan | Anlamı                                                                                                                                                                                                |
| ----------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | zorunlu    | Küçük harf, rakam, `_`, `-`; benzersiz. Yerleşik bir kimliği kullanan kayıt, yerleşik olanın yerine geçer.                                                                                            |
| `label`           | zorunlu    | Kullanıcılara gösterilen ad.                                                                                                                                                                          |
| `cmd`             | zorunlu    | Ajanı başlatan komut ve argümanlar.                                                                                                                                                                   |
| `env`             | ayarsız    | Ek ortam değişkenleri.                                                                                                                                                                                |
| `model`           | ayarsız    | Her yeni oturumda ayarlanan model kimliği.                                                                                                                                                            |
| `approvalMode`    | `default`  | Her yeni oturumda ayarlanan kip. `yolo` reddedilir: her araç çağrısı sorar.                                                                                                                           |
| `resume`          | `false`    | Ajan saklanmış bir oturumu yükleyebilir.                                                                                                                                                              |
| `maxSessions`     | ayarsız    | Bu sağlayıcının eşzamanlı en çok oturum sayısı.                                                                                                                                                       |
| `initTimeoutMs`   | `30000`    | Ajanın `initialize` yanıtı için bekleme.                                                                                                                                                              |
| `promptTimeoutMs` | ayarsız    | En uzun tek tur.                                                                                                                                                                                      |
| `login`           | ayarsız    | Santral ekranından giriş: `cmd`, `env`, `urlPattern`, `codePrompt`, `successPattern`, `failPattern` (hepsi zorunlu), `emailPattern`, `answers`, `firstScreenTimeoutMs` (30000), `timeoutMs` (300000). |
| `usage`           | ayarsız    | `{ "cmd": [...], "format": "antigravity", "timeoutMs": 20000 }`: sınırları bildiren komut.                                                                                                            |
| `accounts`        | ayarsız    | Tek sağlayıcının birden çok hesabı: `isolation: "home"`, `private`, `shared`, `envFrom`, `envFromBestEffort`, `keychainTimeoutMs`, `envFromTimeoutMs`.                                                |

`login`, `usage` ve `accounts` alanlarının anlamı, örnekleriyle birlikte `packages/agent/README.md` içinde anlatılır (Providers, Login, Usage and limits, Several accounts per provider).
