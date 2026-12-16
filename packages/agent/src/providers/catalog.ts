import { providerConfigSchema, type ProviderConfig } from '../config/agent-config'

export interface KnownProvider {
  id: string
  label: string
  binary: string
  installUrl: string
  define?(binary: string, gh: string | undefined): ProviderConfig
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
        accounts: {
          isolation: 'home',
          private: ['.gemini'],
          shared: GEMINI_SHARED,
          ...(gh === undefined ? {} : { envFromBestEffort: { GH_TOKEN: [gh, 'auth', 'token'] } }),
        },
      }),
  },
]
