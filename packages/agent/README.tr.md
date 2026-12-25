# @scherff/agent

[English](README.md) | Türkçe

Makine ajanı. Bir makinede Claude Code oturumlarının yanında çalışır, bir hub'a WebSocket bağlantısı tutar; oturumları, konuşma kayıtlarını, izin isteklerini ve kotayı bildirir. Hub'ın komutlarını da yerine getirir: oturum başlatma, devam ettirme ve durdurma, soruları yanıtlama, depoları eşitleme, oturumları başka makineye devretme.

## Elle başlatma

Ajan ayarlarını kendi ev klasöründeki `agent.json` dosyasından okur. Ev klasörü, tanımlıysa `$SCHERFF_DIR`, değilse `~/.scherff` olur.

```sh
mkdir -p /tmp/scherff-agent
cat > /tmp/scherff-agent/agent.json <<'JSON'
{
  "hubUrl": "wss://hub.example.com/agent",
  "machineId": "laptop",
  "token": "token-issued-for-this-machine",
  "name": "Laptop",
  "favorites": [{ "label": "app", "path": "/home/me/code/app" }]
}
JSON
chmod 600 /tmp/scherff-agent/agent.json
SCHERFF_DIR=/tmp/scherff-agent bun packages/agent/bin/scherff-agent.ts
```

`agent.json` yoksa, geçersizse ya da başka kullanıcılar tarafından okunabiliyorsa ajan başlamaz (`chmod 600` kullanın). `SIGINT` ve `SIGTERM` ile durur.

Ajanın yazdığı her şey ev klasöründedir: `daemon.sock` (sarmalayıcı, kanca ve köprü için yerel soket), `daemon.log`, `state.json`, `inbox/`, `handoff/` ve hesap başına klasörler. Aynı makinede birden çok ajan, her birinin kendi `SCHERFF_DIR` ve `tmuxPrefix` değeri olduğu sürece çalışır.

## Bağlantı davranışı

- Ajan `hubUrl` adresine `Authorization: Bearer <token>` ile bağlanır ve ilk mesaj olarak `hello` gönderir. `hello.protocol` protokol sürümünü taşır.
- `@scherff/protocol` içindeki bekleme adımlarıyla yeniden bağlanır ve her bağlantıda oturumlarını yeniden duyurur.
- Hub'a 30 saniyede bir ping atar; iki pong kaçarsa bağlantıyı bırakır.
- Hub bağlantıyı 4426 koduyla (protokol uyuşmazlığı) kapatırsa ajan yeniden bağlanmayı bırakır ve hub'dan `eski` ya da `yeni` olduğunu günlüğe yazar. Sürümlerin eşleşmesi için ajanı ya da hub'ı güncelleyin, sonra ajanı yeniden başlatın.

## Ayar alanları

Zorunlu:

| Alan        | Anlamı                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------- |
| `hubUrl`    | Hub'ın WebSocket adresi. `wss://` olmalı; düz `ws://` yalnızca `localhost`, `127.x.x.x` ve `[::1]` için kabul edilir. |
| `machineId` | Bu makinenin hub'daki kalıcı kimliği. Yalnızca harf, rakam, `_` ve `-`.                                               |
| `token`     | Hub'ın bu makine için verdiği gizli anahtar.                                                                          |
| `name`      | Kullanıcılara gösterilen ad.                                                                                          |

İsteğe bağlı:

| Alan           | Varsayılan  | Anlamı                                                                                                                                                                                                                                                                                        |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `favorites`    | `[]`        | Oturumların başlayabileceği klasörler: `{ "label", "path", "repo"? }`. `repo`, depo eşitlemede kullanılan git adresidir. Hub bir depoyu klonlayınca ajan kendisi giriş ekler.                                                                                                                 |
| `reposDir`     | yok         | Hub'ın depo klonlayabileceği mutlak klasör. Bu olmadan hub'dan depo eklemek reddedilir.                                                                                                                                                                                                       |
| `keepAwake`    | `false`     | Bir oturum canlıyken makineyi uyanık tutar (yalnızca macOS; başka sistemde bu ayarla ajan başlamaz).                                                                                                                                                                                          |
| `subagents`    | aşağıda     | `{ "maxListed": 8, "tailBytes": 65536 }`: kaç çalışan alt ajanın listelendiği ve her kaydın ne kadarının okunduğu.                                                                                                                                                                            |
| `rollover`     | yok         | `{ "thresholdTokens", "helloTimeoutMs" }`. Bir oturumun bağlamı `thresholdTokens` değerine ulaşınca ajan ondan bir devir notu ister ve aynı hesapta yeni bir oturumla devam eder; `helloTimeoutMs` yeni oturum için bekleme süresidir.                                                        |
| `sessionPath`  | yok         | Başlatılan oturumlara ve giriş akışlarına verilen `PATH` değeri; araçların varsayılan yolda olmadığı makineler için.                                                                                                                                                                          |
| `contextLimit` | modele göre | Bağlam göstergesinde kullanılan bağlam penceresi boyutunu (token) değiştirir.                                                                                                                                                                                                                 |
| `trustedDirs`  | yok         | Mutlak klasörler. Bunların içinde başlayan oturumlar klasör güven sorusunu atlar.                                                                                                                                                                                                             |
| `accounts`     | `[]`        | Ek Claude hesapları: `{ "id", "email"? }`. Hesap eklenip kaldırılınca ajan tarafından güncellenir.                                                                                                                                                                                            |
| `locale`       | `LANG`'den  | `en` ya da `tr`. Ajanın kendi terminal çıktısının dili. Yoksa `tr` ile başlayan bir `LANG` `tr`, diğerleri `en` seçer.                                                                                                                                                                        |
| `tmuxPrefix`   | `scherff-`  | Ajanın oluşturduğu tmux oturum adlarının öneki.                                                                                                                                                                                                                                               |
| `providers`    | `[]`        | Agent Client Protocol (ACP) konuşan ek ajanlar. Bkz. [Sağlayıcılar](#sağlayıcılar).                                                                                                                                                                                                           |
| `acp`          | aşağıda     | `{ "flushMs": 1500, "killMs": 5000, "keepDays": 60 }`: akan yanıtların konuşmaya ne sıklıkla yazıldığı, bir sağlayıcı sürecinin `SIGTERM` sonrası kapanmak için ne kadar süre aldığı (sonra öldürülür) ve biten bir oturumun geçmiş oturum listesinde kaç gün kaldığı (`null` hepsini tutar). |

### Sağlayıcılar

Her `providers` girdisi, oturum klasöründe bir ACP ajanını alt süreç olarak başlatır. Başka bir ajan eklemek tek girdidir. `claude` kimliği yerleşik sağlayıcı için ayrılmıştır ve onay modu olarak `yolo` kabul edilmez; kimlikler küçük harf, rakam, `_` ve `-` içerir ve benzersiz olmalıdır.

| Alan              | Varsayılan | Anlamı                                                                                                            |
| ----------------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`              | zorunlu    | Telde taşınan sağlayıcı kimliği.                                                                                  |
| `label`           | zorunlu    | Kullanıcılara gösterilen ad.                                                                                      |
| `cmd`             | zorunlu    | Ajanı başlatan komut ve argümanlar, örneğin `["gemini", "--acp"]`.                                                |
| `env`             | yok        | Süreç için ek ortam değişkenleri.                                                                                 |
| `loginCommand`    | yok        | "Giriş yapılmamış" iletisinde adı geçen komut. Yoksa `cmd` içindeki programın adı görünür.                        |
| `model`           | yok        | Her yeni oturumda ayarlanan model kimliği. Boşsa ajanın kendi varsayılanı kalır (Gemini: `auto`).                 |
| `approvalMode`    | `default`  | Her yeni oturumda ayarlanan mod; ajanın sunduğu modlardan biri olmalı. `yolo` reddedilir: her araç çağrısı sorar. |
| `resume`          | `false`    | Ajanın kayıtlı bir oturumu yükleyebildiğini (`loadSession`) bildirir; hub devam etmeyi yalnızca o zaman sunar.    |
| `maxSessions`     | yok        | Bu sağlayıcının aynı anda en çok oturumu; `null` ya da boş sınır yok demektir.                                    |
| `initTimeoutMs`   | `30000`    | Ajanın `initialize` isteğine ne kadar bekleneceği (Gemini 8-20 sn sürer).                                         |
| `promptTimeoutMs` | yok        | Tek bir turun en uzun süresi; `null` ya da boş sınır yok demektir.                                                |
| `login`           | yok        | Kontrol konuşmasından giriş, aşağıya bakın.                                                                       |
| `usage`           | yok        | Limitleri ve giriş durumunu bildiren komut, bkz. [Kullanım ve limitler](#kullanım-ve-limitler).                   |
| `accounts`        | yok        | Bu sağlayıcının birden çok hesabı, bkz. [Sağlayıcı başına birden çok hesap](#sağlayıcı-başına-birden-çok-hesap).  |

```json
{ "id": "gemini", "label": "Gemini", "cmd": ["agy", "acp"], "resume": true }
```

Gemini CLI, 18 Haziran 2026'da kişisel Google hesaplarını kabul etmeyi bıraktı; yerine Google'ın Antigravity CLI aracı (`agy`, burada 1.5.27) geldi ve `agy acp` ile ACP konuşur. `loadSession` bildirdiği için onda `resume` değeri `true` olur. `resume: true` iken ajan başlattığı her oturumun kimliğini durum dosyasında tutar, bunları klasör başına geçmiş oturum olarak listeler, birini `session/load` ile sürdürür (yeniden oynatılan geçmiş tekrar gönderilmez) ve ajan yeniden başlayınca açık olan oturumları yeniden yükler. Ajan `loadSession` bildirmezse ya da yükleme başarısız olursa devam etme `resume_failed` ile biter.

#### Panelden ekleme

Santral → Hesaplar → Hesap ekle → "Kendi ajanım (ACP)" aynı işi `agent.json` dosyasını düzenlemeden yapar. Ad, makine, komut ve gerekiyorsa gizli değerler girilir. Komut kabuktan geçmez; boru ve yönlendirme işaretleri reddedilir.

- "Dene ve kaydet" komutu boş bir geçici klasörde açar, oturum ister ve kapatır. Olmazsa hiçbir şey kaydedilmez ve nedeni gösterilir.
- Ajanın kendi izin kipleri satırında listelenir. `default` varsa o seçilir. Yoksa siz birini seçene kadar oturum açılamaz. `yolo` hiç listelenmez, kip bildirmeyen ajan reddedilir.
- Komut ve gizli değerler o makinede `<scherffHome>/own-agents.json` dosyasında durur (izin 600). Hub'dan geçer ama orada saklanmaz ve bir daha gösterilmez.
- Açık oturumu olan ajan kaldırılamaz.

`login`, ajanı bu makinede kontrol konuşmasından giriş yaptıran etkileşimli bir komutu anlatır (bkz. [Kontrol konuşmasından giriş](#kontrol-konuşmasından-giriş)):

| Alan                   | Varsayılan | Anlamı                                                                                                                                                                                                           |
| ---------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cmd`                  | zorunlu    | Özel bir terminal bölmesinde çalışan komut, örneğin `["gemini"]`.                                                                                                                                                |
| `env`                  | zorunlu    | Onun ortamı, örneğin `{ "NO_BROWSER": "true" }`.                                                                                                                                                                 |
| `urlPattern`           | zorunlu    | Ekrandaki giriş bağlantısını bulan düzenli ifade.                                                                                                                                                                |
| `codePrompt`           | nota bakın | Sahibin giriş sayfasından getirdiği tek kullanımlık kodu isteyen satırın düzenli ifadesi.                                                                                                                        |
| `userCodePattern`      | nota bakın | Kodu kendisi gösteren girişler için: o kodu bulan düzenli ifade. Panel kodu bağlantının yanında gösterir, pencereye bir şey yazılmaz. `codePrompt` ile `userCodePattern`'dan tam olarak birini verin.            |
| `successPattern`       | zorunlu    | Girişin başarılı olduğunu gösteren düzenli ifade.                                                                                                                                                                |
| `emailPattern`         | yok        | Başarılı girişten sonra ekrandan hesabın e-posta adresini okuyan, tek yakalama grubu olan düzenli ifade.                                                                                                         |
| `failPattern`          | zorunlu    | Girişin başarısız olduğunu gösteren düzenli ifade.                                                                                                                                                               |
| `answers`              | `[]`       | En çok 8 `{ "pattern", "keys" }` girdisi: bağlantı görünmeden önce ekran `pattern` ile eşleşirse ajan `keys` tuşlarına (tmux tuş adları, en çok 8, örneğin `["Enter"]`) o ekranın her görünüşünde bir kez basar. |
| `firstScreenTimeoutMs` | `30000`    | İlk ekran ne bağlantıyla ne de bir yanıtla eşleşirse, girişin ekranın son satırıyla başarısız olmasından önceki bekleme.                                                                                         |
| `timeoutMs`            | `300000`   | Sahibin işi bitirmesi için bekleme süresi.                                                                                                                                                                       |

```json
{
  "id": "gemini",
  "label": "Gemini",
  "cmd": ["agy", "acp"],
  "resume": true,
  "login": {
    "cmd": ["agy", "acp", "--login"],
    "env": {},
    "urlPattern": "https://accounts\\.google\\.com/\\S+",
    "codePrompt": "paste the authorization code",
    "successPattern": "Logged in as",
    "failPattern": "couldn't log in.*"
  }
}
```

### Kontrol konuşmasından giriş

Scherff hiçbir kimlik bilgisi saklamaz. Bir başlatma, sağlayıcı giriş yapmadığı için başarısız olursa sahibe sağlayıcıyı ve makineyi söyleyen tek bir satır gider. Sağlayıcının `login` bloğu varsa o satırda bir `Giriş yap` düğmesi de olur. Ajan o zaman `login.cmd` komutunu, ayrı bir tmux sunucusunda özel bir bölmede çalıştırır (soket `<tmuxPrefix>login`, yani `tmux -L scherff-login ls` ile görünür; oturum bölmeleri varsayılan sunucuda kalır, eski giriş bölmeleri, varsayılan sunucudakiler dahil, ajan başlarken silinir), bağlantıyı `urlPattern` ile bulur ve kontrol konuşmasına gönderir. Sahibi bağlantıyı telefonda açar, Google ile giriş yapar ve tek kullanımlık kodu kontrol konuşmasına yapıştırır. Ajan kodu bölmeye yazar, `successPattern` ya da `failPattern` için (veya `timeoutMs` dolana kadar) bekler, bölmeyi siler ve sonucu bildirir; kart bir onay işaretine ya da çarpıya döner. Kod yalnızca bir kez geçer: günlüğe yazılmaz, saklanmaz, yansıtılmaz ve onu taşıyan mesaj silinir.

Ekran metinleri koda değil ayara aittir. Gemini'nin girişte gösterdiği ilk kullanım onayı ya da başka bir ek soru, ajan değiştirilerek değil, bir `answers` girdisi eklenerek ya da desenler ayarlanarak aşılır. `agy acp --login` bağlantıyı yazar, kodu okur ve çıkar; ajan son ekranını okuyana kadar bölme durur, bu yüzden sonuç satırından hemen sonra çıkan bir program o satıra göre değerlendirilir.

### Kullanım ve limitler

`usage`, sağlayıcının limitlerini ve giriş durumunu panelde ve Telegram'da gösterir. Ajan komutu arada bir (bir hatadan sonra daha sık), sorduğu hesabın ortamıyla çalıştırır ve her limit için sıfırlanma saatiyle bir çubuk gösterir.

| Alan        | Varsayılan | Anlamı                                                                                            |
| ----------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `cmd`       | zorunlu    | Kullanımı yazdıran komut, örneğin `["/Users/you/.local/bin/agy", "usage", "--json"]`.             |
| `format`    | zorunlu    | Çıktı ayrıştırıcısının adı: `antigravity` ya da `codex`.                                          |
| `timeoutMs` | `20000`    | Komutun en uzun çalışma süresi (en çok 120000). Zaman aşımı hatadır, "giriş yok" cevabı sayılmaz. |

`format: "antigravity"` ile JSON'daki her grubun her kovası bir limit olur (etiket olarak grup adı, pencere, kullanılan pay, sıfırlanma saati). Çıktısında "sign in" geçen sıfırdan farklı bir çıkış kodu "giriş yapılmamış" demektir; başka her hata hata olarak gösterilir. Komut kota harcamaz. Mutlak yol kullanın: ajanın `PATH` değeri çoğu zaman kabuğunuzunkinden kısadır (ya da `sessionPath` ayarlayın).

Modele özel işaretli limitler (Claude'un tek bir model için ayrı limiti, örneğin Fable) yalnızca gösterilir: hub'ın kota seviyesini hiçbir zaman yükseltmez, devri (rollover) tetiklemez. Bir limit bitince ajan kendiliğinden hesap değiştirmez.

`login.emailPattern`, giriş başarılı olunca e-posta adresini okur, örneğin `"Logged in as (\\S+?)\\.?\\s*$"` (tek yakalama grubu; son ekrana satır satır uygulanır). Adres hesapla birlikte `agent.json` içinde saklanır ve panelde ve Telegram'da gösterilir. Eşleşme olmayan bir varsayılan hesap girişi yine de giriş yapılmış sayılır, ama yeni hesap eklerken e-posta bulunamazsa ekleme başarısız olur (aşağıya bakın). Bu özellikten önce yapılmış bir girişin kaydında e-posta yoktur: yeniden giriş yapın ya da elle yazın:

```json
{ "accounts": [{ "id": "default", "provider": "gemini", "email": "you@example.com" }] }
```

### Sağlayıcı başına birden çok hesap

`accounts` bloğu, bir makinenin bir ACP sağlayıcısının birden çok hesabını, her biri kendi oturumunda ve hatta aynı anda çalıştırmasını sağlar. İlk hesap her zaman **varsayılan hesaptır**: ajanın çalıştığı kullanıcının gerçek `HOME` klasörü, dokunulmadan. Eklediğiniz her hesap kendi `HOME` klasörünü alır.

| Alan                | Varsayılan | Anlamı                                                                                                                                                |
| ------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolation`         | zorunlu    | Yalnızca `"home"`: hesap kendi `HOME` klasörüyle çalışır.                                                                                             |
| `private`           | `[]`       | `HOME`'a göre yollar; her hesabın evinde bağlantı yerine gerçek klasör olurlar, böylece her hesap orada kendi verisini tutar (örneğin `.gemini`).     |
| `shared`            | `[]`       | Bir `private` yolun içindeki yollar; gerçek `HOME`'daki aynı yola bağlantı olurlar, böylece her hesap aynı dosyaları görür (örneğin konuşma geçmişi). |
| `envFrom`           | `{}`       | Değeri bir komuttan gelen ortam değişkenleri, örneğin `{ "GH_TOKEN": ["gh", "auth", "token"] }`: değişken adı ve komut ile argümanları.               |
| `keychainTimeoutMs` | `10000`    | Her `security` çağrısının süre sınırı (macOS), en çok 60000.                                                                                          |
| `envFromTimeoutMs`  | `10000`    | Her `envFrom` komutunun süre sınırı, en çok 60000.                                                                                                    |

Yollar göreli olmalı, `..` içermemelidir. Hiçbir `private` yolun içinde olmayan bir `shared` yol, ajan başlarken reddedilir.

Gemini için tam bir örnek (Antigravity CLI, macOS):

```json
{
  "id": "gemini",
  "label": "Gemini",
  "cmd": ["/Users/you/.local/bin/agy", "acp"],
  "resume": true,
  "login": {
    "cmd": ["/Users/you/.local/bin/agy", "acp", "--login"],
    "env": {},
    "urlPattern": "https://accounts\\.google\\.com/\\S+",
    "codePrompt": "paste the authorization code",
    "successPattern": "Logged in as",
    "failPattern": "couldn't log in.*",
    "emailPattern": "Logged in as (\\S+?)\\.?\\s*$"
  },
  "usage": { "cmd": ["/Users/you/.local/bin/agy", "usage", "--json"], "format": "antigravity" },
  "accounts": {
    "isolation": "home",
    "private": [".gemini"],
    "shared": [".gemini/antigravity-cli/conversations", ".gemini/antigravity-cli/conversation_summaries.db", ".gemini/antigravity-cli/brain"],
    "envFrom": { "GH_TOKEN": ["gh", "auth", "token"] }
  }
}
```

#### Nasıl çalışır

- **Hesap nerede durur.** `<scherffHome>/accounts/<id>/` (izin 700; `<id>` sekiz rastgele onaltılık rakamdır), hesabın `HOME` klasörü `home/` içindedir. Hesap `agent.json` içinde `accounts` altında `{ "id", "provider", "email" }` olarak listelenir; `provider` olmayan girdiler Claude'a aittir.
- **Ayna.** Her başlatmadan önce ajan `home/` klasörünü gerçek `HOME` klasörünüze benzetir: üst düzeydeki her öğe gerçeğine bir bağlantı olur, böylece git ayarları, ssh anahtarları ve komut satırı araçları çalışmaya devam eder. Atlananlar: `.Trash`, `private` yollar ve `Library` içinde `Keychains` ile `Preferences` klasörleri. `Library` ve `Library/Preferences` bağlantılarla dolu gerçek klasörlerdir, yalnızca `Library/Preferences/com.apple.security.plist` dosyası dışında. Gerçek evdeki yeni öğeler bir sonraki başlatmada bağlanır, hedefi kaybolan bağlantılar silinir. Yalnızca ajanın yaptığı bağlantılara dokunulur; gerçek bir dosya ya da klasör asla değiştirilmez. Adında boşluk olan öğeler sorun değildir.
- **private ve shared.** Bir `private` yol, hesabın evinde gerçek bir klasördür; hesap kendi ayarlarını orada tutar. İçindeki bir `shared` yol gerçek eve bağlantıdır; böylece bir hesabın yazdığı konuşma başka bir hesapla sürdürülebilir. Siz yazmadıkça hiçbir şey paylaşılmaz. `.gemini` varsayılan olarak private değildir: örnekteki gibi yazın.
- **Hesabın anahtar zinciri.** macOS'ta Antigravity CLI girişini oturum açma anahtar zincirinde tutar. Hesap oluşturulurken ajan, `home/Library/Keychains/scherff.keychain-db` konumunda geçici bir anahtar zinciri yapar; rastgele parolası `<id>/keychain.pass` dosyasındadır (izin 600) ve onu o `HOME`'un tek ve varsayılan anahtar zinciri yapar. Her oturumdan, girişten ve kullanım sorgusundan önce ajan onun kilidini açar, böylece hiçbir pencere çıkmaz (her çağrı `keychainTimeoutMs` ile sınırlıdır). Gerçek anahtar zincirinizi orada görmezler, bu yüzden bir hesabın girişi başka hesap tarafından kullanılamaz. Parola dosyası ayrım sağlar, gizlilik sağlamaz: dosyalarınızı okuyabilen herkes onu da okuyabilir.
- **`envFrom`.** Belirtecini oturum açma anahtar zincirinde tutan araçlar (örneğin `gh`) geçici anahtar zincirinde bir şey bulamaz. `envFrom`, komutu her başlatmadan önce ajanın kendi (gerçek) ortamında çalıştırır ve çıktısını yalnızca o oturumun ortamına koyar; böylece `gh` ve https üzerinden `git` çalışmaya devam eder. Değerler diske ya da günlüğe asla yazılmaz. Bir komut hata verirse ya da boş çıktı verirse başlatma `envFrom <AD> failed` ile başarısız olur.
- **Giriş ve kullanım.** Giriş, kullanım komutu ve oturum hep `HOME=<hesap evi>` ile ve `envFrom` değerleriyle çalışır. Hesap eklemek, sağlayıcının `login` komutunu o evin altında özel bir terminal bölmesinde çalıştırır (yukarıda anlatılan akış) ve e-postayı `emailPattern` ile okur.
- **Hesaplar arasında ne paylaşılır.** Gerçek evden bağlanan her şey (git, ssh, editör ve kabuk ayarları, projeleriniz) ve her `shared` yol. Ayrı olanlar: sağlayıcının girişi, anahtar zinciri ve `shared` olmayan her `private` yol.

#### Kullanımı

1. Yukarıdaki blokları `agent.json` içinde sağlayıcıya ekleyin ve ajanı yeniden başlatın.
2. Panelde ya da Telegram'da makinenin hesaplarını açın, sağlayıcıyı seçin ve "Hesap ekle"ye dokunun. Google ile daha önceki gibi giriş yapın. E-posta okununca hesap limitleriyle görünür. E-posta, o sağlayıcının başka bir hesabınınkiyle aynıysa (büyük küçük harf önemsiz) giriş `duplicate` olarak reddedilir; e-posta okunamazsa ekleme başarısız olur. İki durumda da yeni klasör silinir. Aynı Google hesabını ikinci kez eklemeyi de yakalamak için varsayılan hesabın e-postasını `agent.json` içine yazın (yukarıya bakın).
3. Oturum başlatırken hesabı seçin; o makinede o sağlayıcı için en son kullanılan hesap ilk önerilir. Bir oturumda "Hesap değiştir", oturumu bitirir ve aynı klasörde aynı sağlayıcının başka bir hesabıyla sürdürür; bu, `shared` konuşma yollarına dayanır, bu yüzden araç sürümünüzde çalıştığını bir kez kontrol edin.
4. Hesabı panelden ya da Telegram'dan kaldırın. Bir oturum o hesabı kullanırken reddedilir (önce oturumları kapatın). Kaldırma, `<scherffHome>/accounts/<id>/` klasörünü anahtar zinciriyle birlikte ve `agent.json` içindeki girdiyi siler; gerçek evinize dokunulmaz.

Elle: bir hesabı kaldırmak için oturumlarını kapatın, `<scherffHome>/accounts/<id>/` klasörünü ve `agent.json` içindeki `accounts` listesinde nesnesini silin, ajanı yeniden başlatın. Bir hesabın anahtar zinciri listesine bakmak için hep onun evini verin: `HOME=<scherffHome>/accounts/<id>/home security list-keychains -d user` yalnızca `scherff.keychain-db` göstermelidir.

#### Güvenlik kuralları

- `security` komutunu yalnızca `HOME` bir hesap evine ayarlıyken çalıştırın, gerçek `HOME` ile asla: kendi anahtar zinciri listenizi değiştirir. Hesap evi gerçek ev ise ajanın kendisi `security` çalıştırmayı reddeder.
- Gerçek evinizi asla `private` içine yazmayın; `Library/Keychains` ya da `Library/Preferences/com.apple.security.plist` dosyasını bir hesaba asla bağlamayın.
- Hesaplar arasında belirteç kopyalamayın ve anahtar zincirini okumayın: onları ayrı tutmak işin amacıdır.
- Var olmayan bir anahtar zincirini kullanmaya çalışan bir araç anahtar zinciri penceresi açar ve takılır. Ajanın yaptığı her hesabın anahtar zinciri vardır, bu yüzden olmaması gerekir.

#### Hesap sınırları

- Yalnızca macOS denendi. Linux'ta anahtar zinciri adımı atlanır (Antigravity CLI o zaman girişini bir dosyaya yazar); bu doğrulanmadı.
- `gh` ve https üzerinden `git` belirteçlerini oturum açma anahtar zincirinde tutar, bu yüzden örnekteki gibi bir `envFrom` girdisi gerekir. Oturum açma anahtar zincirini okuyan diğer araçlar da aynısını ister.
- Google: kendi hesaplarınız arasında art arda geçmek kabul ediliyor. Birkaç hesabı aynı anda kullanmayı Google desteklemeyi vaat etmiyor; bunu yapıp yapmamak sizin kararınız ve sorumluluğunuzdur. Scherff bir limit bitince hiçbir zaman kendiliğinden hesap değiştirmez.
- Yalnızca `isolation: "home"` vardır. Claude hesapları kendi yolunu (`CLAUDE_CONFIG_DIR`) kullanır.
- Modele özel limitler yalnızca gösterilir; hub'ın kota seviyesine katılmaz.

#### Sorun giderme

- **Bir anahtar zinciri penceresi çıkıyor.** Hesabın anahtar zinciri yok (elle yapılmış ya da oluşturma başarısız olmuş). Hesabı kaldırıp yeniden ekleyin. `security` komutunu `HOME=<hesap evi>` olmadan asla çalıştırmayın.
- **Yeni hesapta "Please sign in".** Giriş bitmedi ya da anahtar zinciri kilitli; hesaplar ekranından yeniden giriş yapın.
- **Ekleme "no e-mail address was found" ile başarısız oluyor.** `emailPattern`, aracın girişten sonra yazdığı satırla eşleşmiyor; deseni gerçek ekranla karşılaştırın.
- **Oturumun içinde `gh` giriş yapılmadığını söylüyor.** `envFrom` içine `GH_TOKEN` girdisini ekleyin ve `gh auth token` komutunun kendi terminalinizde çalıştığını kontrol edin.
- **Başlatma `envFrom <AD> failed` ile başarısız oluyor.** Komut hatayla çıktı, hiçbir şey yazmadı ya da `envFromTimeoutMs` süresinden uzun sürdü.
- **Her Claude kancası iki kez geliyor gibi.** `~/.claude/settings.json` içindeki başka bir aracın eski genel kancası aynı sokete gönderebilir. Ajan yalnızca kendi `scherff-hook.ts` dosyasından gelen gönderimleri (ajan dizinindeki `hook-token` gizlisini taşırlar; bunu yalnızca oturuma özel kanca komutu bilir) kabul eder, gerisini yok sayar; bir şeyi düzenlemeniz gerekmez.

### Başka modelle devam et

`rollover` ayarlıysa oturum panelde ve Telegram'da "Başka modelle devam et" düğmesini sunar (panelin oturum satırında; kota doldu bildiriminde yoktur, çünkü kotası biten model devir notunu yazamaz). Kullanıcı sağlayıcıyı ve hesabı seçer, sonra "Bunun yerine geç" (eski oturum biter) ya da "Yanında aç" (eski oturum açık kalır) der. Ajan eski oturumdan devir notu ister, hedef oturumu açar, bağlanmasını bekler (`helloTimeoutMs`), notu ona verir ve yeni konuşmayı eskisine bağlar. Bir devir beklerken ikinci basış `rollover_in_progress` ile reddedilir. Hedef açılamazsa eski oturum korunur ve eski konuşmada nedenini söyleyen bir bildirim çıkar.

- **Claude oturumları** notu `<scherffHome>/handoff/<tag>.md` dosyasına yazar ve köprünün `handoff` aracını bu yolla çağırır.
- **Sağlayıcı (ACP) oturumlarına** `bin/scherff-handoff.ts` adlı küçük bir MCP sunucusu verilir. Aracın `handoff` işlevi notun metnini `note` argümanında alır, çünkü bir sağlayıcı çalışma alanının dışına yazamayabilir.
- `rollover` yeteneği yalnızca `rollover` ayarlıyken bildirilir; böylece düğme, reddedileceği makinelerde görünmez.
- `thresholdTokens` değerindeki otomatik devir aynı sağlayıcıda ve hesapta sürer. Kota bitince hesap değiştirme artık yoktur; eski `quotaLimit` kalktı, hesabı yalnızca kullanıcı "Başka hesapla devam et" ya da "Başka modelle devam et" ile değiştirir.

### Alarmlar

Her oturum, `handoff` aracının yanında bir `alarm` aracı da alır (Claude için köprüde, sağlayıcı oturumları için `bin/scherff-handoff.ts` içinde). Alarmları hub üzerinden oluşturur, listeler, duraklatır, sürdürür ve iptal eder; yanıt için `alarmReplyTimeoutSeconds` (varsayılan 30) kadar bekler. Bkz. [docs/alarms.tr.md](../../docs/alarms.tr.md).

### Bilinen sınırlar

- Bir Gemini oturumunun durdur düğmesi oturumu kapatır (alt süreç iptal edilir ve sonlandırılır). Yeni çekirdekte ayrı bir "turu kes" eylemi yoktur; çalışan bir turu durdurmanın tek yolu kapatmaktır.
- Birden çok giriş beklerken sahibin kontrol konuşmasına yazdığı sonraki metin en eskisine gider; bekleyen bir Claude hesap girişi onu önce alır.
- Bir sağlayıcı girişi sahibi tarafından iptal edilemez, yalnızca `timeoutMs` süresine bırakılır.
- Sağlayıcı oturumlarında makineler arası devir, compact, terminal ya da alt ajan listesi yoktur; düğmeleri gösterilmez ve eski bir düğme sağlayıcının bunu desteklemediğini söyler. Hesaplar ve limitler yalnızca `accounts` ya da `usage` tanımlı sağlayıcıda vardır (yukarıya bakın).
- Her araç çağrısı izin ister. Yalnızca sağlayıcının "bir kez izin ver" ve "bir kez reddet" seçenekleri düğme olarak gösterilir.

## Gerçek Gemini ile elle duman testi

Otomatik testler sahte bir ACP ajanı ve sahte bir giriş programı kullanır, hiçbir zaman `gemini` başlatmaz. Gemini CLI kurulduktan ve sağlayıcı girdisi (`login` bloğuyla) `agent.json` içine eklendikten sonra bunu gerçek makinede bir kez çalıştırın. Girişi sınamak istiyorsanız makinede önceden giriş yapmayın.

1. Santral girişi. Kontrol konuşmasında Gemini ile yeni oturum başlatın. Başlatma "giriş yapılmamış" satırı ve bir `Giriş yap` düğmesiyle başarısız olur. Düğmeye dokunun: Google bağlantısı gelir. Telefonda açın, Google ile giriş yapın, kodu kontrol konuşmasına yapıştırın. Beklenen: kodu taşıyan mesaj kaybolur ve kartta onay işareti görünür. Gemini desenlerin kapsamadığı bir onay ekranı ya da başka bir soru gösterirse sağlayıcının `login` bloğuna bir desen ekleyin; kod bunun için değiştirilmez.
2. Başlatma. Oturumu kontrol konuşmasından yeniden başlatın (yeni oturum, klasör, Gemini). `Gemini · ...` adlı bir konu açılır.
3. İstem. Konuya bir mesaj yazın. Beklenen: yanıt akarak gelir ve ardından Bitti kartı görünür.
4. İzin. Bir araç gerektiren bir şey isteyin, örneğin klasörü listelemek. Beklenen: yalnızca "bir kez izin ver" ve "reddet" düğmeli bir izin kartı; izin vermek aracı çalıştırır ve sonucunu gösterir.
5. Düşünceler. Yansıtma düzeyini Detay (tam) yapıp bir mesaj daha gönderin: düşünce metni yanıttan önce alıntı olarak görünür. Özet'e alın: düşünce metni görünmez.
6. Durdurma. Uzun bir iş gönderin, sonra durdur düğmesine dokunup onaylayın. Beklenen: oturum kapanır ve süreci kalmaz (`ps` hiçbir `gemini --acp` göstermez).
7. Kapatma. Boştaki bir oturumu panodan kapatın. Beklenen: aynısı, çökme uyarısı olmadan.
8. Yeniden başlatma ve devam. Bir oturum açıkken ajanı yeniden başlatın. Beklenen: oturum aynı konuşmada geri gelir, eski mesajlar tekrarlanmaz ve yeni bir mesaj önceki bağlamla yanıtlanır.

## Programla kullanım

```ts
import { createAgent, loadAgentConfig } from '@scherff/agent'

const home = '/tmp/scherff-agent'
const agent = createAgent({ config: loadAgentConfig(home), home })
await agent.start()
await agent.stop()
```

`createAgent`, testlerin gerçek makineye dokunmadan çalışması için bir `runtime` nesnesi (komut çalıştırıcı, saat, git, proje klasörü, kullanım sorgusu) ve ajan eklentilerinden oluşan bir `plugins` listesi kabul eder.

## Eklentiler

`agent.json` ajan eklentilerini listeleyebilir. Her girdi bir modülü (mutlak yol, ajan evine göre `.` ile başlayan yol ya da paket adı) ve isteğe bağlı seçenekleri adlandırır:

| Anahtar            | Anlamı                                                                             |
| ------------------ | ---------------------------------------------------------------------------------- |
| `plugins`          | `{ "module": "...", "options": { ... } }` listesi; varsayılan boş.                 |
| `plugins[].module` | Modül, bir ajan eklentisi döndüren `createAgentPlugin(options)` dışa aktarmalıdır. |

Ajan eklentileri başlarken yükler, dururken durdurur. Yüklenemeyen ya da `createAgentPlugin` dışa aktarmayan bir modül, ajanı modülü adlandıran bir hatayla durdurur. Bir eklenti bağlamdan `providerCommand('claude', accountId?)` isteyebilir: ajanın kendi çalıştırdığı ikili dosya ve o hesabın ortamı (`SCHERFF_TAG` ve `SCHERFF_ACCOUNT` olmadan; varsayılan hesap için miras alınan `CLAUDE_CONFIG_DIR` de olmadan). Bilinmeyen sağlayıcı ya da hesap için `undefined` döner.
