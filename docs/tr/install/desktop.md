[English](../../install/desktop.md)

# Masaüstü uygulaması

Masaüstü uygulaması, web panelindeki ekranların aynısını kendi penceresinde gösterir. Hub'ınızla bir telefon gibi eşleşir: web panelinde Santral, Cihazlar, Cihaz bağla yolunu izleyin ve bağlantıyı uygulamaya yapıştırın (ya da `scherff://` bağlantısını açın). Uygulamaya ihtiyacınız yok; panel her tarayıcıda çalışır.

Yalnızca macOS. Macinize uygun `.dmg` dosyasını [github.com/scherff-hq/scherff/releases](https://github.com/scherff-hq/scherff/releases) sayfasındaki en son `desktop-v*` sürümünden indirin (Apple menüsü, Bu Mac Hakkında: "Apple M..." adlı bir çip `aarch64`, "Intel" `x86_64` demektir), açın ve Scherff'i Uygulamalar'a sürükleyin.

Yapılar ad hoc imzalıdır, noter onaylı (notarized) değildir; bu yüzden macOS ilk açılışı engeller. macOS 15 ve sonrasında: uygulamayı bir kez açmayı deneyin, sonra Sistem Ayarları, Gizlilik ve Güvenlik bölümüne gidin, Scherff ile ilgili iletiye kadar kaydırın ve Yine de Aç'a tıklayın. Daha eski macOS'ta uygulamaya sağ tıklayıp Aç'ı seçin. Ya da bir terminalde karantina işaretini kaldırın:

```sh
xattr -dr com.apple.quarantine /Applications/Scherff.app
```

Uygulama, origin üzerinden kendi hub'ınızla eşlidir: güncelleme denetimleri `<hub'ınız>/ota/desktop/<target>/latest.json` adresine gider; yani uygulamanın hangi sürümü göreceğine hub sahibi karar verir.

## Kendi yapınız ve güncellemeler

Yapılar, `release-desktop` iş akışı tarafından GitHub sürümlerine eklenir; iş akışı, `apps/desktop/src-tauri/tauri.conf.json` içindeki sürümle eşleşen `desktop-v0.2.0` gibi bir etiket gönderilince çalışır. Her sürümde Mac türü başına bir `.dmg` bulunur. İş akışı sürümü taslak olarak oluşturur; GitHub'da açın ve dosyalar eklendiğinde yayımlayın.

Herkes bir fork'tan kendi masaüstü yapısını yayımlayabilir. Güncelleyicinin açık anahtarı depoda saklanmaz; iş akışı derleme sırasında ekler. Kendini güncelleme yalnızca şu ikisi de ayarlıysa açılır:

- Depo değişkeni `TAURI_UPDATER_PUBKEY`: açık anahtar (`.key.pub` dosyasının içeriği).
- Depo gizli değerleri `TAURI_SIGNING_PRIVATE_KEY` (özel anahtar, dosya içeriği) ve `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (parolası).

Çifti `apps/desktop` içinde `bun run tauri signer generate` ile üretin. Özel anahtarı saklayın: bir açık anahtarla derlenen uygulamalar yalnızca eşleşen özel anahtarla imzalanmış güncellemeleri kabul eder.

Değişken ya da özel anahtar yoksa derleme yine başarılı olur, bir uyarıyla. Bu yapıda güncelleyici dosyaları olmaz ve uygulama güncelleme denetlemez; kullanıcılar sonraki `.dmg`'yi elle kurar.

## Güncellemeleri hub'ınıza yayımlama

`scripts/release-desktop.sh <sürüm> <notlar>` Mac'inizde derler ve imzalı güncellemeyi bir hub'a yükler; böylece o hub'ın uygulamaları kendini günceller. `updater.key`, `updater.key.pub` ve `updater-key.password` dosyalarını `~/.config/scherff-desktop` içinden okur (`SCHERFF_SECRETS_DIR` ile değiştirilir), hub yönetici token'ını (hub'ın `adapters/web/ota/admin-token` dosyası) `~/.config/scherff-android/ota-admin-token` dosyasından okur (`SCHERFF_OTA_TOKEN_FILE` ile değiştirilir) ve yönetim adresini `SCHERFF_HUB_ORIGIN`'den alır. Yönetim portu Docker yığınında dışarı açılmaz; bkz. `hub-docker.md`.
