[English](../../README.md)

# Scherff

Scherff, Claude Code oturumlarınızı (ve diğer komut satırı kodlama ajanlarını) tüm kendi makinelerinizde tek bir yerden çalıştırmanızı ve izlemenizi sağlar: bir web paneli, masaüstü uygulaması, telefon uygulaması ya da Telegram üzerinden. Hub'ı kendiniz barındırırsınız; konuşmalarınız, dosyalarınız ve token'larınız kendi sunucularınızda kalır.

![Masaüstünde oturum listesi ve bir sohbet](../images/desktop-chat.webp)

## Neler sunar

- **Her makine için tek liste.** Her Mac ya da Linux makinesindeki küçük bir agent oturumları başlatır ve izler (oturumlar `tmux` içinde çalışır). Hub her oturumu geçmişiyle bir konuşma olarak tutar.
- **Her yerden yanıt verin.** Ajanın izin istekleri ve soruları, web panelinde, telefon uygulamasında ve Telegram'da düğmeli kartlar olarak gelir. Push bildirimleri Android uygulamasına ulaşır (kendi Firebase projenizle derlenmiş bir APK).
- **Canlı terminal**: her Claude oturumu için, telefonlara uygun bir tuş çubuğuyla; diğer ajanlar için salt okunur bir etkinlik görünümü.
- **İki yönlü dosya aktarımı**, oturum meşgulken gönderdiğiniz mesajlar için bir kuyruk, terminalin ekran görüntüleri, alt ajan listesi ve makineler arası depo eşitleme.
- **Birden çok hesap ve sağlayıcı.** Claude yerleşiktir. Agent Client Protocol (ACP) konuşan her ajan `agent.json` içinde tek bir kayıttır; Antigravity üzerinden Gemini yerleşiktir. Kota hesap başına izlenir ve bir oturum bir devir notuyla başka bir hesapta ya da sağlayıcıda sürebilir.
- **İstemciler:** web paneli (her modern tarayıcı), macOS masaüstü uygulaması, Android uygulaması (kaynaktan derlenir), Telegram. iPhone uygulaması yoktur.
- Hub ve agent için küçük bir SDK ile **eklentiler**.

|                                                              |                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![Telefon: oturum listesi](../images/phone-list.webp)        | ![Telefon: markdown, kod ve tablo içeren sohbet](../images/phone-chat.webp) |
| ![Masaüstü: canlı terminal](../images/desktop-terminal.webp) | ![Masaüstü: Santral](../images/desktop-control.webp)                        |

Ekran görüntüleri uydurma örnek veriler gösterir.

## Neden Scherff

- **Kendi sunucunuzda, MIT lisanslı.** Hiçbir şey bizim bir hizmetimizden geçmez; öyle bir hizmet yok. Hub, SQLite ya da PostgreSQL kullanan küçük bir Bun programıdır.
- **Kendi aboneliğiniz ve anahtarlarınız.** Scherff modelle konuşmaz; zaten kullandığınız CLI'ı sürer. Bu yüzden terminalinizde çalışan API anahtarları, ağ geçitleri ve bulut sağlayıcıları çalışmaya devam eder.
- **Çok makine, çok ajan, çok ön yüz**, tek listede.
- **Denetlenmek için yapıldı.** Katı TypeScript, `any` yok, paketler arası sınırlar lint ile zorlanır, hub kendisi hiç insan metni üretmez ve yazılı bir [güvenlik modeli](security.md) var.

## Diğerleriyle karşılaştırma

Hücreler yalnızca araçların kendi sayfalarının yazım anında (14 Aralık 2026) belirttiğini söyler. "Belirtilmemiş", okuduğumuz sayfanın bunu söylemediği anlamına gelir. Bu araçlar hızlı değişir; karar vermeden önce sayfalarına bakın.

|                                            | Scherff                                                  | Claude Code Remote Control                                       | Happy                                                  | CloudCLI                                               | VibeTunnel                                                           |
| ------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------- |
| Lisans                                     | MIT                                                      | Kapalı kaynak (Claude Code'un parçası)                           | MIT                                                    | AGPL-3.0-or-later                                      | MIT                                                                  |
| Trafiğiniz nereye gider                    | Kendi hub'ınız                                           | Anthropic API aktarıcısı (Pro, Max, Team ve Enterprise planları) | Onların aktarıcısı (`happy-server`), uçtan uca şifreli | Kendi sunucunuz (npm) ya da onların barındırdığı bulut | Kendi makineniz; Tailscale, ngrok ya da bir tünel üzerinden erişilir |
| Ajanlar                                    | Claude Code ve ACP ajanları (Gemini yerleşik)            | Claude Code                                                      | Claude, Codex, Grok, Gemini, ACP ajanları              | Claude Code, Cursor CLI, Codex, OpenCode               | Her terminal programı                                                |
| API anahtarları ve özel model ağ geçitleri | CLI'ınızın kabul ettiği her şey                          | Desteklenmez                                                     | Belirtilmemiş                                          | Belirtilmemiş                                          | Uygulanamaz                                                          |
| Telefon                                    | Android uygulaması (kaynaktan derlenir), web; iPhone yok | iOS ve Android'de Claude uygulaması                              | iOS ve Android uygulamaları                            | Mobil tarayıcı; yerel uygulama "yolda"                 | Mobil tarayıcı; iOS uygulaması yapım aşamasında                      |
| Push bildirimleri                          | Android (kendi Firebase projeniz gerekir)                | Evet                                                             | Evet                                                   | Belirtilmemiş                                          | Web push (belgelerine bakın)                                         |
| Telegram                                   | Evet                                                     | Ayrı bir özellik (Channels)                                      | Belirtilmemiş                                          | Belirtilmemiş                                          | Belirtilmemiş                                                        |

Kaynaklar: [Remote Control belgeleri](https://code.claude.com/docs/en/remote-control), [Happy](https://github.com/slopus/happy), [CloudCLI](https://github.com/siteboon/claudecodeui), [VibeTunnel](https://github.com/amantus-ai/vibetunnel). Telefondaki bir terminalden `tmux`'a düz `ssh` ile bağlanmak da çalışır ve sunucu gerektirmez; ancak soru kartı, bildirim ya da dosya aktarımı vermez.

Scherff tek bir kişi içindir. Kullanıcı hesabı ya da paylaşım yoktur: tek bir sahip giriş yapar.

## Hızlı başlangıç

Hub için herkese açık adresi olan bir makineye (küçük bir VPS yeter) ve Docker'a, agent için de herhangi bir Mac ya da Linux makinesine ihtiyacınız var. Uzun anlatım [quick-start.md](quick-start.md) sayfasında.

Sunucuda (alan adını değiştirin; DNS kaydı önceden buraya işaret etmeli; Ubuntu'da Docker'ı compose eklentisiyle [Docker'ın Ubuntu adımlarından](https://docs.docker.com/engine/install/ubuntu/) kurun):

```sh
git clone https://github.com/scherff-hq/scherff.git
cd scherff
cp .env.example .env
```

`.env` dosyasını düzenleyin (örneğin `nano .env`): `SCHERFF_SITE`, `SCHERFF_PUBLIC_ORIGIN` ve uzun, rastgele bir `POSTGRES_PASSWORD` ayarlayın. `docker compose` komutlarını `scherff` klasöründe çalıştırın. Sonra:

```sh
docker compose up -d --build
docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts login-link
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Giriş bağlantısını açın ve Sign in düğmesine basın; bu, bu tarayıcıyı 30 gün oturum açık tutar. Sonradan başka tarayıcılardan girmek için bir parola belirleyin: `docker compose exec hub bun packages/adapter-web/bin/scherff-web.ts password` komutunu çalıştırıp istemde parolayı yazın (en az 12 karakter). Yukarıdaki son komut bir makine kimliği ve bir token yazdırır.

Claude Code'u çalıştıran makinede ([Bun](https://bun.sh) 1.4+, `tmux`, `git`, `unzip`, `curl` ve giriş yapılmış `claude` gerekir; `claude auth login` ve Linux sunucuda `loginctl enable-linger` dahil tam adımlar [install/agent.md](install/agent.md#gerekenler) sayfasında):

Şunu çalıştırın (`SCHERFF_FOLDER` değerini projelerinizin durduğu klasöre ayarlayın; oturumlar yalnızca sizin yazdığınız klasörleri kullanabilir). Kurucu token'ı sorar: yapıştırıp Enter'a basın. Yapıştırırken ekranda hiçbir şey görünmez:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://your.domain/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" sh
```

Kurucu varsayılan olarak `https://github.com/scherff-hq/scherff.git` deposunu klonlar; bir fork ya da yansıdan kurmak için `SCHERFF_REPO=<git adresi>` ekleyin.

Makine panelde Santral altında görünür. Sonra telefon uygulamasını kurup eşleyin: [install/phone.md](install/phone.md).

## Belgeler

Çevrilmiş sayfalar bu klasördedir. Her sayfanın üstünde İngilizce sürümüne bir bağlantı vardır.

| Konu                                                  | Sayfa                                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Adım adım ilk kurulum                                 | [quick-start.md](quick-start.md)                                                           |
| Docker'lı ya da Docker'sız hub                        | [install/hub-docker.md](install/hub-docker.md), [install/hub-bare.md](install/hub-bare.md) |
| macOS, Linux, WSL2 üzerinde agent                     | [install/agent.md](install/agent.md)                                                       |
| Masaüstü uygulaması ve telefon uygulaması             | [install/desktop.md](install/desktop.md), [install/phone.md](install/phone.md)             |
| Telegram                                              | [telegram.md](telegram.md)                                                                 |
| Tüm ayarlar                                           | [configuration.md](configuration.md)                                                       |
| Eklentiler                                            | [plugins.md](plugins.md)                                                                   |
| Güvenlik modeli                                       | [security.md](security.md)                                                                 |
| Sorunlar ve sorular                                   | [troubleshooting.md](troubleshooting.md), [faq.md](faq.md)                                 |
| Tasarım                                               | [architecture.md](architecture.md)                                                         |
| Alarmlar: sonra ya da zamanlanmış istemler            | [alarms.md](alarms.md)                                                                     |
| Sağlayıcılar arası ortak hafıza (isteğe bağlı pratik) | [shared-memory.md](shared-memory.md)                                                       |

Telefon uygulamasının kendi deposu var: [scherff-hq/scherff-mobile](https://github.com/scherff-hq/scherff-mobile).

## Platformlar

| Platform | Hub          | Agent                                                                      | Masaüstü uygulaması            | Telefon uygulaması        |
| -------- | ------------ | -------------------------------------------------------------------------- | ------------------------------ | ------------------------- |
| Linux    | Evet         | Evet (systemd)                                                             | Derlenmedi                     | Yok                       |
| macOS    | Evet         | Evet (launchd)                                                             | Evet (imzasız, kılavuza bakın) | Yok                       |
| Windows  | Desteklenmez | Desteklenmez; systemd'li WSL2 çalışır, ama [boşta durur](install/agent.md) | Derlenmedi                     | Yok                       |
| Android  | Yok          | Yok                                                                        | Yok                            | Evet (kaynaktan derlenir) |
| iPhone   | Yok          | Yok                                                                        | Yok                            | Yok                       |

Yerel Windows desteği katkıda bulunanlara açıktır; bkz. [CONTRIBUTING.md](../../CONTRIBUTING.md) (İngilizce). Davranış kuralları için [CODE_OF_CONDUCT.md](../../CODE_OF_CONDUCT.md), güvenlik açığı bildirimi için [SECURITY.md](../../SECURITY.md) (ikisi de İngilizce).

## Geliştirme

Scherff yalnızca Bun kullanır (1.4.0 ya da daha yenisi).

```sh
bun install
bun run check
```

Tam test takımı PostgreSQL ister; bkz. [CONTRIBUTING.md](../../CONTRIBUTING.md). Paketlere genel bakış: `protocol` (mesaj şemaları), `agent`, `core` (hub), `sdk`, `client`, `ui`, `adapter-web`, `adapter-telegram` ve `cli`; bkz. [architecture.md](architecture.md).

## Lisans

MIT. Bkz. [LICENSE](../../LICENSE).
