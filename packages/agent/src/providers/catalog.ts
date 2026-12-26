import { join } from 'node:path'
import { providerConfigSchema, type ProviderConfig } from '../config/agent-config'

export interface ProviderPackage {
  source: string
  entry: string
}

export interface KnownProvider {
  id: string
  label: string
  binary: string
  installUrl?: string
  package?: ProviderPackage
  define?(binary: string, gh: string | undefined): ProviderConfig
}

const AGENT_ROOT = join(import.meta.dir, '..', '..')
const CODEX_HELPER = join(AGENT_ROOT, 'bin', 'scherff-codex.ts')
const CODEX_MODE = 'read-only'
const CODEX_CONFIG = JSON.stringify({
  mcp_servers: { scherff: { default_tools_approval_mode: 'approve', tools: { start_job: { approval_mode: 'prompt' } } } },
})
const DEVICE_CODE_MS = 900_000

const CODEX_SHARED = ['.codex/sessions', '.codex/archived_sessions', '.codex/config.toml', '.codex/AGENTS.md', '.codex/skills']

const defineCodex = (entry: string, gh: string | undefined): ProviderConfig => {
  const bun = [process.execPath, '--no-env-file']
  return providerConfigSchema.parse({
    id: 'codex',
    label: 'Codex',
    cmd: [...bun, entry],
    env: { NO_BROWSER: '1', INITIAL_AGENT_MODE: CODEX_MODE, CODEX_CONFIG },
    loginCommand: 'codex login',
    approvalMode: CODEX_MODE,
    resume: true,
    login: {
      cmd: [...bun, CODEX_HELPER, 'login', entry],
      env: {},
      urlPattern: 'https://auth\\.openai\\.com/codex/device\\S*',
      userCodePattern: '\\b([A-Z0-9]{4,5}-[A-Z0-9]{4,6})\\b',
      successPattern: 'Codex login finished',
      failPattern: 'Error logging in.*|Codex login failed.*',
      emailPattern: 'Codex login finished for (\\S+)',
      timeoutMs: DEVICE_CODE_MS,
    },
    usage: { cmd: [...bun, CODEX_HELPER, 'usage', entry], format: 'codex' },
    models: { cmd: [...bun, CODEX_HELPER, 'models', entry] },
    accounts: {
      isolation: 'home',
      private: ['.codex'],
      shared: CODEX_SHARED,
      ...(gh === undefined ? {} : { envFromBestEffort: { GH_TOKEN: [gh, 'auth', 'token'] } }),
    },
  })
}

const GEMINI_SHARED = [
  '.gemini/antigravity-cli/conversations',
  '.gemini/antigravity-cli/conversation_summaries.db',
  '.gemini/antigravity-cli/brain',
  '.gemini/GEMINI.md',
]

export const KNOWN_PROVIDERS: readonly KnownProvider[] = [
  { id: 'claude', label: 'Claude', binary: 'claude', installUrl: 'https://claude.ai/install.sh' },
  {
    id: 'gemini',
    label: 'Gemini',
    binary: 'agy',
    installUrl: 'https://antigravity.google/cli/install.sh',
    define: (agy, gh) =>
      providerConfigSchema.parse({
        id: 'gemini',
        label: 'Gemini',
        cmd: [agy, 'acp'],
        resume: true,
        login: {
          cmd: [agy, 'acp', '--login'],
          env: {},
          urlPattern: 'https://accounts\\.google\\.com/\\S+',
          codePrompt: 'paste the authorization code',
          successPattern: 'Logged in as',
          failPattern: "couldn't log in.*",
          emailPattern: 'Logged in as (\\S+?)\\.?\\s*$',
        },
        usage: { cmd: [agy, 'usage', '--json'], format: 'antigravity' },
        models: { cmd: [agy, 'models'] },
        accounts: {
          isolation: 'home',
          private: ['.gemini'],
          shared: GEMINI_SHARED,
          ...(gh === undefined ? {} : { envFromBestEffort: { GH_TOKEN: [gh, 'auth', 'token'] } }),
        },
      }),
  },
  {
    id: 'codex',
    label: 'Codex',
    binary: 'codex-acp',
    package: { source: join(AGENT_ROOT, 'vendor', 'codex'), entry: 'node_modules/@agentclientprotocol/codex-acp/dist/index.js' },
    define: defineCodex,
  },
]
