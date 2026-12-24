[English](../plugins.md)

# Eklenti yazmak

Eklenti ayrı bir pakettir. Çekirdek hiçbir eklentiyi içe aktarmaz, adıyla anmaz ve eklentiye özel bir mesaj türü yoktur. Çekirdek yalnızca yapılandırmada listelenen modülleri yükler ve her birine bir tutamaç (handle) verir.

Bir eklentinin hub yarısı, agent yarısı ya da ikisi birden olabilir. İkisi de paketin giriş dosyasından dışa aktarılan düz fabrika fonksiyonlarıdır.

## Yapılandırma

Hub (`hub.json`):

```json
{ "plugins": [{ "module": "@example/greeter", "options": { "title": "Greeter" } }] }
```

Agent (`agent.json`):

```json
{ "plugins": [{ "module": "@example/greeter", "options": { "port": 4100 } }] }
```

- `module`; yalın bir paket adıdır (önce hub ya da agent ana klasöründen çözülür), mutlak bir yoldur ya da `.` ile başlayan bir yoldur (ana klasöre göre).
- `options` fabrikaya olduğu gibi aktarılır. Eklenti onu kendisi doğrular ve hatalı seçenekte hata fırlatır; böylece hub ya da agent açık bir iletiyle başlamayı reddeder.
- Hub yarısı, `HubPlugin` döndüren `createPlugin(options)` adlı dışa aktarımdır. Agent yarısı, `AgentPlugin` döndüren `createAgentPlugin(options)` adlı dışa aktarımdır.
- `pluginSessionStartTimeoutSeconds` (hub'ın üst düzey anahtarı, varsayılan 300), `startSession`'ın başlatılan oturumun bağlanmasını ne kadar bekleyeceğini sınırlar.

## Hub yarısı

```ts
import type { HubPlugin, HubPluginContext } from '@scherff/sdk'

export function createPlugin(options: { title: string }): HubPlugin {
  return {
    id: 'greeter',
    async start(ctx: HubPluginContext) {
      const conversation = await ctx.plugin.conversations.open({ title: options.title })
      ctx.plugin.actions({
        close: async () => {
          const done = await ctx.plugin.conversations.close(conversation.id)
          return done.ok ? { ok: true } : done
        },
      })
      ctx.plugin.hooks({
        onUserMessage: async (target, text) => {
          await ctx.plugin.post(target.id, { blocks: [{ type: 'markdown', text }], notify: false })
        },
      })
    },
    stop() {
      return Promise.resolve()
    },
  }
}
```

`id`, `^[a-z][a-z0-9-]{0,39}$` desenine uymalıdır. `ctx` adapter bağlamıdır (sahip olarak niyet göndermek, durumu okumak) ve ek olarak tutamaç olan `ctx.plugin`'i içerir:

- `conversations.open / close / reopen`: eklentinin sahip olduğu konuşmalar. Bir eklenti konuşması her adapter'da eklentinin grubu altında görünür.
- `post(conversationId, { blocks, buttons?, notify, replyTo? })`, `edit(messageId, { blocks, buttons? })`, `delete(messageId)`. Bir eklenti yalnızca kendi konuşmalarına ve kontrol konuşmasına dokunabilir. Düğmeler yalnızca eklentinin kendi `plugin.action` değerini taşıyabilir.
- `files.put(bytes, name, mime)` bir dosyayı saklar ve bloğa konacak bir `FileRef` döndürür.
- `actions({ kind: handler })`, `plugin.action` düğmeleri için işleyicileri kaydeder. Yükler JSON kodlamasından sonra 4096 baytla sınırlıdır. İşleyici `{ ok: true }` ya da bir ret döndürür.
- `hooks({ onUserMessage, onUserFile, claimControlText })`: sahip bir eklenti konuşmasına yazdığında, oraya dosya gönderdiğinde ya da kontrol konuşmasına yazdığında çağrılır (metni tüketmek için `true` döndürün). Hata fırlatan bir kanca `plugin:<id>` altında günlüğe yazılır ve sahip bir iç ret görür.
- `onAgent(kind, handler)` ve `sendAgent(machineId, kind, payload)`: agent yarısına giden hat. Zarf `{ type: 'plugin', plugin, kind, payload }` biçimindedir; yük en çok 64 KiB.
- `dashboardButtons([...])`: panodaki düğmeler, eklenti başına bir satır.
- `startSession({ machineId, cwd, name, prompt, files, provider?, accountId?, model?, conversationId? })`: bir makinede oturum başlatır ve ilk istemi iletir. Retler: `offline`, `no_machine`, `invalid_command` (hatalı alanla birlikte), `not_ready` (zaman aşımı) ve her türlü başlatma reddi.
  - `provider` verilmezse `claude` kullanılır. `accountId` verilmezse sahibinin alacağı hesap kullanılır; başka bir hesap seçmek sahibinin sonraki oturumunun hesabını değiştirmez. Makinede olmayan hesap `action_stale` ile reddedilir.
  - `model`, Claude hesaplarında ve API bağlantılarında çalışır. Bağlantı yalnız kendi listesindeki modeli kabul eder (`action_stale`). Claude hesabı, Claude Code'un bildiği her kimliği ya da kısa adı (örneğin `opus`) alır; hub bunu denetlemez. Öteki sağlayıcılar ve eski ajanlar `not_supported` ile reddeder.
  - `conversationId`, yeni sohbet açmak yerine eklentinin kendi açık sohbetlerinden birini oturuma dönüştürür. Başlık ve mesajlar kalır. Oturum bağlandığı andan itibaren sahibinin oraya yazdıkları oturuma gider, `onUserMessage` artık çağrılmaz; eklenti kendi yazdığı mesajları düzenleyip silebilir ama yeni mesaj yazamaz. Oturum başlamazsa sohbet eklentide kalır.
- `clock`: testlerin zamanı sürebilmesi için her zamanlayıcıda bunu kullanın.

Kullanıcıya görünen her metin eklentinin kendi `en` ve `tr` kataloglarından gelir. Çekirdek ve agent bir eklenti için asla insan metni üretmez. Pano ve mesaj etiketleri `{ code, params }` ya da `{ text }` olarak gönderilir.

## Agent yarısı

```ts
import type { AgentPlugin, AgentPluginContext } from '@scherff/sdk'

export function createAgentPlugin(options: { port: number }): AgentPlugin {
  return {
    name: 'greeter',
    start(ctx: AgentPluginContext) {
      ctx.send('hello', { port: options.port })
    },
    receive(kind, payload) {
      void kind
      void payload
    },
    stop() {},
  }
}
```

`name`, hub yarısıyla aynı tanımlayıcıdır. Bağlam şunları sunar: `send(kind, payload)`, `accounts()`, `home`, `clock`, `onError(e)` ve `providerCommand(provider, accountId?)` (yerleşik bir sağlayıcının komut satırı ve ortamı; eklenti onu kendisi çalıştırabilir). Bir portu dinleyen eklenti `127.0.0.1`'e bağlanır ve portu seçeneklerinden alır.

## Test

`@scherff/sdk/testing`, `pluginRig()` dışa aktarır: kayıt tutan bir tutamaçla (gönderiler, düzenlemeler, eylemler, kancalar, agent trafiği, düğmeler, oturumlar) sahte bir hub bağlamı ve bir düğmeye basmak için `invoke(kind, payload)`. `pluginContractCases`, çekirdeğin hem gerçek tutamacına hem de bu düzeneğe karşı çalıştırdığı ortak testlerdir; böylece ikisi birbirinden ayrışamaz. Bir eklenti yalnızca ikisinin de geçtiği davranışa güvenmelidir.

Eklenti testlerinin kuralları: geçici klasörler, port 0, sahte alt süreçler; asla gerçek ağ ya da gerçek bir sağlayıcı. Eklenti deposu, çekirdeği web adapter'ıyla port 0'da başlatan ve eklentiyi üretimdekiyle aynı `plugins` kayıtlarıyla yükleyen uçtan uca bir test takımı ekler.
