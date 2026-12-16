[English](../telegram.md)

# Telegram

Telegram adapter'ı isteğe bağlıdır. Özel bir Telegram grubunda her oturum için bir forum konusu, izin istekleri ve sorular için düğmeli kartlar, iki yönlü dosya aktarımı ve bir kontrol konusu verir. Hub'ın içinde çalışır ve Telegram ile kendi botunuz üzerinden konuşur. Yalnızca siz kullanabilirsiniz: adapter tek bir Telegram kullanıcısını ve tek bir grubu dinler.

Bu kılavuzdaki her şey `packages/adapter-telegram/README.md` başvuru belgesinde de vardır.

## 1. Botu ve grubu oluşturun

1. Telegram'da `@BotFather` ile konuşun, `/newbot` gönderin ve verdiği token'ı saklayın. Token'a bir parola gibi davranın.
2. Bir Telegram grubu oluşturun ve ayarlarını açın. Konular'ı (Topics) açın; bu, grubu forum grubu yapar.
3. Botu gruba ekleyin ve şu yetkilerle yönetici yapın: Konuları yönet, Mesajları sil, Mesajları sabitle. Bunlar olmadan adapter konu oluşturamaz, temizlik yapamaz ve panoyu sabitleyemez.
4. İki sayıyı bulun: grubun kimliği (`-100` ile başlar) ve kendi Telegram kullanıcı kimliğiniz. Kendiniz okumak için gruba bir mesaj yazın, sonra tarayıcıda `https://api.telegram.org/bot<token>/getUpdates` adresini açın (`<token>` yerine bot token'ınızı yazın): `chat.id` gruptur, `from.id` sizsiniz.

Bir bot token'ını aynı anda yalnızca tek bir süreç sorgulayabilir; bu yüzden başka hiçbir programın kullanmadığı bir bot kullanın.

## 2. Hub'a ekleyin

`hub.json` içindeki `adapters` listesine (web adapter kaydının yanına) bir kayıt ekleyin ve hub'ı yeniden başlatın (Linux'ta `systemctl --user restart scherff.hub`, macOS'ta `launchctl kickstart -k gui/$(id -u)/scherff.hub`, Docker'da `docker compose up -d`):

```json
{
  "module": "@scherff/adapter-telegram",
  "options": {
    "token": "<bot token from BotFather>",
    "chatId": -1001234567890,
    "ownerId": 123456789
  }
}
```

`hub.json` artık token'ı içerdiği için kip 600 kalmalıdır. Adapter token'ı hiçbir günlüğe yazmaz.

- Docker'sız: dosya `~/.scherff-hub/hub.json`'dur (bkz. [install/hub-bare.md](install/hub-bare.md)). `@scherff/adapter-telegram` gibi yalın bir modül adı, hub'ı nereden başlatırsanız başlatın hub ile kurulan paketler arasında bulunur.
- Docker ile: üretilen `hub.json` içinde Telegram kaydı yoktur. [install/hub-docker.md](install/hub-docker.md#telegram) sayfasında anlatıldığı gibi kendi dosyanızı kullanın.

Seçenekler: `token`, `chatId` ve `ownerId` (zorunlu), `apiBase`, `tableWidth`, `locale` ve `webLogin`; bkz. [configuration.md](configuration.md#telegram-adapter-seçenekleri). `webLogin`, `{ "command": ["bun", "/path/to/packages/adapter-web/bin/scherff-web.ts"] }` biçimindedir; kontrol konusuna iki düğme ekler: biri panel giriş bağlantısı yazdırır, öteki tüm panel oturumlarını kapatır. Yalnızca hub Docker'sız çalışıyorsa işe yarar.

## Ne elde edersiniz

- Oturum başına bir konu; ilk mesajında oluşturulur. Başlıktaki uyuyan simgesi, çalışmayan bir oturumu gösterir.
- Sabitlenmiş tek bir pano mesajı olan bir kontrol konusu: canlı oturumlar, makineler, hesaplar ve kullanım; oturum başlatmak ve sürdürmek için düğmelerle.
- Düğmeli izin ve soru kartları. Uzun araç çıktısı metin dosyası olarak gelir.
- Oturum konusunda terminal kısayolları: `/close`, `/agents`, `/screen`, terminalde bir satır çalıştırmak için `! <satır>` ve yazmak için `> <metin>` (ikisi de onay için bir dokunuş ister). Diğer her `/komut` oturuma düz metin olarak gider.
- Gönderdiğiniz her şey (metin, fotoğraf, belge, ses notu, konum vb.; 20 MB'a kadar dosyalar) oturuma ulaşır; dosyalar oturumun gelen kutusuna düşer.

## Güvenlik notları

- `ownerId` dışındaki birinden gelen mesajlar, düzenlemeler ve düğme dokunuşları ile `chatId` dışındaki sohbetlerden gelen güncellemeler yok sayılır.
- Telegram, botun gönderdiklerini gören üçüncü bir taraftır. Gruptaki mesajlar Telegram sunucularında saklanır, uçtan uca şifreli değildir. Oturumlarınız makinelerinizden çıkmaması gereken içerik işliyorsa Telegram kullanmayın. Web paneli ve telefon uygulaması yalnızca hub'ınıza gider.
- Bot token'ını ele geçiren herkes bot olarak okuyabilir ve yazabilir. Sızarsa `@BotFather` ile iptal edin ve yenisini `hub.json` içine koyun.
