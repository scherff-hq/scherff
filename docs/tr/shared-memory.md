[English](../shared-memory.md)

# Ortak hafıza ve devir

Her yapay zekâ konuşması, önceki konuşmalardan kalan bilginin nerede olduğu söylenmedikçe sıfırdan başlar. Scherff her makinedeki her oturum için, Claude, Gemini ve Codex'te, tek bir hafıza tutabilir ve uzun bir oturumu yeni bir oturuma devredebilir. Bunu bir kez, tüm hub için, Santral'de kurarsınız; makinelerde terminal işi gerekmez.

## Kurulum

Santral'i, sonra Hafıza ve devir'i açın. Ekran, bir hub'da ilk girişinizden sonra bir kez kendiliğinden açılır; sonra Santral'deki kartından bulursunuz. Kaydet'e basana kadar hiçbir şey uygulanmaz ve kart "Henüz kurulmadı" der. Ekranda şunlar var:

- Uzun oturumları devret (varsayılan açık). Bir oturum token eşiğine ulaşınca agent bir devir notu ister ve yeni bir oturumda devam eder. Varsayılanlar: 200000 token'da devret, arka plan ajanlarını 300000 token'da böl, yeni oturumu 90000 ms bekle. Üç sayı da sıfırdan büyük tam sayı olmalı.
- Ortak hafıza, üç kaynaktan biri:
  - Scherff'te tut (varsayılan). Hub özel bir git deposu tutar; makineler zaten sahip oldukları kimlik bilgileriyle hub üzerinden eşitlenir. GitHub hesabı gerekmez. Hub'da `git` kurulu olmalı; değilse seçenek kullanılamaz görünür.
  - Kendi git depom. Adresi yazarsınız; her makinenin bu adrese okuma ve yazma erişimi olmalı (o makinede bir SSH anahtarı ya da git token'ı). Ekran her makine için "Erişim var" ya da "Erişim yok" gösterir. Boş bir bare depoyu kendiniz oluşturuyorsanız varsayılan dalın `main` olması için `git init --bare --initial-branch=main` ile oluşturun.
  - Kapalı. Scherff hafızayla hiçbir şey yapmaz.
- Scherff hafıza kurallarını ekle (varsayılan açık). Hafızanın nasıl yazılıp bölüneceğini anlatan `scherff-memory-rules.md` dosyasını ekler; `CLAUDE.md` dosyasına tek bir referans satırı eklenir.
- Becerileri Codex, Gemini ve Antigravity ile paylaş (varsayılan açık). `~/.claude/skills` içindeki her beceri, bu araçların becerilerini okuduğu `~/.agents/skills` altına da bağlanır. Kaynak Kapalı iken anahtar devre dışı kalır. [Beceriler](#beceriler) bölümüne bakın.
- Uzun işlerde iş kartlarını kullan (varsayılan açık). Hafıza kuralları ekliyken kurallar dosyası, her oturuma birkaç dakikadan uzun süren işi `start_job` ile başlatmasını, zaten çalışan bir işi ise `watch_job` ile izletmesini de söyler; böylece sahibi bir iş kartı görür ([jobs.md](jobs.md)). Kapatırsanız, hafıza kuralları açıkken, dosyada bu bölüm olmaz; hafıza kuralları kapalıyken anahtar bir şey yapmaz ve devre dışı kalır.

Şimdi bağlı olan ve sonradan eklenen her makine kaydedilen ayarları hemen uygular. Çevrimdışı olan makine bir sonraki bağlanışında alır. Makine ekle penceresi bunu söyler. Burada kaydedilen ayarlar her makinede `agent.json` içindeki `rollover` bloğunun yerine geçer ([configuration.md](configuration.md#agent-agentjson)).

## Neler paylaşılır, neler paylaşılmaz

Hafıza deposu üzerinden paylaşılanlar: `CLAUDE.md`, `GEMINI.md`, `scherff-memory-rules.md`, `runbooks/`, `skills/`, `agents/`, `commands/` ve `projects/*/memory/`.

Asla paylaşılmayanlar: oturumlar ve konuşma kayıtları, geçmiş, kimlik bilgileri, `.claude.json`, önbellekler, `plugins/` klasörü ve `settings.json` (makinenin yollarını ve hook'larını tutar). Scherff'in yazdığı `.gitignore` yalnız paylaşılan yolları sayar ve zaten sahip olduğunuz bir depoda bile yalnız paylaşılan yollar commit'lenir.

Gizli bilgi gibi görünen dosyalar (özel anahtarlar; GitHub, AWS, Slack, Google, Anthropic ve OpenAI anahtarları; Telegram bot token'ları; JSON web token'ları) tutulur ve gönderilmez. Santral bunları makine başına listeler.

## Makine nasıl eşit kalır

Hafıza klasörü `~/.claude`'dur ve bir git deposuna dönüşür. Scherff oturum başlarken çeker; hafızayı değiştiren bir turdan yaklaşık 10 saniye sonra commit'ler ve gönderir. Hafıza dosyalarınızın metnini değiştirmez: yalnız eksik dosyaları ekler, ayarlar metnini değiştirdiğinde kendi `scherff-memory-rules.md` dosyasını yeniden yazar ve bunu yalnız dosya hâlâ Scherff'in yazdığı bir metni taşıyorsa yapar (sizin düzenlediğiniz dosyaya dokunmaz), `CLAUDE.md` ya da `GEMINI.md` dosyasına en fazla bir referans satırı ekler ve clone, fetch, rebase, commit, push çalıştırır. Zorla göndermez, dosyalarınızı silmez. Klasörü başka bir git işlemi kullanıyorsa (kilit ya da süren bir rebase) Scherff o turu atlar ve bir sonraki tetiklemede dener.

Zaten `~/.claude` olan bir makine katılırken hafızası korunur ve ortak kopyaya eklenir; klasörün ilgisiz kendi geçmişi varsa, başka bir uzak depoyu izliyorsa ya da bir dosyaysa Scherff ona dokunmaz ve Santral nedenini söyler.

Kendi deponuz bazı paylaşılan yolları dışarıda bırakıyorsa Santral bunları listeler; "Bunları da paylaş" onları deponun `.gitignore` dosyasına ekler.

## Hesaplar

Her Claude hesap klasörü (varsayılan ve ek hesaplar) makinenin `~/.claude` klasörüne bağlanır: `settings.json`, `CLAUDE.md`, `skills`, `agents`, `commands`, `plugins` ve `projects` oradakilere bağlantı olur; böylece her hesap aynı ortak hafızayı okur (`settings.json` ve `plugins` makinede kalır, eşitlenmez). Gemini'nin `~/.gemini/GEMINI.md` dosyası `GEMINI.md` içindeki ortak talimatlara bağlantı olur; Codex'in `~/.codex/AGENTS.md` dosyası da öyle. Bu, makine katılırken ve her hesap eklenişinde olur. Scherff yalnız eksik olanı bağlar.

Bir hesabın bu adlardan birinde kendi gerçek klasörü ya da dosyası varsa Scherff ona dokunmaz. Santral engelleyeni dosya sayısı ve boyutuyla gösterir ve bir "Taşı ve bağla" düğmesi sunar. Taşıma önce hiçbir şeyin kaybolmayacağını denetler: iki tarafta da bulunan dosyalar aynı olmalı, değilse durur ve onları adıyla söyler. Sonra eksikleri ortak klasöre kopyalar, eski klasörün adını yanında bir yedeğe çevirir (adında `scherff-backup` geçer) ve yerine bağlantıyı koyar. Hiçbir şey silinmez.

## Beceriler

"Becerileri Codex, Gemini ve Antigravity ile paylaş" açıkken Scherff, `~/.claude/skills` içindeki her beceri klasörünü `~/.agents/skills/<ad>` olarak bağlar. Bunu makine katılırken ve her çekmeden sonra yapar; en az bir beceri varsa `~/.agents/skills` klasörünü oluşturur. Gemini hesabının ana klasörü, `~/.agents` yansısı üzerinden aynı klasörü görür. Bir bağlantı yalnız `~/.claude/skills` içini gösterdiği sürece Scherff'indir; becerisi oradan kalkınca Scherff bağlantıyı siler. `~/.agents/skills` altında aynı adlı gerçek klasöre, dosyaya ya da başka yere giden bağlantıya hiç dokunulmaz: Santral onu makinenin altında "Taşı ve bağla" düğmesiyle listeler ve Hesaplar bölümündeki gibi denetlenip `~/.claude/skills/<ad>` içine taşınır. Anahtarı kapatmak yeni bağlantıları durdurur; yapılmış bağlantılar kalır.

## Çakışmalar

İki makine ayrıyken aynı hafıza satırını değiştirirse git birleştiremez. O makine "Hafızada çakışma var" gösterir ve Scherff hiçbir şey göndermeden onu eşitlemeyi durdurur. O makinedeki bir sonraki oturum şu notla başlar:

> ~/.claude has unsynced memory changes that conflict with the shared copy: run git pull --rebase in ~/.claude, resolve by editing the files, commit and push.

Yapay zekâ, iki tarafın da hiçbir satırı kaybolmayacak şekilde dosyaları düzenleyerek çözer, düz bir cümleyle commit'ler ve gönderir. Eşitleme kendiliğinden sürer ve durum "Eşit"e döner. Agent bu arada yeniden başlarsa yerel commit'ler korunur.

## Kendi deponuza geçmek

"Scherff'te tut"tan kendi deponuza istediğiniz zaman geçebilirsiniz. Scherff tüm geçmişi deponuza gönderir ve her makine uzak deposunu değiştirir. Scherff kopyası salt okunur olur ve ekran "Scherff kopyasını kaldır" sunar: onayınızdan sonra kopyayı hub üzerinde kenara taşır (silmez).

## Scherff olmadan

Agent'ı hub ayarı olmadan çalıştırıyorsanız ya da aynı pratiği Scherff'siz, düz git ile istiyorsanız elle kurabilirsiniz. Scherff'in hiçbir parçası buna bağlı değildir.

### Neden

- Kararlar, kurallar, yollar ve uzun işlerin durumu konuşma bitince kaybolmaz.
- Bir sağlayıcıdan diğerine taşınan konuşma aynı bilgiyle başlar.
- Depo sayesinde geçmiş, gözden geçirme ve her makinede bir kopya olur.

### Düzen

```
<MEMORY_ROOT>/
  .gitignore                     yalnız hafıza klasörleri izlenir
  projects/<proje-anahtarı>/memory/
    MEMORY.md                    dizin: her hafıza için bir satır
    <ad>.md                      her dosyada tek bir hafıza
```

`<proje-anahtarı>`, proje klasörünün tam yolunda harf ya da rakam olmayan her karakterin `-` yapılmış hâlidir (örneğin `/Users/ben/kod/uygulama` → `-Users-ben-kod-uygulama`). Claude Code `~/.claude/projects` altında bu düzeni kullanır; `<MEMORY_ROOT>` `~/.claude` olursa Claude için ek kurulum gerekmez.

Bir hafıza dosyası:

```markdown
---
name: kisa-kebab-ad
description: tek satır; dosyayı açıp açmamaya karar vermek için
metadata:
  type: user | feedback | project | reference
---

Bilgi. feedback ve project hafızalarına **Why:** ve **How to apply:** satırları eklenir.
```

### Talimat

Hafızayı paylaşacak her sağlayıcının genel talimat dosyasına aşağıdaki metni ekleyin, `<MEMORY_ROOT>`'u kendi yolunuzla değiştirin. Metin İngilizcedir; modeller için dil fark etmez.

| Sağlayıcı                | Genel talimat dosyası                                                 |
| ------------------------ | --------------------------------------------------------------------- |
| Claude Code              | `~/.claude/CLAUDE.md` (hafıza yerleşik; yalnız senkron kısmı gerekir) |
| Gemini (Antigravity CLI) | `~/.gemini/GEMINI.md`                                                 |
| Codex                    | `~/.codex/AGENTS.md`                                                  |

Metnin kendisi için İngilizce sayfadaki [The instruction](../shared-memory.md#the-instruction) bölümüne bakın.

### İsteğe bağlı: hafızayı küçük tutmak

Her konuşma `MEMORY.md`'yi ve gösterdiği dosyaları okur; büyük hafıza dosyaları her başlangıçta token harcar. Bu ikinci talimat dosyaları hiçbir şey kaybetmeden küçük tutar: bir dosya yaklaşık 25 KB'ı geçince bitmiş geçmiş, yalnız gerektiğinde açılan arşiv parçalarına taşınır. İsterseniz ortak hafıza talimatının arkasına ekleyin.

Metnin kendisi için İngilizce sayfadaki [Optional: keeping memory small](../shared-memory.md#optional-keeping-memory-small) bölümüne bakın. Kısaca:

- Dizindeki satırın gösterdiği tek dosya işi sürdürmeye yetmeli: nerede kalındı, sırada ne var, geçerli kararlar ve yollar.
- Yalnız ~25 KB'ı geçince ve yalnız arşivlemek için bölünür; bitmiş geçmiş `<dosya>_<konu>.md` parçalarına aynen taşınır, satır kaybı kontrol edilir.
- Parçalar `MEMORY.md`'ye eklenmez; ana dosyada `[[parça-adı]]` satırı kalır.
- Bir iş alanının dizinde tek başlangıç satırı olur; yenisi gelince eskisi TARİHSEL diye işaretlenir.

### Elle kurulum

1. Gizli bir depo açın ve `<MEMORY_ROOT>`'a klonlayın (ya da mevcut `~/.claude`'u depoya çevirin).
2. Yalnız hafıza klasörlerini izleyen bir `.gitignore` ekleyin; oturumlar, ayarlar ve kimlik bilgileri dışarıda kalır:
   ```
   /*
   !/.gitignore
   !/projects/
   /projects/*/*
   !/projects/*/memory/
   ```
3. Yukarıdaki talimatı (isterseniz hafızayı küçük tutma talimatını da) her sağlayıcının genel talimat dosyasına ekleyin.
4. Diğer makinelerde aynı depoyu aynı yere klonlayın.

### Sınırlar

- İki asistan aynı anda yazarsa çakışabilir; göndermeden önce çekmek bunu seyrekleştirir, olursa git çakışmayı gösterir.
- Hafıza proje klasörü başınadır: farklı bir worktree yolu farklı bir proje anahtarıdır.
- `isolation: "home"` kullanan ek Scherff hesaplarının kendi ev klasörü vardır: talimat dosyasını `accounts.shared` listesine ekleyin (Gemini için `".gemini/GEMINI.md"`), böylece her hesap onu okur.
- Talimat modelden pratiğe uymasını ister; Scherff bunu zorlamaz.
