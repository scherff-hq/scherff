[English](../../install/phone.md)

# Telefon uygulaması

Telefon uygulaması kendi deposundadır: [scherff-hq/scherff-mobile](https://github.com/scherff-hq/scherff-mobile). Şimdilik yalnızca Android uygulaması vardır; iPhone uygulaması planlanıyor. Hazır indirme yoktur: APK'yı kaynaktan kendiniz derlersiniz; o deponun README'sini ve kılavuzlarını izleyin (`docs/install/android-build.md`, `docs/install/push-firebase.md`).

Önce çalışan bir hub gerekir ([../quick-start.md](../quick-start.md)).

## Android

1. APK'yı mobil deponun README'sinde anlatıldığı gibi derleyin. Kendi imza anahtarınız, `google-services.json` dosyalı kendi Firebase projeniz (dosya olmadan derleme durur) ve bir güncelleme imza anahtar çifti gerekir. Uygulama kodu Firebase'in var olmasını bekler; bu yüzden Firebase projesiz derleme desteklenmez.
2. APK'yı telefona kopyalayıp açın. Android, bu kaynaktan (tarayıcınız ya da dosya yöneticiniz) uygulama kurmaya izin vermenizi ister. Bu kurulum için izin verin.
3. Uygulamayı açın ve eşleyin (aşağıda).

Push bildirimleri için ayrıca hub'da aynı Firebase projesinden bir servis hesabı anahtarı olmalıdır; bkz. [hub-docker.md](hub-docker.md#push-bildirimleri). Bu anahtar yoksa uygulama çalışır ama hub push göndermez.

Farklı bir anahtarla imzalanmış APK, ötekinin üstüne kurulamaz: önce kaldırın; bu eşlemeyi kaybettirir.

## iPhone

iPhone uygulaması planlanıyor ve katkıya açık (bkz. [../../README.md](../../README.md#roadmap--contributions-welcome); İngilizce). O gelene kadar telefonun tarayıcısında web panelini kullanın ya da uyarılar için Telegram'ı ([../telegram.md](../telegram.md)) kullanın.

## Uygulamayı hub'ınızla eşleme

1. Web panelinde Santral, Cihazlar, Cihaz bağla yolunu izleyin. Bir QR kod ve bir bağlantı görünür. Bir kez çalışırlar ve 10 dakika sonra geçerliliklerini yitirir (Yeni kod oluştur ile yenilenir).
2. Uygulamada QR kodu okutun ya da bağlantıyı yapıştırın. Android'de bağlantıyı telefonda açmak ayrıca bir Uygulamada aç düğmesi sunar.
3. Telefon artık Cihazlar altında listelenir; oradan kaldırabilirsiniz. 180 gün kullanılmayan bir cihaz çalışmaz olur ([../configuration.md](../configuration.md#web-adapter-seçenekleri) içindeki `deviceIdleDays`).

Eşlediğiniz hub adresi, uygulamanın her şey için kullandığı adrestir. Hub'ın alan adını değiştirmek yeniden eşleme demektir.
