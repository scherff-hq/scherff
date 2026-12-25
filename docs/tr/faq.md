[English](../faq.md)

# Sık sorulan sorular

## Scherff nedir, tek cümleyle?

Yapay zekâ kodlama ajanları için kendi sunucunuzda çalışan, açık kaynaklı bir kontrol merkezi: sizin çalıştırdığınız bir hub ile her makinede küçük bir agent; böylece tüm makinelerinizdeki Claude Code ve Gemini oturumlarını web panelinden, masaüstü uygulamasından, Android telefon uygulamasından ya da Telegram'dan çalıştırır ve yanıtlarsınız.

## Scherff modeli çalıştırır mı?

Hayır. Agent, zaten kurduğunuz CLI'ı (`claude` ya da Agent Client Protocol konuşan başka bir ajan) `tmux` içinde başlatır. Aboneliğiniz, API anahtarınız ve sağlayıcı ayarlarınız terminalinizdeki gibi kullanılır.

## Ücretsiz mi? Barındırılan bir sürümü var mı?

MIT lisanslıdır ve ücretsizdir. Barındırılan sürüm yoktur: hub'ı kendiniz çalıştırırsınız.

## Herkese açık adresi olan bir sunucuya ihtiyacım var mı?

Telefon ve Telegram'ın hub'a ulaşması, agent'ların da ona dışarıdan bağlanması gerekir; yani hub'ın her ikisinin de erişebileceği bir adresi olmalı. Docker kurulu küçük bir VPS kolay yoldur. Ev ağınızdaki bir hub, evdeyken çalışır; dışarıdan ise Tailscale gibi bir VPN ya da Cloudflare Tunnel gibi bir tünelle çalışır; yeter ki hub'a bir `https://` adresi, agent'lara bir `wss://` adresi versin. Hub TLS'i kendisi sonlandırmaz.

## Makinelerin açık portu olması gerekir mi?

Hayır. Her agent hub'a dışarı doğru bir WebSocket açar.

## Bir hub'ı birkaç kişi kullanabilir mi?

Hayır. Tek bir sahip vardır. Giriş yapan herkes tam denetim kazanır; bkz. [security.md](security.md).

## Hangi sistemler destekleniyor?

Hub: Linux ve macOS (Docker ya da Bun). Agent: Linux ve macOS. Windows desteklenmez; agent, systemd açık bir WSL2 içinde çalışır. Masaüstü uygulaması: macOS. Telefon: Android (kaynaktan derlenir); iPhone uygulaması planlanıyor. Yerel Windows desteği katkıda bulunanlara açıktır.

## iPhone uygulaması var mı?

Henüz yok; planlanıyor ve katkıya açık (bkz. [yol haritası](README.md#yol-haritası--katkılar-açık)). Şimdilik telefonun tarayıcısında web panelini ya da uyarılar için Telegram'ı kullanın. Bkz. [install/phone.md](install/phone.md).

## Android uygulaması neden kendi Firebase projemi istiyor?

Push, Firebase üzerinden gider ve her kendi sunucusunu işleten kişinin, bildirim trafiğini kimsenin görmemesi için kendi Firebase projesine ihtiyacı vardır. Hazır APK yoktur: `google-services.json` ile kendinizinkini derleyin ve hub'a bir servis hesabı anahtarı verin. Bkz. [install/phone.md](install/phone.md).

## Claude Code dışındaki ajanlarla kullanılabilir mi?

Evet. Claude Code yerleşiktir. Agent Client Protocol konuşan her ajan, `agent.json` içinde bir `providers` kaydıdır; [Codex](codex.md) ve Antigravity üzerinden Gemini (`agy acp`) yerleşiktir. Bazı özellikler yalnızca Claude içindir: canlı terminal, compact, alt ajan listesi ve bir oturumu başka bir makineye devretme. Diğer sağlayıcılar salt okunur bir etkinlik görünümü alır. Bkz. [configuration.md](configuration.md#sağlayıcılar-providers).

## Birden fazla Claude hesabı kullanabilir miyim?

Evet. Hesapları Santral ekranından ekleyin; kota hesap başına izlenir. Yeri ya da kotası biten bir oturum, bir devir notuyla ("Başka modelle devam et") başka bir hesapta ya da sağlayıcıda sürebilir. Buna güvenmeden önce sağlayıcınızın koşullarına bakın.

## Çalışan oturumlarım agent yeniden başlayınca ya da güncellenince sürer mi?

Oturumlar `tmux` içinde yaşar; agent yeniden başlarken ya da güncellenirken çalışmaya devam ederler. Agent yeniden bağlandığında onları hub'a tekrar bildirir.

Makinenin kendisi yeniden başlarsa `tmux` da durur. Makine açılıp agent bağlandıktan sonra hub, yeniden başlatmanın yarıda kestiği Claude oturumlarını konuşmalarıyla birlikte sırayla geri açar. Oturumlar yeni mesajınızı bekler; yarım kalan iş kendiliğinden sürmez. Kapatmış olduğunuz ve bu arada başka makinede sürdürdüğünüz oturumlara dokunulmaz. macOS'ta agent, siz oturum açtıktan sonra başlar.

## Birden fazla oturumu aynı anda görebilir miyim?

Evet, web panelinde ve masaüstü uygulamasında en çok dört oturum. Listede oturuma sağ tıklayıp **Yanda aç** deyin ya da Cmd (Windows ve Linux'ta Ctrl) basılıyken tıklayın. Yerini seçmek için oturumu listeden, açık bir sohbeti de başlığından tutup başka bir sohbetin kenarına sürükleyin; ortasına bırakırsanız yer değiştirirler. Boyutlandırmak için iki sohbetin arasındaki çizgiyi sürükleyin. Yerleşim o tarayıcıda saklanır. Dar pencerede tek sohbet görünür.

## Verilerim nerede?

Hub'da: konuşmalar veritabanında (SQLite dosyası ya da PostgreSQL), konuşma kayıtları ve dosyalar hub ana klasöründe, saklama süresi boyunca. Her makinede: agent'ın durumu ve gelen kutusu `~/.scherff` içinde. Telegram ya da Firebase push'u açmadıkça hiçbir şey başka bir yere gönderilmez.

## Nasıl yedek alırım?

[install/hub-docker.md](install/hub-docker.md#veri-ve-güncelleme) ve [install/hub-bare.md](install/hub-bare.md#yedekleme) sayfalarındaki yedekleme notlarına bakın.

## Hub'ın alan adını nasıl değiştiririm?

`SCHERFF_SITE` ve `SCHERFF_PUBLIC_ORIGIN` değerlerini (ya da `hub.json` içindeki `publicOrigin`) değiştirin, yeniden başlatın, agent'ları yeni `wss://` adresine yöneltin (yeniden `scherff pair`, sonra yeniden başlatmak için `scherff install agent`) ve telefonları yeniden eşleyin.

## Kendi entegrasyonumu yazabilir miyim?

Evet: adapter'lar ve eklentiler düz TypeScript modülleridir. Bkz. [plugins.md](plugins.md) ve [architecture.md](architecture.md).

## İsteğe bağlı ortak hafıza sayfası nedir?

[shared-memory.md](shared-memory.md), Claude'un ve diğer sağlayıcıların hepsinin okuduğu tek bir hafıza klasörünü bir git deposunda tutma pratiğini anlatır. Scherff'in buna ihtiyacı yoktur.

## Hataları nereye bildiririm, özellik nereden isterim?

GitHub sorun takipçisinde; ikisi için de şablonlar vardır. Güvenlik sorunları özel açık bildirimi üzerinden gider ([../../SECURITY.md](../../SECURITY.md); İngilizce).
