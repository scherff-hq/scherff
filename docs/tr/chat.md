[English](../chat.md)

# Bilgisayarsız sohbet

Sunucu, bağlantılarınızdan birinin modeliyle bir sohbeti kendisi cevaplayabilir. Hiçbir makinenin açık olması gerekmez. Web, masaüstü ve telefonda yeni oturumda makine olarak "Sunucu" seçilerek başlatılır. Sohbetler "Sunucu sohbetleri" başlığı altında listelenir; menülerinden model değiştirilir, sohbet bir bilgisayara taşınır, yanıt durdurulur ya da sohbet kapatılır.

Sohbet, sunucuya gömülü `chat` eklentisinin bir konuşmasıdır. Yapılandırılan hiçbir eklenti ya da bağdaştırıcı `chat` adını kullanamaz.

## Ne yapar

- Mesajı sohbetin bağlantısı ve modeli cevaplar. Her seferinde sohbetin tamamı, makinelerin kullandığı aynı aktarıcıdan, sunucuda saklanan anahtarla gönderilir. Araç, komut, dosya erişimi ya da hafıza klasörü yoktur.
- Cevap, en sık iki saniyede bir büyüyen tek mesajdır. Bildirim bir kez, cevap bitince gelir. Telegram'a cevap bitince düşer. Düşünme kısmı gösterilmez.
- Cevap sürerken gönderilen mesajlar sonra birlikte cevaplanır.
- Durdur, o ana kadarki metni bırakır. Yeni model bir sonraki cevaptan itibaren kullanılır.
- Hatadan ya da sunucu yeniden başladıktan sonra Tekrar dene düğmesi çıkar. İstekler para tuttuğu için sunucu kendiliğinden yeniden sormaz ve başka bağlantıya geçmez.
- Resim (png, jpeg, webp, gif, en çok 5 MB) ve metin dosyası (en çok 200 KB) gönderilebilir. Diğer dosyalar adıyla bir notta belirtilir.
- Modelin bağlamının (bilinmiyorsa 128.000 jeton) yüzde 80'ini aşan sohbette en eski turlar gönderilmez; bu bir kez söylenir.
- Sohbet bir makineye taşınabilir. Geçmişi markdown dosyası olarak alan bir oturum olur.
- Sohbetteki notlar ve Tekrar dene düğmesi sunucunun diliyle yazılır (`hub.json` içindeki `locale`).

## Eylemler

Hepsi `plugin: "chat"` olan `plugin.action` eylemidir.

| `kind`  | `payload`                                                           |
| ------- | ------------------------------------------------------------------- |
| `start` | `{ connectionId, model, name? }`; sonuç `conversationId` taşır      |
| `stop`  | `{ conversationId }`                                                |
| `model` | `{ conversationId, connectionId, model }`                           |
| `retry` | `{ conversationId }`                                                |
| `move`  | `{ conversationId, machineId, cwd, provider?, accountId?, model? }` |
| `close` | `{ conversationId }`                                                |

Panodaki `chat` alanı bağlantıları modelleriyle, açık sohbetleri de bağlantısı, modeli ve cevap sürüp sürmediğiyle listeler. Sunucu modelleri açılışta, bir bağlantı eklenip değişince ve altı saatte bir listeler; okunamayan listeyi iki dakika sonra yeniden ister.
