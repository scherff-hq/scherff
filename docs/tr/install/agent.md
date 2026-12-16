[English](../../install/agent.md)

# Agent

Agent, kodlama ajanı oturumları olan her makinede çalışır. Oturumları `tmux` içinde başlatır, izler ve hub ile dışarı doğru açılan bir WebSocket üzerinden konuşur; bu yüzden makinede açık port gerekmez ve ev yönlendiricisinin arkasında durabilir. Makinenin kendi `tmux`'ına ve Claude CLI'ına ihtiyaç duyar, bu yüzden Docker içinde çalışmaz.

| Sistem  | Destek                                     |
| ------- | ------------------------------------------ |
| macOS   | Evet, launchd agent olarak                 |
| Linux   | Evet, systemd kullanıcı hizmeti olarak     |
| Windows | Hayır. WSL2 içinde, systemd açıksa çalışır |

WSL2 için `/etc/wsl.conf` dosyasına şunu ekleyin, sonra Windows'tan `wsl --shutdown` çalıştırıp kabuğu yeniden açın:

```ini
[boot]
systemd=true
```

WSL2, bir süre hiçbir Windows terminali açık değilken (WSL sürümünüze ve ayarlarınıza göre) ya da Windows uykuya geçince Linux dağıtımını ve onunla agent'ı durdurur. Açık tutmak için bir terminali açık bırakın ya da `%UserProfile%\.wslconfig` içinde `vmIdleTimeout` değerini yükseltin.

## Gerekenler

Aksini söyleyen adım dışında her şeyi root olarak değil, normal kullanıcınızla çalıştırın.

1. Paketler. Ubuntu ya da Debian'da: `sudo apt install -y git tmux unzip curl` (Bun kurucusu `unzip` ister). macOS'ta: `brew install tmux git`.
2. [Bun](https://bun.sh) 1.4 veya daha yenisi: `curl -fsSL https://bun.sh/install | bash`. Sonra yeni bir terminal açın ki `bun` yolda olsun.
3. Claude CLI: `curl -fsSL https://claude.ai/install.sh | bash` ([Claude Code kurulum sayfası](https://code.claude.com/docs/en/setup)). Kurucu `claude`'u `~/.local/bin` içine koyar; `scherff` komutuyla aynı klasördür. Önce `~/.local/bin` klasörünü `PATH`'inize ekleyin (örneğin `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`, sonra yeni bir terminal açın).
4. Giriş yapın: `claude auth login`. Tarayıcısı olmayan bir sunucuda bir adres yazdırır; adresi başka bir cihazda açın, giriş yapın ve gösterilen kodu terminale yapıştırın.
5. Yalnızca Linux sunucu: oturumunuzu kapatınca da agent'ın çalışması için bunu bir kez root olarak (ya da `sudo` ile) çalıştırın; `dev` yerine kendi kullanıcı adınızı yazın: `loginctl enable-linger dev`. Sonra `ssh dev@host` ile yeniden girin; `su` ile girilen kabukta `systemctl --user` çalışmaz.

## Hafıza ve devir

Makine hub'ın Hafıza ve devir ayarlarına uyar (panelde Santral); hafızayı makinede ayarlamazsınız. Ayarlar kaydedilince agent `~/.claude` klasörünü ortak hafıza deposuna çevirir ve Claude ile Gemini hesap klasörlerinizi ona bağlar. Kendi deponuzu seçtiyseniz makinenin ona git erişimi olmalı (SSH anahtarı ya da yazma yetkili, saklanmış bir git token'ı). Bkz. [../shared-memory.md](../shared-memory.md).

## Tek komut

Hub'da bir makine token'ı üretin ([hub-docker.md](hub-docker.md) ya da [hub-bare.md](hub-bare.md) sayfasına bakın). Docker ile, sunucuda Scherff klasöründe:

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Docker'sız, hub'ın klonunda:

```sh
bun packages/core/bin/scherff-hub.ts machine add laptop
```

Makineyi panelden de ekleyebilirsiniz: Control → Add machine token'ı bir kez gösterir. Yukarıdaki komut satırı yolu da çalışmaya devam eder.

Boşlukla ayrılmış tek bir satır, `<kimlik> <token>`, yazdırır: makine kimliği (verdiğiniz ad, küçük harfle) ve token. Makinede şunu çalıştırın. Kurucu token'ı sorar: yapıştırıp Enter'a basın. Yapıştırırken ekranda hiçbir şey görünmez:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://scherff.example.com/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" sh
```

Kurucu token'ı terminalden okur; böylece kabuk geçmişinizde ve süreç listesinde görünmez. Betikler için önce `read -rs SCHERFF_TOKEN && export SCHERFF_TOKEN` çalıştırın (ya da token'ı başka bir yolla ortama koyun); o zaman kurucu sormaz. `SCHERFF_MACHINE`, hub'ın yazdırdığı makine kimliğidir (küçük harf, boşluksuz). `SCHERFF_NAME` görünen adı belirler (varsayılanı kimliktir). `SCHERFF_FOLDER`, oturumların kullanabileceği bir klasördür (en az biri olmadan oturum başlamaz; sonra `agent.json` içine daha fazlasını ekleyebilirsiniz), `SCHERFF_REPOS` ise Repo ekle'nin klonladığı klasördür (ikisi de mutlak yol ya da `$HOME/...`; `"$HOME/code"` çevresindeki çift tırnakları koruyun, kabuk bölmesin ya da değiştirmesin). `SCHERFF_REPOS` isteğe bağlıdır; yazmazsanız `reposDir` ayarlanana kadar Repo ekle çalışmaz (aşağıya bakın). Kurucu, `SCHERFF_FOLDER` ve `SCHERFF_REPOS` klasörleri yoksa onları oluşturur ve ne oluşturduğunu yazar. `SCHERFF_HUB_URL` ve `SCHERFF_MACHINE` olmadan (ya da soracak terminal yokken token olmadan) betik yalnızca makineyi hazırlar ve eşleme komutlarını yazdırır. Bir klonda da aynı şekilde çalışır: `./install.sh`; ancak hizmet bu klasördeki kodu çalıştırır, bu yüzden klon olduğu yerde kalmalıdır (`~/.scherff-src` içinde ayrı bir kopya istiyorsanız yukarıdaki tek satırı kullanın). `./install.sh --dry-run` ne yapacağını gösterir.

Betik kodu `~/.scherff-src` içine koyar, `~/.local/bin` içine `scherff` ve `scherff-ls` komutlarını ekler, makineyi eşler ve `scherff.agent` adında bir launchd agent (macOS) ya da systemd kullanıcı hizmeti (Linux) kurar. Diğer ayarlar: `SCHERFF_REPO`, `SCHERFF_REF` (dal ya da etiket, varsayılan `main`), `SCHERFF_SRC`, `SCHERFF_BIN_DIR`.

## Adım adım

Kurucuyu önce `SCHERFF_HUB_URL`, `SCHERFF_MACHINE` ve token olmadan çalıştırın (`curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | sh`); makineyi hazırlar ve `scherff` ile `scherff-ls` komutlarını oluşturur. Sonra token'ı ortama koyun (`read -rs SCHERFF_TOKEN && export SCHERFF_TOKEN`, yapıştırıp Enter'a basın; ekranda bir şey görünmez) ve şunu çalıştırın:

```sh
~/.local/bin/scherff pair --hub wss://scherff.example.com/agent --machine laptop --folder "$HOME/code" --repos "$HOME/code"
~/.local/bin/scherff install agent
~/.local/bin/scherff status
```

`scherff status` bu makinedeki agent'ı kontrol eder; `hub connection:` satırı agent'ın hub'a bağlı olup olmadığını söyler (yeniden başlatmadan sonra birkaç saniye `not connected` yazabilir; yeniden çalıştırın). Hub tarafında doğrulamak için makineyi panelde arayın (Santral, sonra makine listesi) ya da hub'da `scherff-hub.ts machine list` çalıştırın ([hub-docker.md](hub-docker.md#bir-makineyi-eşleme) sayfasına bakın).

`scherff install agent --dry-run` hiçbir şeyi değiştirmeden hizmet dosyasını ve komutları yazdırır. `--label <ad>` hizmeti başka bir adla kurar; aynı makinede ikinci bir agent için kullanılır (o agent'ın kendi `SCHERFF_DIR` ve `tmuxPrefix` değerleri olmalı, bkz. [../configuration.md](../configuration.md#agent-agentjson)).

`scherff` bulunamazsa `~/.local/bin` klasörünü `PATH`'inize ekleyin ya da `~/.local/bin/scherff` olarak çağırın. Hizmet günlüğü `~/.scherff/service.log`'dur; döndürülmez, arada bir boşaltın. Linux'ta sunucu için bir kez `loginctl enable-linger` gerekir; Gerekenler bölümünde anlatıldı.

Agent'ın ayarları `~/.scherff/agent.json` dosyasındadır (ya da `$SCHERFF_DIR`). `scherff pair` bağlantı alanlarını ve verdiğiniz `--folder` ile `--repos` değerlerini yazar (daha fazla klasöre izin vermek için başka bir `--folder` ile yeniden çalıştırın); hesapları ve sağlayıcıları [../configuration.md](../configuration.md#agent-agentjson) sayfasında anlatıldığı gibi ekleyin. Dosyayı düzenledikten sonra agent'ı yeniden başlatın: `systemctl --user restart scherff.agent` (Linux) ya da `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS).

Hizmet, kurarken yolunuzda bulunan `bun`'ı hatırlar. Bun'ı yükseltir ya da taşırsanız `scherff install agent` komutunu yeniden çalıştırın.

## Güncelleme

Tek satırlık komutu yeniden çalıştırın (ya da klonunuzda `./install.sh`). `~/.scherff-src` içindeki kodu günceller ve makine zaten eşliyse hizmeti yeniden başlatır. `tmux` içindeki çalışan oturumlar sürer. Hub'ı ve agent'ları birlikte güncelleyin.

## Kaldırma

```sh
~/.scherff-src/install.sh --uninstall
```

Kendi klonunuzdan kurduysanız o klasörde `./install.sh --uninstall` çalıştırın. Bu, hizmeti ve komutları kaldırır. `~/.scherff` (eşleme, durum) ve kod klasörü siz silene kadar durur. Bir makinenin hub ile bağını kesmek için ayrıca hub'da, hub'ın klasöründe `bun packages/core/bin/scherff-hub.ts machine revoke <id>` çalıştırın (Docker'da: `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine revoke <id>`).
