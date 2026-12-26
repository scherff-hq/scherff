[English](../jobs.md)

# İş kartları

Bir oturum çoğu zaman uzun bir iş başlatır (toplu işlem, render, eğitim) ve bitene kadar söyleyecek bir şeyi olmaz. İş kartı bu işi görünür kılar: Santral işin nereye geldiğini, kaç öğenin hata verdiğini, şu an neyle uğraştığını ve hâlâ yaşayıp yaşamadığını, kimse oturuma sormadan gösterir.

Kart almanın iki yolu vardır. `start_job` ile işi Scherff başlatır ve işin çalıştığı makine hub'a haber verir; bu yüzden oturumun bilgisayarı kapalıyken de kart ilerler ve bitiş bildirimi gelir. `watch_job` ile agent, zaten çalışan bir işin logunu okur.

|                                                                                    |                                                                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| ![Telefon: çalışan, biten ve hata veren iş kartları](../images/tr/jobs-phone.webp) | ![Masaüstü: çalışan, biten ve hata veren iş kartları](../images/tr/jobs-desktop.webp) |
| ![Telefon: biten işlerin arşivi](../images/tr/jobs-archive-phone.webp)             | ![Masaüstü: biten işlerin arşivi](../images/tr/jobs-archive-desktop.webp)             |

Telefonda (solda) ve masaüstünde (sağda) iş kartları: ilerlemesi ve şu anki adımıyla çalışan işler, biten bir iş, hata veren bir iş ve biten işlerin arşivi. Ekran görüntüleri uydurma demo verisi gösterir.

## İşi başlatmak

Oturum `start_job` aracını çağırır. Araç Scherff'in başlattığı her oturumda vardır. Araç istenen kabuk komutunu çalıştırır; bu yüzden Codex önce size sorar, Claude Code'da ise kendi izin kurallarınız geçerlidir.

| Argüman           | Anlamı                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `name`            | Kartta görünen kısa ad.                                                                                         |
| `command`         | Kabuk komutu ya da betiği, en çok 16384 karakter; makinenin giriş kabuğu olduğu gibi çalıştırır.                |
| `transfer`        | `{ "from": …, "to": … }`; dosya kopyalamak için `command` yerine verilir ([Dosya kopyalama](#dosya-kopyalama)). |
| `host`            | Anahtarla giriş yapılan ssh hedefi, örneğin `user@machine.example.com`; yoksa agent'ın makinesi.                |
| `cwd`             | İşin çalışacağı klasör; yoksa agent'ın makinesinde oturum klasörü, ssh ile ana klasör.                          |
| `total`           | İşin kaç öğeyi işleyeceği.                                                                                      |
| `silence_minutes` | Log bu kadar süre büyümezse işi bildir. Yoksa hub'ın varsayılanı geçerlidir.                                    |

İş, öğelerini yazdığı satırlarla sayar: `DONE ` ile başlayan satır bir biten öğe, `FAIL ` ile başlayan satır bir hatalı öğedir; `NOW ` ile başlayan son satır şu anki adım olarak gösterilir. Desen vermek gerekmez.

### Nasıl çalışır

1. Agent hub'dan yalnız bu işin durumunu yazabilen bir anahtar ister.
2. Makineye küçük bir `sh` betiği gönderir; `host` verildiyse ssh üzerinden. Betik önce hub'a bir rapor yollar. Hub kabul etmezse hiçbir şey başlamaz ve oturum nedenini görür (`job_hub_unreachable`; ayrıca `job_no_curl`, `job_bad_path`, `job_ssh_failed` ya da `job_start_failed`).
3. Komut oturumdan kopuk çalışır; oturum bitebilir, ssh bağlantısı kapanır. Çıktısı o makinede `~/.scherff-jobs/<iş numarası>/log` dosyasına yazılır.
4. Betik 15 saniyede bir o ana kadarki toplamları hub'daki `<agent yolu>/job/<iş numarası>` adresine yollar. Kaybolan bir rapor bir şey kaybettirmez, çünkü sonraki rapor toplamları yine taşır.
5. Komut bitince betik çıkış kodunu yollar. Hub kabul edene kadar bu raporu yineler: 15 saniyede bir, 10 dakikadan sonra 60 saniyede bir, en çok 7 gün.

`stop_watching_job` kartı kapatır ve hub artık rapor kabul etmez; iş çalışmaya devam eder. `list_jobs` bu makinenin başlattığı işleri de listeler ve onlar için hub'a ulaşılabilmesi gerekir.

### Dosya kopyalama

`transfer` verildiğinde iş, `rsync` ile bir kopyalamadır. Taraflardan yalnız biri `host:yol` olabilir; kopyalamayı hangi makinenin yapacağını `host` söyler. Kart kopyalanan ve toplam boyutu, hızı ve kalan süreyi gösterir. Yarım kalan kopyalamayı yeniden başlatınca biten dosyalar yeniden gönderilmez ve toplam yalnız kalan dosyaları sayar; ssh ile kopyalamada yarım dosyanın gelen kısmı kullanılır, aynı makine içinde o dosya baştan kopyalanır.

### Makineden ne çıkar

Hub'a ad, makine, logun yolu, sayılar, logun boyutu, çıkış kodu ve son `NOW ` satırının metni (en çok 200 karakter) gider; kopyalamada ayrıca kopyalanan ve toplam bayt. Komut ve log hiç gitmez. `NOW ` metni hub'ın tüm istemcilerinde görünür, bu yüzden içine gizli bilgi yazdırmayın.

### Gereksinimler ve sınırlar

- Makinede `sh`, `curl` ve `awk` ile `setsid` ya da `perl` gerekir; kopyalama için `rsync` de. Makine hub'a ulaşabilmelidir. Yalnız saydığınız agent yollarını ileten bir ters vekil `/agent/job/` yolunu da iletmelidir ([install/hub-bare.md](install/hub-bare.md)).
- Windows yok (WSL altındaki Linux çalışır), şifre soran ssh da yok.
- Makinesi yeniden başlayan iş kendiliğinden sürmez; iş panelden durdurulamaz ve yeniden başlatılamaz.
- İşin anahtarı; iş bitince, izlemeyi bırakınca ya da `jobs.ticketDays` (7) gün rapor gelmeyince geçersiz olur ([security.md](security.md)).
- `~/.scherff-jobs/<iş numarası>/` klasörü ve logu makinede kalır; gerek kalmayınca silin.

## Çalışan bir işi izlemek

Oturum `watch_job` aracını işin loguyla çağırır. Bunu başkasının başlattığı ya da zaten çalışan bir iş için kullanın.

| Argüman                                        | Anlamı                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `name`                                         | Kartta görünen kısa ad.                                                                            |
| `log_path`                                     | İşin yazdığı log dosyasının mutlak yolu. Dosya henüz olmayabilir.                                  |
| `pid`                                          | İşin süreç numarası. Süreç çıkınca iş biten sayılır; `total`'e varılmadıysa ölmüş sayılır.         |
| `total`                                        | İşin kaç öğeyi işleyeceği. Biten ve hatalı satırların toplamı bu sayıya varınca iş biter.          |
| `done_pattern`, `fail_pattern`, `diff_pattern` | Düzenli ifadeler. Eşleşen her log satırı bir biten öğe, bir hata ya da bir fark sayılır.           |
| `current_pattern`                              | Düzenli ifade. Son eşleşen satırdaki ilk yakalama grubu, üzerinde çalışılan öğe olarak gösterilir. |
| `result_path`                                  | İş tamamlanınca yazdığı dosyanın mutlak yolu. Dosyanın belirmesi işi bitirir.                      |
| `silence_minutes`                              | Log bu kadar süre büyümezse işi bildir. Yoksa agent'ın varsayılanı geçerlidir.                     |

`stop_watching_job` iş numarasıyla izlemeyi bırakır; işe dokunulmaz. `list_jobs` makinede izlenen tüm işleri, önceki oturumların kaydettikleri dahil, listeler.

## Kim izler

İşi oturum değil, makinedeki agent izler. Logun son bakıştan sonra büyüyen kısmını okur; bu yüzden oturum bitse, devredilse ya da sıkıştırılsa da kart güncellenmeye devam eder. İzlenen işlerin listesi agent klasöründeki `jobs.json` dosyasında durur, agent yeniden başlayınca izleme sürer. Biten işler agent'ta `jobs.keepHours` sonra silinir.

Log düzgün bir dosya olmalıdır; klasör, boru ya da başka türde bir dosya `job_bad_path` ile reddedilir. Bir makinede aynı anda en çok `jobs.maxRunning` iş izlenir; bir fazlası `job_limit` ile reddedilir. Her satır yalnızca ilk `jobs.maxLineChars` karakteri üzerinden eşlenir; tek bir yoklama, tüm işler için ortak olmak üzere toplam `jobs.scanBudgetMs` sonra log taramayı durdurur ve bir sonraki yoklamada kaldığı satırdan, her seferinde farklı bir işle başlayarak sürer, bu yüzden hiçbir satır atlanmaz ya da iki kez sayılmaz; yalnızca iki kez zaman aşımına uğrayan satır bunun dışındadır. Satırlar ayrı bir işçide eşlenir; bu yüzden kötü geri izleyen bir düzenli ifade agent'ı asla tıkamaz. İşçi, yoklamanın kalan bütçesi ve `jobs.scanGraceMs` içinde yanıt vermezse durdurulur ve yenisi açılır, iş bitirdiği son satırda kalır ve sonraki yoklama satırlarını tek tek eşler. Üst üste ikinci kez zaman aşımına uğrayan satır sayılmadan atlanır ve agent bunu bir kez kaydeder; iş, atlanan satır sayısını `jobs.json` içinde tutar.

Log, daha önce okunandan kısalırsa (kırpıldı ya da döndürüldü) agent onu baştan okur; sayımlar sıfırlanmaz, kaldıkları yerden artmaya devam eder. Satırı satır başı karakteriyle yeniden çizen bir ilerleme çubuğu her çizimde bir satır sayılır. Süreç gittiğinde iş, agent logu sonuna kadar okuduktan sonra biter ve satır sonu olmayan son satır bir satır daha sayılır. Agent sürecin başlama zamanını da kaydeder; bu yüzden süreç numarasını sonradan (örneğin yeniden başlatmadan sonra) başka bir program aldıysa süreç gitmiş sayılır.

İş; süreci bittiğinde, biten ve hatalı sayılarının toplamı `total`'e vardığında ya da sonuç dosyası belirdiğinde biter. Hata sayısı sıfırdan büyükse "hatalarla bitti", sonuç dosyası bu toplam `total`'e varmadan belirdiyse "eksik bitti", süreç ondan önce ve sonuç dosyası olmadan gittiyse "öldü" gösterilir. Logu sessizlik süresi kadar büyümeyen çalışan iş, son yazdığı saatten itibaren "sessiz" gösterilir.

## Kart ne gösterir

Santral'deki İşler kartı, çalışanlar üstte olacak şekilde bir liste açar. Her iş için ad, durum, ilerleme ("8 / 23 bitti"; toplam yoksa yalnızca "8 bitti"), sıfırdan büyükse hata ve fark sayıları, üzerinde çalışılan öğe, makine ve son güncelleme saati görünür. ssh ile başka makinede başlatılan iş ayrıca "Çalıştığı yer:" satırında o makineyi, kopyalama ise boyutları, hızı ve kalan süreyi gösterir. Üzerinde çalışılan öğe logdan alınan bir metindir (`NOW ` satırı ya da `current_pattern` yakalama grubu, en çok 200 karakter); hub'a gönderilir ve hub'ın tüm istemcilerinde görünür, bu yüzden onunla gizli bilgi eşlemeyin. Hub en son güncellenen 200 işi gösterir. Aynı kartı web paneli, masaüstü uygulaması ve telefon uygulaması kullanır.

`start_job` ile başlatılan bir işin durumları:

| Karttaki durum                | Ne zaman                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| çalışıyor                     | Raporlar geliyor.                                                                    |
| … saatinden beri sessiz       | Raporlar geliyor ama log sessizlik süresi kadar büyümedi.                            |
| … saatinden beri bağlantı yok | `jobs.contactLostSeconds` (3 dakika) boyunca rapor yok. Sonraki rapor bunu kaldırır. |
| bitti                         | Çıkış kodu 0, hatalı öğe yok ve toplam verildiyse bütün öğeler işlendi.              |
| hatalarla bitti               | Çıkış kodu 0, hatalı öğe var.                                                        |
| … çıkış koduyla bitti         | Komut başka bir çıkış koduyla bitti.                                                 |
| eksik bitti                   | Çıkış kodu 0 ama `DONE ` ve `FAIL ` satırları `total`'den az.                        |
| kayboldu                      | `jobs.ticketDays` (7 gün) boyunca rapor yok. İş ölmüş sayılır.                       |
| durduruldu                    | İzlemeyi bıraktınız.                                                                 |

Kart ilk raporla görünür; betik bu raporu komutu başlatmadan önce yollar. İş başlatılamazsa kart kaldırılır.

## Bildirimler

Bildirimler, alarmlarla aynı yoldan, kontrol konuşmasına push bildirimi olarak gider.

- İlk hata ya da fark hemen bildirilir. `jobs.burstSeconds` içindeki sonrakiler tek bildirimde toplanır.
- Sona eren iş (biten, hatalarla biten, başka çıkış koduyla biten, eksik biten, ölen ya da kaybolan) kendi metniyle bir kez bildirilir ve bu bildirim bekleyen hata bildiriminin yerine geçer.
- Sessizleşen iş, her sessiz dönem için bir kez bildirilir.
- Hub'a rapor veren ve raporu kesilen iş, her bağlantısız dönem için bir kez bildirilir. Hub yeniden başlarsa bağlantısız süre hub'ın başlamasından itibaren sayılır.
- İzlemeyi bıraktığınız iş bildirilmez.

## Oturumlar iş kartını kendiliğinden kullanır

"Uzun işlerde iş kartlarını kullan" Hafıza ve devir ayarı açıksa (varsayılan) ve Scherff hafıza kuralları ekliyse, `scherff-memory-rules.md` kurallar dosyası her oturuma birkaç dakikadan uzun süren işi `start_job` ile başlatmasını, `watch_job` aracını ise yalnız zaten çalışan ya da `start_job` ile başlatılamayan iş için kullanmasını söyler ([shared-memory.md](shared-memory.md)).

## Ayarlar

Agent `jobs` (`agent.json`): `pollSeconds` 5, `reportSeconds` 15, `silenceMinutes` 30, `readChunkBytes` 65536, `readBudgetBytes` 8388608, `keepHours` 72, `maxLineChars` 2048, `scanBudgetMs` 1000, `maxRunning` 50. Hub `jobs` (`hub.json`): `burstSeconds` 60, `keepDays` 30, `contactLostSeconds` 180, `ticketDays` 7, `silenceMinutes` 30, `checkSeconds` 30. Ayrıntılar [configuration.md](configuration.md) içinde. Hub ayrıca `jobs.keepDays` boyunca kendisinden haber gelmeyen işi, çalışıyor olsa da siler.

Aracı eski bir agent'a köprü üzerinden ulaşan oturum, hiç gelmeyen yanıt için 15 saniye bekledikten sonra `not_implemented` alır; eski agent'a stdio sunucusu üzerinden ulaşan oturum da `not_implemented` alır, çünkü eski agent'ın `/job` yolu yoktur. Yeni bir agent eski bir hub ile yine çalışır, ama eski hub her iş raporu için "invalid message" yazar, sessizce yok saymaz ve iş kartı göstermez. Hub'ı ve agent'ları birlikte güncelleyin.
