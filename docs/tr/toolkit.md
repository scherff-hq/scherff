[English](../toolkit.md)

# Araç takımı: tek MCP sunucu listesi

Her makinedeki her yapay zekâ sağlayıcısının kendi MCP sunucu listesi ve her listede kendi anahtarları vardır. Araç takımı tek listeyi hub'da tutar ve her makinede Claude, Codex, Gemini ve Antigravity ayarlarına yazar. Santral'i, sonra Araç takımı'nı açın.

|                                                                              |                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| ![Telefon: Araç takımı MCP sunucu kartları](../images/tr/toolkit-phone.webp) | ![Masaüstü: Araç takımı MCP sunucu kartları](../images/tr/toolkit-desktop.webp) |

Telefonda (solda) ve masaüstünde (sağda) Araç takımı: her MCP sunucusu için bir kart, sırları ve yazıldığı makineler. Ekran görüntüleri uydurma demo verisi gösterir.

## Liste

Her kaydın bir adı ve iki türden biri vardır:

- Uzak sunucu: internetteki bir adres (yalnızca https). Makineler ona doğrudan bağlanmaz; hub'a bağlanır, hub sunucuya bağlanır. `Authorization` gibi başlık adları ekleyebilirsiniz.
- Makinede çalışan sunucu: bir komut, argümanlar ve ortam değişkeni adları. Hub'da listelenir, makinede yine yapay zekâ aracı başlatır.

Kayıt adı harf, rakam, `_` ve `-` içerir; harf ya da rakamla başlar. Ad, sunucunun yapay zekâ aracındaki adıdır; bu yüzden Scherff ön ek eklemez.

## Sırlar hub'da kalır

Başlık ve ortam değişkeni değerleri yalnızca hub'da, hub ana klasöründeki `toolkit/secrets.json` dosyasında (kip 600) saklanır. Ekran yalnızca yazma yönündedir: "ayarlı" ya da "ayarlı değil" gösterir, değeri asla göstermez. Değerler ayarlara, panele, olaylara, mesajlara ve günlüklere girmez; bir makine yalnızca kendi çalıştırdığı makine sunucusunun değerlerini alır.

## Çalışıyor mu?

"ayarlı" yalnızca bir değer girildiğini söyler. Gerçekten çalışıp çalışmadığını her uzak sunucunun altındaki satır gösterir: hub sunucuya kendisi bağlanır ve araçlarını sayar. Bunu sunucuyu ya da bir değeri kaydettiğinizde, hub açıldıktan yaklaşık bir dakika sonra ve "Dene"ye bastığınızda yapar. Satır, deneme saatiyle birlikte şunlardan birini gösterir:

- Çalışıyor, araç sayısıyla.
- Anahtar kabul edilmedi. `Authorization` değerinde yalnız anahtar varsa ekran eksik `Bearer` kelimesini hatırlatır.
- Bu adreste MCP sunucusu yanıt vermiyor.
- Sunucuya ulaşılamıyor.

Bütün başlıkların değeri girilene kadar satır görünmez. Makinede çalışan sunucular denenmez, çünkü onları hub başlatmaz.

## Uzak sunucuya erişim

Makinelere gerçek adres yerine `<hub adresi>/agent/mcp/<id>` verilir. Hub makineyi doğrular, gerçek başlıkları ekler, isteği iletir ve yanıtı tamponlamadan akıtarak geri verir. Gerçek sunucunun girişinden hiçbir şey makineye ulaşmaz. Sunucu 401 dönerse ya da yönlendirirse makine giriş sayfası değil, düz bir hata görür.

Proxy için Caddy'de değişiklik gerekmez: Docker kurulumu `/agent*` yolunu zaten hub'a yollar ve Caddy `text/event-stream` yanıtlarını bekletmeden geçirir. `/agent/model/` altındaki model proxy'sinin daha sıkı gereksinimleri vardır; bkz. [install/hub-bare.md](install/hub-bare.md#3-önüne-https-koyun).

## Makineye özel erişim anahtarı

Her makine kendine ait rastgele bir erişim anahtarı alır. Hub yalnızca özetini (hash) saklar. Agent anahtarı `~/.scherff/toolkit/credential` dosyasında tutar (kip 600). Codex (`~/.codex/config.toml`), Gemini CLI (`~/.gemini/settings.json`) ve Antigravity (`~/.gemini/config/mcp_config.json`) anahtarı kaydın `Authorization` başlığında taşır; agent anahtarı bu dosyalara yazarken dosyaları kip 600 yapar. Claude anahtarı hiç taşımaz: kaydı, kimlik dosyasını okuyan küçük bir yardımcıyı çalıştırır. Yalnızca proxy için geçerlidir; panel ya da makine bağlantısı için geçmez. "Erişim anahtarını yenile" yenisini üretir: makine yeniden bağlanınca alır, eski anahtar hemen durur. Makineyi iptal etmek anahtarını da kaldırır. Aynı anahtar, Hesaplar ekranındaki API bağlantıları için model proxy'sini de açar; bu yüzden yenilemeden sonra zaten açık olan API oturumları yeniden açılmalıdır. MCP ve abonelik oturumları etkilenmez.

## Scherff bir makineye ne yazar

Agent listeyi bulduğu her sağlayıcıya yazar: Claude (`~/.claude.json` ve her Claude hesap klasörü; `claude mcp` ile, olmazsa dosya düzenleyerek), Gemini CLI ve Antigravity (her Gemini hesabının kendi `.gemini` klasörü var) ve Codex (`config.toml` içinde `# scherff-toolkit begin` ile `# scherff-toolkit end` arasındaki blok; yalnızca `~/.codex` varsa). Uzak kayıtlar `<hub adresi>/agent/mcp/<id>` adresini gösterir. Makinede çalışan sunucu `toolkit-exec.ts` üzerinden başlatılır; değişkenlerini `~/.scherff/toolkit/env/<ad>` dosyasından (kip 600) okur.

Agent yalnızca kendi yazdığı kayıtlara dokunur: yazdığını ve parmak izini `~/.scherff/toolkit/manifest.json` dosyasına (kip 600) kaydeder. Listeden çıkan kayıtlar yalnızca hâlâ değişmemişse silinir. Ekran makine ve kayıt başına şunu gösterir:

- Yazıldı: yerinde.
- Aynı adla başka bir sunucu zaten var: sizinkine dokunulmaz, bir şey yazılmaz.
- Bu makinede değiştirilmiş, dokunulmadı: elle düzenlediniz, Scherff artık dokunmaz.
- Eksik ya da yazılamadı, nedeniyle birlikte.

## İçe al, değiştir, bırak

"Bu makinede zaten olanlar" makinenin zaten sahip olduğu sunucuları, sır değerleri olmadan listeler.

- Listeye ekle: onaylarsınız, agent kaydı başlık değerleriyle birlikte hub'a gönderir ve listeye girer.
- Scherff kopyasını kullan: ikinci kez onaylarsınız, o makinedeki özgün kayıt Scherff kaydıyla değiştirilir. Özgün önce `~/.scherff/toolkit/backup/` klasörüne `<dosya>-<zaman>.json` adıyla yedeklenir (kip 600) ve bildirim dosyanın adını söyler.
- Bırak: Scherff o makinedeki kaydı yönetmeyi bırakır. Scherff'in yazdığı ve kimsenin düzenlemediği kayıt silinir; düzenlenmiş olan olduğu gibi kalır.

## Plugin’ler

Claude Code plugin’i; içinde skill, komut, ajan tanımı ve MCP sunucusu olan bir klasördür. "Plugin ekle" onu bu parçalara ayırır ve her parçayı bütün makinelerin ve sağlayıcıların kullanabileceği yere koyar. `sahip/depo` ya da https git adresi yazar, okuyacak makineyi seçersin. Depoda pazar yeri varsa önce plugin listesi gelir; arar, birini açarsın.

| Parça              | Nereye gider                                                       | Kim görür                            |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------ |
| Skill              | [Ortak hafıza](shared-memory.md) üzerinden `~/.claude/skills/<ad>` | Claude, Codex, Gemini ve Antigravity |
| Komut, ajan tanımı | Ortak hafıza üzerinden `~/.claude/commands`, `~/.claude/agents`    | Claude                               |
| MCP sunucusu       | Yukarıdaki liste                                                   | Her makinede her sağlayıcı           |
| Hook, LSP, ayar    | Taşınmaz; ekran dışarıda kalanları yazar                           |                                      |

Hiçbir şey yazılmadan önce bütün parçaları görür, istemediğinin işaretini kaldırırsın. Taşınamayan parça nedenini söyler: plugin’in kendi klasörünü (`CLAUDE_PLUGIN_ROOT`) istiyordur, kısayol içeriyordur, 5 MB’tan ya da 500 dosyadan büyüktür ya da sunucunun adresi veya komutu değişken istiyordur. Plugin’in değerini boş bıraktığı başlık ya da değişken (`${TOKEN}`) listeye "ayarlanmadı" olarak girer; değerini sunucunun kartından yazarsın. Yalnız tarayıcıda girişle çalışan sunucu henüz kullanılamaz.

- Kopyalar o anda en yeni olandan değil, ekranda görünen commit’ten alınır.
- Aynı addaki başka bir şeyin üstüne asla yazılmaz. İçerik zaten birebir aynıysa plugin onu üstlenir.
- Skill, komut ve ajan tanımları için o makinede ortak hafızanın eşit olması ve deponun bu klasörleri paylaşması gerekir. MCP sunucuları için gerekmez.
- "Güncelleme ara" aynı adresi yeniden okur. İşaretsiz bıraktığın kopyalar ve plugin’de artık olmayan parçalar kaldırılır. Listede olan sunucular olduğu gibi kalır.
- "Kaldır" kopyaları ortak hafızadan, dolayısıyla bütün makinelerden siler; plugin’in sunucularını değerleriyle birlikte listeden çıkarır.
- Elle değiştirdiğin kopya ne güncellenir ne silinir; Santral’deki bir mesaj adını söyler.

Plugin, bütün makinelerindeki yapay zekâya talimat ve program verir. Scherff içeriğini değerlendirmez, bu yüzden yalnız güvendiğin plugin’leri ekle.

## Hub kapalıyken

Uzak araçlar hub üzerinden geçer; hub kapalıyken hiçbir makinede kullanılamaz. Makinede çalışan sunucular etkilenmez.
