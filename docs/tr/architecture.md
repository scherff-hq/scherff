[English](../architecture.md)

# Mimari

Bu sayfa Scherff'in nasıl kurulduğunu anlatır: paketler, veri modeli, adapter arayüzü ve istemci API'si. Çekirdek, agent, SDK, istemci API'siyle web adapter'ı (4. bölüm), Telegram adapter'ı ve eklenti yükleyicisi hep uygulanmıştır. Nasıl çalıştırılacağı için [quick-start.md](quick-start.md); güvenlik özellikleri için [security.md](security.md) sayfasına bakın.

## 1. Hedefler

- Hiçbir sohbet hizmetine bağlı olmayan ve tek bir kişiye ya da kuruluma özgü hiçbir şey içermeyen bir çekirdek.
- Çekirdeğe eşit olarak bağlanan adapter'lar (web paneli, Telegram, istemci API'si üzerinden telefon uygulaması). Hiçbiri zorunlu değildir.
- Kişiye ya da kuruma özgü ihtiyaçlar çekirdeğin dışında, eklentilerde yaşar.

## 2. Depo düzeni

Tek depo, Bun workspace'leri:

```
packages/
  protocol/          hub<->agent and bridge<->agent schemas (zod), versioned
  agent/             machine agent: tmux, launcher, transcripts, account and login,
                     quota, repo sync, session handover, terminal stream,
                     bridge MCP server and hooks, ACP provider sessions
  core/              hub: session directory, conversation store, actions, event path,
                     queues, questions and permissions, plugin loader
  sdk/               adapter and plugin interfaces (types and helpers); the only
                     package external developers depend on
  client/            client state and API schemas shared by the web panel and the phone app
  ui/                the React Native Web screens used by the web panel and the phone app
  adapter-web/       web panel server, client API, pairing, push, update endpoints
  adapter-telegram/  Telegram adapter
  cli/               the `scherff` command: pair, install or remove the services, hub init, status
docs/
```

Telefon uygulaması ayrı bir depoda yaşar: [scherff-mobile](https://github.com/scherff-hq/scherff-mobile). Bu deponun istemci API'sini kullanır (`@scherff/client`, `@scherff/ui` ve `@scherff/adapter-web/api` şemaları).

### Bağımlılık kuralları

Lint ile zorlanır:

- `core` hiçbir adapter'ı tanımaz.
- Adapter'lar `sdk` ve `protocol` paketlerini içe aktarabilir, `core`'u asla. Eklentileri lint değil, eklenti API'si sınırlar.
- `agent` yalnızca `protocol`'e bağlıdır.
- `protocol` hiçbir şeye bağlı değildir; `sdk`, `protocol`'e; `core`, `protocol` ve `sdk`'ya bağlıdır; `cli` her paketi içe aktarabilir.

## 3. Çekirdek veri modeli

Tanımlayıcılar (ULID'ler) çekirdeğindir, hiçbir adapter'ın değil.

- **Konuşma (Conversation).** Bir oturumun konuşması ya da bir kontrol konuşması. Alanlar arasında başlık, makine, durum (açık ya da kapalı) ve klasör vardır.
- **Mesaj (Message).** Yazar (kullanıcı, oturum, sistem ya da eklenti), gövde, ekler, düzenlendi ve silindi bayrakları, zaman damgası.
- **Gövde biçimi.** HTML değil. Mesaj gövdesi yapılandırılmış blokların listesidir: markdown metin, kod, tablo, soru kartı, ekran görüntüsü (terminal), durum kartı, dosya. Her adapter blokları kendi ortamında çizer (Telegram HTML'i, DOM, bir mobil bileşen). "Sığan tablo kutu olur, sığmayan kart olur" gibi adapter'a özgü yerleşim kuralları o adapter'a aittir.
- **Eylem (Action).** Düğmeler dize değil, türlü eylemler taşır; örneğin `{ type: 'permission.verdict', askId, verdict: 'allow' }`. Çekirdek eylemleri kaydeder. Sıkı sınırı olan bir adapter (Telegram geri çağrı verisini 64 baytla sınırlar) kendi kısa anahtar tablosunu tutar; ortak bir geri çağrı dizesi dili yoktur. Pano eylemlerinin kimliği yoktur: adapter onları `perform { action }` ile çalıştırır, yalnızca mesaj düğmeleri kimlikle çağrılır.
- **Soru (ask), izin, bekleme kuyruğu, pano.** Çekirdek deposunda türlü kayıtlar. Pano durumu ayrıca alarmları (son çalışmalarıyla) ve sahip için alarm sınırlarını taşır; Santral bunları buradan okur ve `alarm.pause`, `alarm.resume`, `alarm.cancel`, `alarm.delete`, `alarm.archive`, `alarm.restore`, `alarm.remove`, `alarm.archiveFinished` ve `alarm.settings` eylemleriyle işlem yapar. İşler `job.archive`, `job.restore`, `job.remove` ve `job.archiveFinished` eylemlerini alır; arşivleme yalnız gizler, kaldırma `deletedAt` yazar ve veriyi tutar.
- **Alarm.** Hub'ın sahip olduğu zamanlanmış bir istem: başlık, durum (`active`, `paused`, `done`, `cancelled`), hedef (bir sohbet ya da bir makinede, klasörde, sağlayıcı ve hesapla açılacak yeni oturum), istem, zamanlama (belirli bir anda tek sefer ya da IANA saat dilimiyle cron), sonraki çalışma, çaldığında bildirim gönderip göndermediği, kimin kurduğu (sahip ya da bir oturum sohbeti) ve art arda hata sayısı.
- **Alarm çalışması.** Bir alarmın vadesi geldiğinde tam bir kez oluşturulan tek bir tekrarı: planlanan zaman, gecikme ve atlanan sayıları ve bir durum (`pending`, `waiting`, `delivering`, `delivered`, `failed`, `interrupted`, `superseded`, `missed`). Sahibin düzenlediği sınırlar ayarlar tablosunda tek bir geçersiz kılma satırı olarak tutulur. Bkz. `docs/alarms.md`.
- **Depo.** Varsayılan SQLite, isteğe bağlı PostgreSQL. Saklama süresi yapılandırılabilir.

## 4. Adapter arayüzü

```ts
interface Adapter {
  id: string
  start(ctx: AdapterContext): Promise<void>
  stop(): Promise<void>
}
```

`AdapterContext` bir adapter'ın şunları yapmasını sağlar:

- olaylara abone olmak (`conversation.*`, `message.*`, `ask.*`, `dashboard.*`);
- niyet (intent) göndermek (kullanıcı mesajı, eylem çağırma, dosya yükleme, okundu işareti);
- çekirdek tanımlayıcıları ile kendi tanımlayıcıları arasında kendi eşleme tablosunu tutmak (örneğin Telegram mesaj ve konu numaraları).

Adapter kimlikleri ve kökenleri: her adapter'ın bir `id` değeri vardır (`web`, `telegram`). Çekirdek, her niyetle birlikte çağıran adapter'ın kimliğini geçirir; böylece sakladığı bir kullanıcı mesajı `origin` olarak o kimliği taşır, ya da oturumun içinde yazılan bir istem için `terminal` taşır. `userMessage` ve `uploadFile`, saklanan mesajın kimliğiyle birlikte `{ ok: true, messageId }` yanıtlar; böylece adapter kendi mesaj numarasını ona eşleyebilir. Adapter, kendi mesajlarını geri yansıtmamak ve diğerlerinin nereden geldiğini işaretlemek için `origin` kullanır. Bir oturum konuşmasındaki kullanıcı mesajı ayrıca isteğe bağlı bir `delivery` taşır: hub onu tuttuğunda `stored`, agent onu taşıyan `inbound` komutunu onayladığında `delivered` (köprü Claude için kabul etti, ACP sağlayıcıları için tur başlatıldı); bu, modelin okuduğu anlamına gelmez. Oturum meşgulken, makinesi çevrimdışıyken (oturumları bitmeden önceki bekleme süresi) ya da oturum devredilirken tutulan metin mesajları, birleştirilmiş inbound onaylanana kadar `stored` kalır, sonra hepsi bir `message.updated` olayıyla `delivered` olur; bir rollover onları ardıla taşıdıktan sonra da böyledir. Dosya yüklemeleri tutulmaz; makine çevrimdışıyken reddedilir. Alandan önceki mesajlarda alan yoktur ve adapter'lar yalnızca `delivery` değişikliği için yansıtılmış bir mesajı düzenlememelidir (Telegram düzenlemez). Web paneli bundan bir saat, bir ya da iki tik çizer. Adapter'lar birbirinden bağımsızdır: web paneli başka bir adapter'ı hiç içe aktarmaz ya da anmaz ve Telegram adapter'ı isteğe bağlıdır (panel giriş düğmeleri yalnızca web adapter'ının komut satırı kısayollarını çalıştırır).

Özellikler:

- Tek doğruluk kaynağı çekirdektir. Bir adapter çökerse çekirdek ve diğer adapter'lar etkilenmez; döndüğünde kaçırdığı olaylara sıra numarasıyla yetişir.
- Tek bir hizmete özgü davranış (yerinde düzenlenen durum mesajları, konu açma ve kapama, indirme boyutu sınırları, hız sınırları) o adapter'ın içinde kalır.
- Web paneli ve bir mobil uygulama aynı istemci API'sini kullanır: HTTP artı bir WebSocket olay akışı. Web paneli bu API'nin ilk istemcisidir.

### İstemci API'si

Web adapter'ı istemci API'sini taban yolu (`<base>`) altında sunar; şemalar `packages/client/src/api/schemas.ts` içindeki zod nesneleridir, `@scherff/client/schemas` ve `@scherff/adapter-web/api` olarak dışa aktarılır; böylece bir mobil uygulama onları yeniden kullanabilir. Giriş sayfası ve `POST pair` dışındaki her şey bir oturum çerezi ister; anonim bir sayfa isteği `<base>login` adresine yönlendirilir, `api/` ya da `ws` altındaki her şey 401 yanıtlar. Bir çerezli yazma isteği `Origin` olarak ayarlı herkese açık origin'i taşımalıdır; her yazma isteği `application/json` ya da `multipart/form-data` olur.

Eşlenmiş bir cihaz bunun yerine `Authorization: Bearer <token>` gönderir. Bu başlıklı istek yalnızca bir cihaz isteğidir: geçersiz token 401 yanıtlar ve çerez asla denenmez, varsa `Origin` herkese açık origin'e eşit olmalıdır (yoksa sorun değil, yerel bir istemcide olduğu gibi), yanıt asla çerez ayarlamaz ve token sorgu dizesinden okunmaz. Bir cihaz, yeni eşleme bağlantısı yapmak dışında panelin yaptığı her şeyi yapar (`POST api/devices/pair` ona 403 yanıtlar). `POST pair`, `{ code, name, platform: "android", appVersion }` alır ve `{ token, device, apiVersion }` yanıtlar; giriş sınırından ayrı kendi sınırı vardır (adres başına 15 dakikada 10, saatte 600; başarılı bir eşleme sayılmaz) ve `Retry-After` ile 429 yanıtlar. Kod, `pair-codes` dosyasında özet olarak tutulan tek kullanımlık 10 dakikalık bir sırdır (`scherff-web pair-link` ya da `POST api/devices/pair` üretir); giriş bağlantısı bir eşleme kodu değildir. `GET pair`, kodu adresinin `#c=` kısmından okuyan herkese açık statik bir sayfadır (`pair.html`, asla önbelleğe alınmaz); böylece sunucu onu hiç görmez ve sayfayı açmak onu tüketmez; uygulama için bir `intent:` düğmesi (`package=` kısmını `appId` seçeneği belirler) ve tüm bağlantıyı kopyalayan bir düğme sunar. Cihaz token'ları yalnızca sha256 olarak, adapter anahtar-değer deposunun altında saklanır; `scherff-web revoke`, `auth-generation` dosyasının yanındaki ayrı bir `device-generation` dosyasını artırır, `scherff-web password` ise cihazlara dokunmaz.

`<base>api/` altındaki HTTP. Hatalar `{ code, params? }` biçimindedir; kod, sdk kataloğundaki bir bildirim kodudur.

| Yol                                                               | Amaç                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET boot`                                                        | `apiVersion` (1), dil, konuşmalar, okundu durumu, pano, tercihler, klasörler, yerleşimler ve `seq`; yani bunların tarif ettiği olay konumu.                                                                                                                                                                                                                  |
| `GET messages?conversation&before&limit`                          | Bir sayfa mesaj, en eskiden başlayarak; varsayılan 50.                                                                                                                                                                                                                                                                                                       |
| `POST intent`                                                     | Bir çekirdek niyeti: `userMessage`, `userEdit`, `invokeAction`, `perform`, `sendFiles`, `readMark`, `readMarkMany`. Gövde niyettir; yanıt sonucudur. Bir `userMessage` `clientKey` taşıyabilir (en çok 64 karakter): aynı oturumdan 10 dakika içinde gelen aynı anahtar çekirdeğe bir kez gönderilir ve ilk yanıt döndürülür (bellekte tutulur, en çok 500). |
| `POST files`, `GET files/<id>`                                    | Yükleme (protokol sınırına kadar) ve indirme; yalnızca içeriği doğrulanmış raster görüntüler satır içi sunulur.                                                                                                                                                                                                                                              |
| `POST files/stage`                                                | Tek dosyayı saklar (protokol sınırına kadar) ve `{ file }` döndürür. Ardından `sendFiles` isteği (en çok 30 `fileIds`, isteğe bağlı `caption`) saklanan dosyaları tek mesajda gönderir.                                                                                                                                                                      |
| `GET devices`, `POST devices/pair`, `devices/revoke`              | Eşlenmiş cihazlar (soran `current` işaretli), yeni bir eşleme bağlantısı (yalnızca panel) ve tek bir cihazın kaldırılması.                                                                                                                                                                                                                                   |
| `POST logout`, `POST logout-all`                                  | Yalnızca bu oturumdan ya da bu cihazdan çıkış; her panel oturumundan ve her cihazdan çıkış.                                                                                                                                                                                                                                                                  |
| `GET past-sessions?machine&cwd`                                   | Bir klasörde sürdürülebilecek oturumlar.                                                                                                                                                                                                                                                                                                                     |
| `POST term/open`, `term/input`, `term/ping`, `term/close`         | Canlı terminal; çıktı yalnızca sahibin soketinde `term.*` olayları olarak gelir.                                                                                                                                                                                                                                                                             |
| `GET prefs`, `POST prefs`                                         | Genel yalnızca-canlı anahtarı, klasör başına yalnızca-canlı ayarları, sabitlenmiş konuşmalar, dil.                                                                                                                                                                                                                                                           |
| `GET folders`, `POST folders/create`, `update`, `remove`, `place` | Klasörler ve konuşmaların onlara yerleşimi.                                                                                                                                                                                                                                                                                                                  |

Yalnızca-canlı, klasör başına üç durumdur: yalnızca canlı, hepsini göster, devral (`true`, `false`, kayıt yok olarak saklanır). Bir klasörün etkin süzgeci, klasördeki ya da bir atasındaki en yakın açık ayardır; yoksa genel anahtardır. Bu kural tek bir yerde yaşar: saf bir fonksiyon olan `liveOnly(prefs, folderId, folders)`; hem sunucu hem tarayıcı onu içe aktarır.

`<base>ws?since=<seq>` adresinde WebSocket. Her metin çerçevesi bir `kind` taşıyan JSON'dur:

- `event`: `seq` ile bir çekirdek olayı. Yeniden bağlanan istemci gördüğü son `seq` değerini verir ve kaçırdıklarını sırayla alır; adapter'ın tuttuğundan (son 2000 olay) daha eski bir `since`, bir `resync` olayıyla yanıtlanır ve istemci `boot`'u yeniden yükler. Terminal olayları yeniden oynatılmaz. Kaçırılan `dashboard.updated` olaylarından yalnızca en yenisi, bir mesajın kaçırılan düzenlemelerinden de yalnızca en yenisi gönderilir.
- `events`: yeniden bağlanan istemcinin kaçırdığı her şey tek çerçevede; böylece ekran bir kez çizilir. `?api=3` ile soran istemciye tek tek `event` çerçevelerinin yerine gönderilir.
- `prefs` ve `folders`: aynı sahibin başka bir istemcisinin yaptığı değişiklikten sonraki yeni durum.
- `devices`: bir eşleme ya da kaldırmadan sonra eşlenmiş cihaz listesi (`current` olmadan).
- `beat`: yalnızca cihaz soketlerine her 30 saniyede gönderilir; böylece istemci ölü bir bağlantıyı fark edebilir.

Ajanın işe başladığı bir mesaj `delivery: "read"` taşır. Bunu anlayan istemci REST isteklerinde `x-scherff-api: 2` başlığını, soket adresinde `?api=2` gönderir; `boot` içindeki `apiVersion` 1 kalır. Başka her istemciye hub `read` değerini `delivered` olarak yollar: REST yanıtlarında, canlı olaylarda ve yeniden bağlanınca kaçırılanlarda.

Soket, oturumu iptal edildiğinde ya da süresi dolduğunda 4401 koduyla kapatılır (komut satırından yapılan bir parola değişikliği başka bir süreçte olduğu için adapter açık soketleri düzenli olarak yeniden denetler). Bir konuşmayı bir istemcide okumak `conversation.read` yayımlar; bu, diğerlerinde okunmamışı temizler. "Tümünü okundu yap" tek bir `readMarkMany` niyeti gönderir (istemci bunu 2000'er işaretlik parçalara böler); çekirdek her okuma konumunu yalnızca ileri taşır, mesajı silinmiş işaretleri atlar ve gerçekten ilerleyen her konuşma için aynı `conversation.read` olayını bir kez yayımlar; böylece eski hub'lar ve istemciler çalışmaya devam eder. Başlıklar, rollover zincirleri ve diğer her olgu çekirdekten gelir; adapter yalnızca kendi verisini (tercihler, klasörler, yerleşimler, oturumlar) adapter anahtar-değer deposunda tutar.

## 5. Kimlik ve giriş

- Tek sahip hesabı. Model ileride birden çok kullanıcıya kapalı değildir, ama çok kullanıcılılık yapılmamıştır.
- Web paneli girişi: `scherff-web password` ile belirlenen sahip parolası (argon2id, en az 12 karakter) ya da ilk giriş ve yeni cihazlar için `scherff-web login-link` ile alınan tek kullanımlık bağlantı. Bir adapter ayrıca kendi giriş noktasını da sunabilir.
- Mobil eşleme: bir eşleme bağlantısı (`<base>pair#c=<code>`, panelden ya da `scherff-web pair-link` ile) bir cihaz token'ı verir; cihazlar listelenir ve iptal edilebilir, parola değişikliğiyle oturumdan çıkarılmaz.
- Makine token'ları özet olarak saklanır.

## 6. Eklentiler

Eklenti, yapılandırmada listelenen bir npm paketi ya da yerel bir klasördür. Bir eklenti şunları yapabilir:

- kontrol konuşmasına bölümler ya da düğmeler eklemek ve kendi konuşmalarını açmak; örneğin başka ajanların sahibe soru sormasını sağlayan bir eklenti;
- eylem türleri ve işleyicilerini tanımlamak;
- kendi arka plan işini çalıştırmak, örneğin eklenti tutamacı üzerinden hub ile konuşan küçük bir kendi sunucusu;
- agent tarafına komutlar ya da arka plan işleri eklemek; eklenti mesajları tek bir zarfta taşınır, `{ type: 'plugin', plugin, kind, payload }`, böylece protokolün eklenti başına bir türe ihtiyacı olmaz.

Nasıl yazılacağı: `docs/plugins.md`; yapılandırma anahtarları: `docs/configuration.md`. Çekirdek protokol eklentiye özel hiçbir mesaj türü içermez. Tasarım hedefi, bir eklentinin çekirdekte hiçbir değişikliğe ihtiyaç duymamasıdır.

## 7. Sağlayıcılar

Bir makine birden çok ajanın oturumunu çalıştırabilir. `claude` yerleşiktir; Agent Client Protocol (ACP) konuşan her diğer ajan, agent yapılandırmasında bir `providers` kaydıdır. Gemini (Antigravity'nin `agy acp` aracı) agent'ın içine yerleşiktir: ikili dosya bulunduğunda etkindir, bulunmadığında kurulum için sunulur (`hello.installable`, kurulumdan sonra `accounts` mesajıyla tazelenir; hub eylemi `provider.install`, yalnızca agent'ın kendi kataloğundaki kimlikleri kabul eden `providerInstall` komutunu çalıştırır). [Codex](codex.md) de yerleşiktir; agent onu npm'den sabit bir kilit dosyasıyla kendi klasörüne kurar.

- **Agent tarafından bildirilir.** `hello.providers`, sağlayıcı başına `{ id, label, capabilities }` listeler. Yetenekler bayraklardır: accounts, usage, context, handoff, rollover, compact, terminal, activity, resume, pastSessions, subagents, login. Çekirdek, Claude'u kendi tablosundan tam yetenekte tutar ve diğer her sağlayıcıyı ACP arka ucunun karşılayabildiğiyle sınırlar: `handoff`, `compact`, `terminal` ve `subagents` her zaman kapalıdır; `activity` agent'ın bildirdiği gibi kalır (ACP sağlayıcısı bildirir; alan isteğe bağlıdır, yani onsuz bir agent'ın etkinlik görünümü yoktur); `rollover` yalnızca agent bildirdiğinde açıktır (`rollover` yapılandırması vardır); `accounts` ve `usage` agent'ın bildirdiği gibi kalır (ACP sağlayıcısı, `usage` bloğu varsa `usage`'ı, `accounts` bloğu varsa `accounts`'ı bildirir). Yalnızca Claude'a özgü her eylem ve düğme bu bayraklarla kapılanır ve eski bir düğme sağlayıcı etiketiyle `not_supported` yanıtlar. Makinenin bildirmediği bir sağlayıcı için başlatma ya da sürdürme `provider_unknown` ile reddedilir; asla Claude'a düşmez. `launch`, `resume`, `session.start`, `session.resumePast` ve geçmiş oturum listesi sağlayıcıyı taşır. Protokol sürümü 4'tür (4, başlatmanın yanıtladığı etiketi ekledi); böylece eski bir agent açıkça reddedilir. `alarm` aracının alarm istek ve yanıt çerçeveleri eklemedir: bunları bilmeyen bir agent yine bağlanır, hiç alarm isteği göndermez ve ona hiç alarm yanıtı gönderilmez.
- **Süreç sahibi oturumlar.** Agent alt süreci sahiplenir (tmux paneli, pid ya da hesap yok) ve hub'ı bir Claude oturumunun ürettiğiyle aynı oturum olaylarıyla sürer: oturum anlık görüntülü sentetik `SessionStart`, `UserPromptSubmit`, `Stop` ve `SessionEnd` kancaları, `mirror` olayları ve `permission` olayları. Böylece meşgul ve boşta durumu, Bitti kartı, bekleme kuyruğu, özet ve izin kapatma çekirdekte tek yolu izler. Akışla gelen yanıt parçaları agent tarafından tek bir metin olayında toplanır; araç çağrısından önce, durmada ve her `acp.flushMs` aralığında boşaltılır. `session/load` sonrası yeniden oynatma yansıtılmaz.
- **Seçenekli izinler.** Bir izin isteği sağlayıcının seçeneklerini taşır. Çekirdek hepsini saklar ve düğme olarak yalnızca "bir kez izin ver" ve "bir kez reddet" seçeneklerini, sağlayıcının kendi adlarıyla gösterir; her araç çağrısı sorar ve `yolo` reddedilir. "Bir kez izin ver" olmayan bir istek hiçbir zaman İzin ver düğmesi göstermez. "Bir kez reddet" yoksa düz bir Reddet düğmesi gösterilir; agent onu "bir kez reddet"e, yoksa "her zaman reddet"e, o da yoksa `cancelled`'a eşler. Seçilen seçenek kimliği kararla birlikte geri gider. Bir açılış (spawn, `initialize`, oturum kurulumu, kip ve model) `acp.openDeadlineMs` süresini paylaşır; bu süre hub'ın başlatma ve sürdürme komutu zaman aşımlarının altında kalmalıdır; kaçırılan süre alt süreci öldürür ve başlatmayı başarısız kılar. Oturumu kapatmak, durdurmak ya da sürecin bitmesi açık bir isteği `cancelled` olarak yanıtlar.
- **Her zaman kabul et.** Seçenek taşıyan ve "bir kez izin ver" seçeneği olan bir kartın üçüncü bir düğmesi vardır: "Her zaman kabul et" (sağlayıcının "her zaman izin ver"i gizli kalır). O isteğe "bir kez izin ver" seçeneğiyle izin verir ve yalnızca o konuşma için otomatik kabulü açar. Açıkken, konuşmanın "bir kez izin ver" sunan her isteği hub tarafından hemen o seçenekle yanıtlanır: kart yok, bildirim yok. Onsuz bir istek ya da başarısız olan bir karar komutu kartı her zamanki gibi gösterir. Bayrak, hub ayarlarında konuşma kimliği altında saklanır (`autoAccept.<id>`); böylece hub ve agent yeniden başlatmalarından ve sürdürmeden sağ çıkar, rollover ardılı ise kapalı başlar. Açmak, konuşmanın diğer açık izinlerini de yanıtlar ve her değişiklikte bir bildirim gönderilir. Pano oturum kaydı `autoAccept`'i yalnızca Claude dışındaki sağlayıcılar için taşır; sohbetin daha fazla menüsü onu `session.autoAccept` eylemiyle değiştirir.
- **Düşünceler.** Bir sağlayıcının düşünme metni bir `thought` yansıtma olayıdır; yalnızca yansıtma düzeyi tam olduğunda alıntı bloğu olarak gösterilir, özet ya da metin düzeyinde asla. Claude'un düşünme yolu değişmez.
- **Giriş sahibin kalır.** Scherff kimlik bilgisi saklamaz. Giriş yapmamış bir sağlayıcı başlatmayı tek bir `provider_auth` satırıyla başarısız kılar; bir `login` bloğu varsa sahip kontrol konuşmasından giriş yapabilir: agent, giriş komutunu ayrılmış bir tmux sunucusunun özel bir panelinde çalıştırır (soket `<tmuxPrefix>login`, oturumları tutan sunucu asla), bağlantı kontrol konuşmasına gider, sahibin sonraki metni tek kullanımlık koddur; agent onu yazar ve sonucu bildirir. Kod günlüğe yazılmaz, saklanmaz ya da yansıtılmaz ve mesajı silinir.
- **Sürdürme.** Agent durumunda `tag -> { provider, session id, folder, title }` tutar, bunları klasör ve sağlayıcı başına geçmiş oturumlar olarak listeler ve birini `session/load` ile sürdürür (agent yeniden başladığında açık olan oturumlar için de). Yükleme başarısız olursa konuşma `resume_failed` ile kapatılır.
- **Durdurma.** Durdur düğmesi bir sağlayıcı oturumunu kapatır; çalışan bir tur için ayrı bir kesme yoktur.
- **ACP sağlayıcılarının hesapları ve kullanımı.** Agent her sağlayıcının hesaplarını `hello.providerAccounts` içinde (`{ provider, id, isDefault, email?, loggedIn? }`), sınırları `usage` mesajının `providerEntries` alanında (sağlayıcı ve hesap başına bir kayıt, her biri kendi `UsageLimit` listesiyle) bildirir; çekirdek bunları sağlayıcının hesap görünümü için kullanır ve `accounts`/`usage`'ı Claude için tutar. Hesap `(provider, id)` ile adreslenir; `default`, her sağlayıcının kendi varsayılan hesabının yalın kimliği olarak kalır ve `agent.json` içinde `provider`'sız bir kayıt Claude hesabıdır. Eklenen her hesap kendi `HOME`'uyla çalışır (gerçek ana klasörün aynası, bir çizik anahtar zinciri, `envFrom` sırları); bkz. `packages/agent/README.md`. Hesap değiştirme yalnızca tek bir sağlayıcı içinde çalışır. Modele özgü sınırlar (bir sınırda `scoped: true`, örneğin Claude'un Fable sınırı) yalnızca gösterim içindir: hub'ın kota düzeyini yükseltmez ya da rollover tetiklemez ve hiçbir şey hesabı kendiliğinden değiştirmez.
- **Başka modelle devam et.** Sağlayıcısı `rollover` bildiren bir oturum başka bir sağlayıcıda ya da hesapta sürdürülebilir: kullanıcı hedefi ve "değiştir" (eski oturum biter) ya da "yanına" (açık kalır) seçeneğini seçer. Agent eski oturumdan bir devir notu ister (Claude için bir dosya, ACP sağlayıcısı için bir `handoff` MCP aracının `note` argümanı), hedefi açar, hello'sunu bekler ve notu ona verir. Biri beklerken ikinci bir başlangıç reddedilir (`rollover_in_progress`); açılamayan bir hedef eski oturumu korur ve agent `rolloverFailed` gönderir; hub bunu eski konuşmada bir bildirim olarak gösterir. Kota bildirimi bunu sunmaz ve kotaya göre eski hesap değiştirme kalkmıştır.
- **Mesaj zamanı.** Agent, bir oturuma ilettiği her kullanıcı mesajına makinenin yerel saat diliminde oturuma ulaştığı zamanı ekler (hub'ın oturum meşgulken ya da çevrimdışıyken beklettiği mesaj sonunda iletildiğinde damgalanır): Claude Code kanal etiketinin meta niteliği olarak `delivered` (ofsetli ISO 8601) ve `tz` (IANA dilimi) alır, ACP sağlayıcıları isteminin başında `[message delivered at ... (dilim); use as the current time when it arrived]` biçiminde bir metin bloğu alır (etkinlik görünümü, hook'lar ve oturum başlığı düz metni korur). Devir ve rollover istemleri de aynı yoldan gittiği için damgalanır. Köprü yönergeleri modele `delivered` değerini mesajın geldiği andaki güncel zaman olarak kullanmasını söyler; ACP sağlayıcıları ayrı bir yönerge almaz, blok kendini açıklar. Protokol değişmez: eski hub yeni agent ile, yeni hub eski agent ile çalışır.
- **Yalnızca Claude'a özgü kalan yetenekler.** Makineler arası devir, compact, terminal ve canlı terminal akışı, alt ajan listesi, `!` ve `>`.
- **Etkinlik görünümü.** Bir ACP oturumunun terminali yoktur; bu yüzden agent etkinliğini (istem, düşünceler, yanıt, komut, durum, çıktı ve fark içeren araç çağrıları, izin istekleri ve sonuçları, hatalar, tur sonu) oturum başına sınırlı bir tamponda ANSI metni olarak çizer (son 200.000 karakter, satır sınırından kesilir). Böyle bir etiket için `termOpen`, o tamponu anlık görüntü olarak içeren `{ readOnly: true }` yanıtlar ve yeni metni tmux akışıyla aynı gruplama, boyut sınırı ve akış sınırıyla `termData` olarak akıtır; oturum bitince `termEnd` gelir. Hub `term/open`'a `terminal` ya da `activity` için izin verir, salt okunur bir akışta boş olmayan her `term/input`'u `not_supported` ile reddeder (ping'ler yine de akışı canlı tutar) ve panel tuş çubuğunu gizler, bir "Yalnızca izleme" etiketi gösterir ve metni kendi genişliğine göre yeniden akıtır (metin asla sert bölünmez; böylece telefon ve masaüstü ikisi de doğru kaydırır). Sağlayıcıdan ya da araç çıktısından gelen her şey çizilmeden önce kaçış dizilerinden ve denetim karakterlerinden arındırılır; yalnızca agent'ın kendi biçem kodları gönderilir. Tampon süreçle birlikte yaşar; bu yüzden sürdürülen bir oturum boş bir görünümle başlar. Boşta toplama, ekran görüntüsü ve compact yalnızca `terminal`'i kullanmaya devam eder.

## 8. Çekirdekte kalan özellikler

Birden çok makinedeki hub ve agent'lar; oturumları açma, kapama, sürdürme ve devretme (bağlam devri dahil); soruları ve izin isteklerini aktarma; iki yönlü dosya aktarımı; hesaplar, giriş ve kota; oturum meşgulken gönderilen mesajlar için kuyruk; ekran görüntüleri ve canlı terminal; boştaki oturumları kapatma; oturum geçmişi; alt ajan listesi; makineler arası depo eşitleme; zamanlanmış alarmlar (`docs/alarms.md`); web paneli.
