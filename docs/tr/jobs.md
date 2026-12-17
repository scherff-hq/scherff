[English](../jobs.md)

# İş kartları

Bir oturum çoğu zaman uzun bir iş başlatır (toplu işlem, render, eğitim) ve bitene kadar söyleyecek bir şeyi olmaz. İş kartı bu işi görünür kılar: Santral işin nereye geldiğini, kaç öğenin hata verdiğini, şu an neyle uğraştığını ve hâlâ yaşayıp yaşamadığını, kimse oturuma sormadan gösterir.

|                                                                                    |                                                                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| ![Telefon: çalışan, biten ve hata veren iş kartları](../images/tr/jobs-phone.webp) | ![Masaüstü: çalışan, biten ve hata veren iş kartları](../images/tr/jobs-desktop.webp) |
| ![Telefon: biten işlerin arşivi](../images/tr/jobs-archive-phone.webp)             | ![Masaüstü: biten işlerin arşivi](../images/tr/jobs-archive-desktop.webp)             |

Telefonda (solda) ve masaüstünde (sağda) iş kartları: ilerlemesi ve şu anki adımıyla çalışan işler, biten bir iş, hata veren bir iş ve biten işlerin arşivi. Ekran görüntüleri uydurma demo verisi gösterir.

## İşi kaydetmek

Oturum işi başlattıktan hemen sonra `watch_job` aracını bir kez çağırır. Araç Scherff'in başlattığı her oturumda vardır.

| Argüman                                        | Anlamı                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `name`                                         | Kartta görünen kısa ad.                                                                            |
| `log_path`                                     | İşin yazdığı log dosyasının mutlak yolu. Dosya henüz olmayabilir.                                  |
| `pid`                                          | İşin süreç numarası. Süreç çıkınca iş biten sayılır; `total`'e varılmadıysa ölmüş sayılır.         |
| `total`                                        | İşin kaç öğeyi işleyeceği. Bu kadar "bitti" satırına varınca iş biter.                             |
| `done_pattern`, `fail_pattern`, `diff_pattern` | Düzenli ifadeler. Eşleşen her log satırı bir biten öğe, bir hata ya da bir fark sayılır.           |
| `current_pattern`                              | Düzenli ifade. Son eşleşen satırdaki ilk yakalama grubu, üzerinde çalışılan öğe olarak gösterilir. |
| `result_path`                                  | İş tamamlanınca yazdığı dosyanın mutlak yolu. Dosyanın belirmesi işi bitirir.                      |
| `silence_minutes`                              | Log bu kadar süre büyümezse işi bildir. Yoksa agent'ın varsayılanı geçerlidir.                     |

`stop_watching_job` iş numarasıyla izlemeyi bırakır; işe dokunulmaz. `list_jobs` makinede izlenen tüm işleri, önceki oturumların kaydettikleri dahil, listeler.

## Kim izler

İşi oturum değil, makinedeki agent izler. Logun son bakıştan sonra büyüyen kısmını okur; bu yüzden oturum bitse, devredilse ya da sıkıştırılsa da kart güncellenmeye devam eder. İzlenen işlerin listesi agent klasöründeki `jobs.json` dosyasında durur, agent yeniden başlayınca izleme sürer. Biten işler agent'ta `jobs.keepHours` sonra silinir.

Log düzgün bir dosya olmalıdır; klasör, boru ya da başka türde bir dosya `job_bad_path` ile reddedilir. Bir makinede aynı anda en çok `jobs.maxRunning` iş izlenir; bir fazlası `job_limit` ile reddedilir. Her satır yalnızca ilk `jobs.maxLineChars` karakteri üzerinden eşlenir; tek bir yoklama, tüm işler için ortak olmak üzere toplam `jobs.scanBudgetMs` sonra log taramayı durdurur ve bir sonraki yoklamada kaldığı satırdan, her seferinde farklı bir işle başlayarak sürer, bu yüzden hiçbir satır atlanmaz ya da iki kez sayılmaz; yalnızca iki kez zaman aşımına uğrayan satır bunun dışındadır. Satırlar ayrı bir işçide eşlenir; bu yüzden kötü geri izleyen bir düzenli ifade agent'ı asla tıkamaz. İşçi, yoklamanın kalan bütçesi ve `jobs.scanGraceMs` içinde yanıt vermezse durdurulur ve yenisi açılır, iş bitirdiği son satırda kalır ve sonraki yoklama satırlarını tek tek eşler. Üst üste ikinci kez zaman aşımına uğrayan satır sayılmadan atlanır ve agent bunu bir kez kaydeder; iş, atlanan satır sayısını `jobs.json` içinde tutar.

Log, daha önce okunandan kısalırsa (kırpıldı ya da döndürüldü) agent onu baştan okur; sayımlar sıfırlanmaz, kaldıkları yerden artmaya devam eder. Satırı satır başı karakteriyle yeniden çizen bir ilerleme çubuğu her çizimde bir satır sayılır. Süreç gittiğinde iş, agent logu sonuna kadar okuduktan sonra biter ve satır sonu olmayan son satır bir satır daha sayılır. Agent sürecin başlama zamanını da kaydeder; bu yüzden süreç numarasını sonradan (örneğin yeniden başlatmadan sonra) başka bir program aldıysa süreç gitmiş sayılır.

İş; süreci bittiğinde, biten sayısı `total`'e vardığında ya da sonuç dosyası belirdiğinde biter. Hata sayısı sıfırdan büyükse "hatalarla bitti", süreç `total`'e varmadan ve sonuç dosyası olmadan gittiyse "öldü" gösterilir. Logu sessizlik süresi kadar büyümeyen çalışan iş, son yazdığı saatten itibaren "sessiz" gösterilir.

## Kart ne gösterir

Santral'deki İşler kartı, çalışanlar üstte olacak şekilde bir liste açar. Her iş için ad, durum, ilerleme ("8 / 23 bitti"; toplam yoksa yalnızca "8 bitti"), sıfırdan büyükse hata ve fark sayıları, üzerinde çalışılan öğe, makine ve son güncelleme saati görünür. Üzerinde çalışılan öğe logdan alınan bir metindir (`current_pattern` yakalama grubu, en çok 200 karakter); hub'a gönderilir ve hub'ın tüm istemcilerinde görünür, bu yüzden onunla gizli bilgi eşlemeyin. Hub en son güncellenen 200 işi gösterir. Aynı kartı web paneli, masaüstü uygulaması ve telefon uygulaması kullanır.

## Bildirimler

Bildirimler, alarmlarla aynı yoldan, kontrol konuşmasına push bildirimi olarak gider.

- İlk hata ya da fark hemen bildirilir. `jobs.burstSeconds` içindeki sonrakiler tek bildirimde toplanır.
- Biten, hatalarla biten ya da ölen iş kendi metniyle bir kez bildirilir ve bu bildirim bekleyen hata bildiriminin yerine geçer.
- Sessizleşen iş, her sessiz dönem için bir kez bildirilir.
- İzlemeyi bıraktığınız iş bildirilmez.

## Oturumlar iş kartını kendiliğinden kullanır

"Uzun işlerde iş kartlarını kullan" Hafıza ve devir ayarı açıksa (varsayılan) ve Scherff hafıza kuralları ekliyse, `scherff-memory-rules.md` kurallar dosyası her oturuma birkaç dakikadan uzun süren işi arka planda çalıştırıp `watch_job` ile kaydetmesini söyler ([shared-memory.md](shared-memory.md)).

## Ayarlar

Agent `jobs` (`agent.json`): `pollSeconds` 5, `reportSeconds` 15, `silenceMinutes` 30, `readChunkBytes` 65536, `readBudgetBytes` 8388608, `keepHours` 72, `maxLineChars` 2048, `scanBudgetMs` 1000, `maxRunning` 50. Hub `jobs` (`hub.json`): `burstSeconds` 60, `keepDays` 30. Ayrıntılar [configuration.md](configuration.md) içinde. Hub ayrıca `jobs.keepDays` boyunca kendisinden haber gelmeyen işi, çalışıyor olsa da siler.

Aracı eski bir agent'a köprü üzerinden ulaşan oturum, hiç gelmeyen yanıt için 15 saniye bekledikten sonra `not_implemented` alır; eski agent'a stdio sunucusu üzerinden ulaşan oturum da `not_implemented` alır, çünkü eski agent'ın `/job` yolu yoktur. Yeni bir agent eski bir hub ile yine çalışır, ama eski hub her iş raporu için "invalid message" yazar, sessizce yok saymaz ve iş kartı göstermez. Hub'ı ve agent'ları birlikte güncelleyin.
