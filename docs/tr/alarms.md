[English](../alarms.md)

# Alarmlar

Alarm, hub'ın sonra bir kez ya da belirli aralıklarla teslim ettiği bir istemdir (prompt). Hub alarmı kendi veritabanında tutar ve zamanlamayı kendisi yapar; bu yüzden alarmı kuran oturum bitse, başka makineye devredilse ya da başka bir modele geçse de alarm çalışmaya devam eder. Alarm çalana kadar makinelerde hiçbir şey çalışmaz.

Alarm çaldığında ya var olan bir oturuma istemini yazar ya da bir klasörde yeni bir oturum açıp istemi oraya gönderir. Teslim edilen her istem, oturumun neden uyandırıldığını söyleyen tek bir satırla başlar; örneğin `[Alarm "Sabah raporu", scheduled 2026-12-15 09:00 Europe/Istanbul, late by 3 min, 2 earlier runs skipped]` (gecikme ve atlanan kısımları yalnızca doğruysa çıkar; satırın dili hub'ın `locale` ayarına göre değişir).

Alarm iki yolla kurulur: `/alarm` sohbet komutu ve oturumun çağırabildiği `alarm` aracı. Santral alarmları yalnızca gösterir ve yönetir; alarm oluşturma formu yoktur.

|                                                                          |                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![Telefon: alarm listesi](../images/tr/alarms-phone.webp)                | ![Masaüstü: alarm listesi](../images/tr/alarms-desktop.webp)                |
| ![Telefon: arşivlenmiş alarmlar](../images/tr/alarms-archive-phone.webp) | ![Masaüstü: arşivlenmiş alarmlar](../images/tr/alarms-archive-desktop.webp) |

Telefonda (solda) ve masaüstünde (sağda) alarmlar: tek seferlik ve yinelenen alarmlar, duraklatılmış bir alarm ve arşiv. Ekran görüntüleri uydurma demo verisi gösterir.

## `/alarm` komutu

Bir oturumun sohbetine ya da kontrol sohbetine yazılır; web panelinden, telefon uygulamasından ya da Telegram'dan. Telegram'da `/alarm@botunuz list` de çalışır. Komutu hub kendisi okur, bu yüzden her yerde aynı davranır.

```
/alarm <ne zaman> [bayraklar] <istem>
/alarm list
/alarm cancel <numara ya da id>
/alarm pause <numara ya da id>
/alarm resume <numara ya da id>
```

Anahtar sözcüklerde büyük küçük harf fark etmez. Zamanlama sözcüklerinden ve bayraklardan sonra gelen her şey istemdir ve istem zorunludur. Komut sözcükleri (`in`, `at`, `every`, `list`...) İngilizce kalır.

### Ne zaman

| Biçim                       | Anlamı                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `in 30m`, `in 2h`, `in 1d`  | Bir kez, o kadar süre sonra.                                                                |
| `at 2026-12-15 09:00`       | Bir kez, alarmın saat diliminde o yerel saatte (saniye de yazılabilir: `09:00:30`).         |
| `at 2026-12-15T09:00+01:00` | Bir kez, tam o anda; fark (offset) ya da `Z` onu her saat diliminden bağımsız yapar.        |
| `every hour`                | Her saat başı (`0 * * * *`).                                                                |
| `every 15m`                 | Her 15 dakikada (`*/15 * * * *`). Dakika sayısı 60'ı tam bölmelidir; `every 7m` reddedilir. |
| `daily 09:00`               | Her gün o saatte (`0 9 * * *`).                                                             |
| `weekdays 09:30`            | Pazartesiden cumaya (`30 9 * * 1-5`).                                                       |
| `weekly mon 08:00`          | Her hafta o gün (`mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`) o saatte (`0 8 * * 1`).   |
| `cron "0 */2 * * *"`        | Beş alanlı cron ifadesi: dakika, saat, ayın günü, ay, haftanın günü. Tırnak şarttır.        |

Yanıt ve `alarm` aracı kayıtlı cron metnini gösterir. Onu "her saat" gibi sözcüklere yalnızca Santral çevirir.

### Bayraklar

Bayraklar zamanlama ile istem arasına yazılır. Boşluk içeren değer tırnak ister.

| Bayrak              | Anlamı                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--new <klasör>`    | Her çalışmada bu sohbete yazmak yerine yeni bir oturum açar. Klasör mutlak bir yol ya da makinenin sık kullanılan klasörlerinden birinin etiketidir; bilinmeyen etiket reddedilir.         |
| `--machine <id>`    | `--new` için makine. Bir oturumda varsayılanı oturumun makinesidir ve yalnızca `--new` ile birlikte kullanılabilir. Kontrol sohbetinde de zorunludur, çünkü makineyi alacak oturum yoktur. |
| `--title "<metin>"` | Listelerde görünen ad. Yoksa istemin ilk 40 karakteri (`alarms.titleChars`).                                                                                                               |
| `--quiet`           | Çaldığında anlık bildirim (push) gönderme. Sorunlar yine bildirim gönderir.                                                                                                                |
| `--tz <dilim>`      | Bu alarm için IANA saat dilimi adı. `in` ile kullanılamaz.                                                                                                                                 |

Bir oturum sohbetinde `--new` yoksa alarm aynı sohbete yazar. Kontrol sohbetinde yazılacak oturum olmadığı için `--new` şarttır; yoksa hub alarmın nerede çalışacağını söylemenizi ister.

### Örnekler

```
/alarm in 30m check the build
/alarm every hour --quiet report
/alarm daily 09:00 --title "Sabah özeti" --tz Europe/Berlin summarize the open pull requests
/alarm at 2026-12-15 09:00 remind me to renew the certificate
/alarm at 2026-12-15T09:00+01:00 remind me to renew the certificate
/alarm cron "0 */2 * * *" run the health check
/alarm weekly mon 08:00 --new demo --machine mac plan the week
/alarm list
/alarm cancel 2
/alarm pause 01JF
```

`/alarm list` bir tabloyla yanıt verir: numara, başlık, tekrar, sonraki çalışma, durum. Numara, son listenin satırını gösterir. `cancel`, `pause` ve `resume` bu numarayı ya da alarm kimliğinin (id) baş kısmını alır. Liste o arada değiştiyse ya da kimlik başı birden çok alarma uyuyorsa hub reddeder ve listeyi yeniden istemenizi söyler; tahmin yürütmez.

İstemi `/alarm` ile başlayan bir alarm düz metin olarak teslim edilir, komut olarak yeniden çalıştırılmaz. `/alarm`'ı hub kendisi okuduğu için komut sağlayıcıya hiç iletilmez: Claude Code'da kendi tanımladığınız bir `/alarm` gölgede kalır.

## `alarm` aracı

Oturumlara `send_file` ve `handoff` yanında `alarm` adlı tek bir MCP aracı verilir. İşlemi `action` bağımsız değişkeni seçer.

| Bağımsız değişken | Kullanıldığı yer            | Anlamı                                                                                                                                                                    |
| ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`          | hepsi                       | `create`, `list`, `cancel`, `pause` ya da `resume`.                                                                                                                       |
| `when`            | `create`                    | Tam olarak biri: `{ "in": "30m" }`, `{ "at": "2026-12-15T09:00" }` ya da `{ "cron": "0 * * * *" }`. `at` ve `cron` `"timezone"` taşıyabilir.                              |
| `prompt`          | `create`                    | Çaldığında teslim edilen metin. Kendi başına anlaşılır olmalı, çünkü alıcı oturum alarmı kuran oturumu hatırlamayabilir.                                                  |
| `title`           | `create`                    | İsteğe bağlı etiket.                                                                                                                                                      |
| `new_session`     | `create`                    | İsteğe bağlı: `{ "cwd", "machine_id", "provider", "account_id", "name" }`; yalnızca `cwd` zorunlu. Her çalışmada yeni oturum açar. `machine_id` yoksa çağıranın makinesi. |
| `notify`          | `create`                    | İsteğe bağlı; `false` değilse her çalışmada bildirim gider.                                                                                                               |
| `id`              | `cancel`, `pause`, `resume` | Alarm kimliği ya da tek anlamlı baş kısmı.                                                                                                                                |

`new_session` yoksa alarm, çağıran oturumun kendi sohbetine yazar. Bir oturum her makine ve her klasör için alarm kurabilir ve alarm hemen devreye girer: sahibine kontrol sohbetinde hangi oturumun hangi alarmı kurduğunu söyleyen bir mesaj gider. Bir oturum yalnızca kendi zincirinin (kendisi ve kendisinden devam edilen oturumlar) kurduğu alarmları görür ve yönetir. Araç düz metinle alarm kimliğini, başlığı, cron metnini ve sonraki çalışmayı yanıtlar; ret, bildirim koduyla bir hata olarak döner.

### Asla iki kez değil

Bir alarm asla iki kez kurulmaz ve aynı zaman için asla iki kez çalmaz.

- **Yeniden denenen kurma.** Her kurma isteği bir istek kimliği taşır. Hub geç yanıt verirse ajan aynı kimlikle en çok iki kez daha sorar ve hub yeni alarm yapmak yerine zaten yaptığını döndürür. Ajan yine yanıt alamazsa araç oturuma alarmın zaten kurulmuş olabileceğini söyler ve yeniden kurmadan önce `list` çağırmasını ister.
- **Aynı alarm.** Canlı (etkin ya da duraklatılmış) bir alarmla aynı hedefe (sohbet ya da makine ve klasör), aynı zamana ve aynı isteme sahip kurma isteği, var olan alarmı gösteren `alarm_duplicate` ile reddedilir (var olan duraklatılmışsa `alarm_duplicate_paused`). Sohbet hedefi, devam ettirilen oturum zincirinin ilk oturumuna göre karşılaştırılır; istemlerde boşluklar birleştirilir, cron ifadeleri ve saat dilimleri çaldıkları anlara göre karşılaştırılır ve aralarında on dakikadan az olan iki tek seferlik zaman aynı sayılır. Telefondan aynı istemci anahtarıyla yeniden gönderilen `/alarm`, hub yeniden başlasa bile ilk alarmı döndürür. Bu araç için, `/alarm` için ve alarm kurmanın her yolu için geçerlidir; hem hub'ın kurma kilidi hem de veritabanındaki benzersiz dizin bunu zorlar.
- **Çalışma başına tek teslim.** Her zamanlanmış zaman için çalışma bir kez alınır ve yalnızca bekleyen ya da sırada durumundan teslim ediliyor durumuna geçer; zamanlayıcı, süpürme, yeniden bağlanma ve yeniden başlatma onu iki kez teslim edemez. Teslimin ulaşıp ulaşmadığı anlaşılamazsa (zaman aşımı, hata ya da ortada yeniden başlatma) çalışma başarısız işaretlenir, teslimin doğrulanamadığını ve "oturuma ulaşıp ulaşmadığı bilinmiyor" olduğunu söyleyen bir bildirim gelir ve bir daha gönderilmez.

## Santral

Santral'de oturumlardan sonra bir Alarmlar kartı vardır. Alarmları üç grupta listeler (etkin, duraklatılmış, bitmiş ve iptal edilmiş); her birinde kimin kurduğu, makine, ne sıklıkla çaldığı, sonraki ve son çalışma görünür (geç, atlanan, kuyrukta, kaçırılan ve yarıda kalan çalışmalar işaretlenir). Her alarm duraklatılabilir, sürdürülebilir, iptal edilebilir ya da silinebilir (silme yalnızca bitmiş ve iptal edilmişlerde, onaydan sonra). Oluşturma formu yoktur: alarmı `/alarm` ile kurun ya da bir oturuma kurdurun.

Sahip ayrıca aşağıdaki tablodaki her sınır için bir Sınırlar paneli görür: her değerin yanında `hub.json`'dan gelen varsayılan, alan başına sıfırlama ve bir Kaydet düğmesi bulunur. Birbiriyle tutarsız değerler (pozitif tam sayı olmayanlar ya da oturum başına sınırın toplamdan büyük olması) reddedilir ve hiçbir şey kaydedilmez.

## Saat dilimleri

- Zamanlar tam an olarak saklanır. Saat dilimi yalnızca yerel saati ana çevirmek ve cron ifadesini değerlendirmek için önemlidir.
- Dilim, verilmişse `--tz` ya da aracın `timezone` değeridir; yoksa `hub.json`'daki `alarms.timezone`. Makinenin kendi dilimine geri dönülmez: ikisi de yoksa farksız (offset'siz) `at` ve her cron alarmı "Bu zamanlama için saat dilimi gerekli" diye reddedilir. `in` ve fark ya da `Z` taşıyan `at` yine çalışır.
- Saatlerin ileri alındığı gün var olmayan bir `at` yerel saati reddedilir. Saatler geri alınırken iki kez yaşanan saat ilk oluşunu alır. An saklandığı için sonradan dilimi değiştirmek onu kaydırmaz. Geçmişteki zaman reddedilir.
- Tek sabit dakika ve saati olan bir cron alarmı (örneğin `30 2 * * *`) saatlerin ileri alındığı günde atlanan saate denk gelirse boşluktan sonraki ilk geçerli zamanda bir kez çalışır. Saatlerin geri alındığı çakışmada bir kez çalışır. `0 * * * *` gibi aralık desenleri gerçek zamanı izler; bu yüzden çakışmanın iki gerçek saati de çalar.

## Alarm vakti geldiğinde

- **Zamanında.** İstem teslim edilir. Kontrol sohbeti bunu söyler; alarm sessiz değilse bildirim de gider.
- **Geç.** Bir çalışma, zamanının `lateAfterSeconds` değerinden fazla gerisindeyse geçtir. Geç çalışma yine teslim edilir, başlık satırı kaç dakika geç olduğunu söyler ve her zaman bildirim gönderir.
- **Kuyrukta.** Hedef makine çevrimdışıysa çalışma bekler ve kontrol sohbeti bunu söyler (her zaman bildirimle). Makine dönünce hub, hedef oturumun yeniden canlı olmasını `reconnectTimeoutSeconds` kadar bekler, sonra teslim eder; dönmezse çalışma "çalışmıyor" diye başarısız olur ve bir devam ettir düğmesi sunulur. Alarm başına en çok bir bekleyen çalışma vardır.
- **Meşgul ya da soruyor.** Meşgul bir oturumun istemi, her zamanki gibi bekleyen kuyruğa girer. Sizden bir soru ya da izin yanıtı bekleyen oturuma alarm metni hiç verilmez, çünkü yanıt sanılırdı: çalışma bekler ve `awaitTimeoutSeconds` sonra başarısız olur.
- **Kaçırılan (tek seferlik).** Bulunduğunda `lateAfterSeconds` değerinden fazla geç kalmış tek seferlik alarm (örneğin hub kapalıydı) çalışmaz. Kaçırıldı olarak kaydedilir ve çalması gereken saati söyleyen bildirimli bir mesaj alırsınız. Makinesi o kadar geç dönen kuyruktaki tek seferlik alarm için de aynısı geçerlidir.
- **Birleştirilen (yinelenen).** Birkaç çalışmayı kaçıran yinelenen alarm (hub kapalıydı ya da makine çevrimdışıydı) bir kez çalışır. İstemde "N earlier runs skipped" yazar ve sonraki çalışma şimdiden sonraki ilk çalışmadır; yani art arda yağmaz. Yinelenen alarmın yeni çalışması, hâlâ bekleyen eskisinin yerini alır; eskisi "yerine geçildi" (superseded) olur.
- **Başarısız.** Başarısız çalışma bildirimle haber verilir ve yeniden denenmez; teslimi hub yeniden başlatması yüzünden kesilen çalışma yarıda kaldı olarak ("oturuma ulaşıp ulaşmadığı bilinmiyor") bildirilir ve o da tekrarlanmaz, çünkü çift istem, açıkça bildirilen bir kaçıştan kötüdür. Yinelenen bir alarm art arda `pauseAfterFailures` kez başarısız olursa duraklatılır ve size söylenir.
- **Sohbet hedefi.** Oturum bittiyse alarm, sohbeti canlı halefine (rollover ya da "başka modelle devam") kadar izler. Oturumu başka makineye devretmek alarmı bozmaz. Canlı halef yoksa çalışma başarısız olur ve devam ettir düğmesi sunar; hiçbir şey kendiliğinden devam ettirilmez.
- **Yeni oturum hedefi.** Her çalışma, kayıtlı sağlayıcı, hesap (kayıtlı yoksa o anda seçilen) ve klasörle bir oturum açar, bağlanmasını bekler (`hub.json`'daki `pluginSessionStartTimeoutSeconds`), sonra istemi gönderir. Alarm çalması son kullandığınız hesabı asla değiştirmez.
- **Açık oturumlar.** Bir sohbete yazan etkin alarm, o oturumun boşta diye kapatılmasını engeller. Duraklatılmış ve iptal edilmiş alarmlar engellemez.

## Sınırlar

Santral'in düzenleyebildiği sınırlar bu sekiz sayıdır. Varsayılanlar `hub.json`'un `alarms` bloğundan gelir; Santral'deki değişiklik hub veritabanında saklanır ve yeniden başlatmadan hemen etkili olur.

| Sınır                     | Varsayılan | Anlamı                                                                                            |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `lateAfterSeconds`        | 60         | Bir çalışmanın geç (tek seferlikse kaçırılmış) sayılması için ne kadar geride kalabileceği.       |
| `minIntervalMinutes`      | 5          | Önümüzdeki 8 günde çalışmaları bundan yakın olan cron alarmı reddedilir.                          |
| `maxActive`               | 100        | Etkin ya da duraklatılmış toplam alarm sayısı. Sürdürmek de sayılır ve reddedilebilir.            |
| `maxActivePerSession`     | 10         | Bir oturum zinciri için en çok.                                                                   |
| `pauseAfterFailures`      | 5          | Yinelenen alarmın duraklatılmasından önce art arda başarısız çalışma sayısı.                      |
| `awaitTimeoutSeconds`     | 600        | Size bir şey soran oturum için çalışmanın bekleme süresi.                                         |
| `reconnectTimeoutSeconds` | 120        | Makinesi yeniden bağlandıktan sonra oturumun canlı olmasını bekleme süresi.                       |
| `runsDays`                | 60         | Çalışma geçmişinin saklandığı gün sayısı; `null` sonsuza dek saklar (Santral'de "Süresiz sakla"). |

`maxActive` en çok 500 olabilir ve `maxActivePerSession` değeri `maxActive` değerinden büyük olamaz. Bir sınıra ulaşılınca oluşturma, sayıyla birlikte reddedilir.

## Makineyi kaldırmak

`scherff-hub machine revoke <id>` o makinede oturum açan alarmları ve o makinede yaşayan bir sohbete yazan alarmları iptal eder, bekleyen çalışmaları düşürür. Komut kendi sürecinde çalıştığı için mesaj göndermek yerine veritabanına bir özet bırakır: çalışan hub bunu bir sonraki taramada (`sweepSeconds` içinde ve açılışta) bulur, iptal edilen alarm sayısıyla tek bir bildirimli mesaj gönderir ve Santral'i yeniler. Çalışan hub'da bundan sonra vakti gelen ve makinesi artık kayıtlı olmayan böyle bir alarm iptal edilir ve kontrol sohbetinde alarmın makine kaldırıldığı için iptal edildiği söylenir.
