export const MAX_HELLO_SESSIONS = 500
export const MAX_MIRROR_EVENTS = 500
export const MAX_TRANSCRIPT_LINES = 2000
export const MAX_PROVIDERS = 20
export const MAX_INSTALLABLE_PROVIDERS = 20
export const OWN_AGENTS_MAX = 10
export const PLUGIN_NAME_MAX = 200
export const PLUGIN_PART_NAME_MAX = 64
export const PLUGIN_TEXT_MAX = 160
export const PLUGIN_COMMIT_MAX = 64
export const PLUGIN_PARTS_MAX = 200
export const PLUGIN_IGNORED_MAX = 20
export const PLUGIN_MARKET_MAX = 1000
export const PLUGINS_MAX = 50
export const PLUGIN_NET_TIMEOUT_MS = 60_000
export const OWN_AGENT_COMMAND_MAX = 4096
export const OWN_AGENT_MODES_MAX = 32
export const OWN_AGENT_MODE_ID_MAX = 128
export const OWN_AGENT_MODE_TEXT_MAX = 300
export const MAX_PERMISSION_OPTIONS = 8
export const PERMISSION_OPTION_NAME_MAX = 120
export const LOGIN_CODE_MAX = 512
export const MACHINE_NAME_MAX = 80
export const LOGIN_URL_MAX = 4096
export const LOGIN_REASON_MAX = 500
export const USAGE_WINDOWS = ['session', 'weekly', 'daily', 'monthly', 'other'] as const
export const USAGE_LIMITS_MAX = 16
export const USAGE_ID_MAX = 64
export const USAGE_LABEL_MAX = 80
export const USAGE_PLAN_MAX = 80
export const MAX_PROVIDER_ACCOUNTS = 64
export const LOGIN_EMAIL_MAX = 320
export const LOGIN_FAILURE_CODES = ['link_too_long', 'duplicate'] as const
export type LoginFailureCode = (typeof LOGIN_FAILURE_CODES)[number]

export const OMITTED_TYPE = 'scherff-omitted'

export const FILE_CHUNK_BYTES = 512 * 1024
export const FILE_DONE_TIMEOUT_MS = 120_000
export const FILE_OFFER_MAX_BYTES = 50 * 1024 * 1024
export const FILE_PUT_MAX_BYTES = 20 * 1024 * 1024

export const TERMINAL_KEYS = ['Up', 'Down', 'Enter', 'Escape', 'Tab', 'BSpace'] as const
export const TERMINAL_TEXT_MAX = 2000
export const TERM_INPUT_MAX = 4096

export const MAX_SYNC_TIMEOUT_S = 60
export const GIT_NET_TIMEOUT_MS = 90_000
export const GIT_CLONE_TIMEOUT_MS = 540_000
export const SYNC_APPLY_TIMEOUT_MS = 2 * GIT_NET_TIMEOUT_MS + 30_000
export const SYNC_REQUEST_TIMEOUT_MS = MAX_SYNC_TIMEOUT_S * 1000 + SYNC_APPLY_TIMEOUT_MS + 15_000
export const SYNC_BRANCH_MAX = 200
export const SYNC_NAME_MAX = 100

export const PLUGIN_PAYLOAD_MAX_BYTES = 64 * 1024
export const PLUGIN_ACTION_PAYLOAD_MAX_BYTES = 4096

export const ACTIVITY_WRITE_MS = 60_000

export const ALARM_PROMPT_MAX = 8000
export const ALARM_TITLE_MAX = 120
export const ALARM_CRON_MAX = 120
export const ALARM_WHEN_MAX = 64
export const ALARM_ZONE_MAX = 64
export const ALARM_LIST_MAX = 500
export const ALARM_CWD_MAX = 4096

export const JOB_NAME_MAX = 120
export const JOB_ID_MAX = 128
export const JOB_TAG_MAX = 128
export const JOB_PATTERN_MAX = 500
export const JOB_PATH_MAX = 4096
export const JOB_TEXT_MAX = 200
export const JOB_LIST_MAX = 200
export const JOB_HOST_MAX = 255
export const JOB_COMMAND_MAX = 16384
export const JOB_REPORT_MAX_BYTES = 4096

export const MEMORY_URL_MAX = 500
export const MEMORY_UNREACHABLE_TEXT_MAX = 200
export const MEMORY_LIST_MAX = 32
export const MEMORY_PATH_MAX = 1024
export const MEMORY_BLOCKERS_MAX = 64
export const MEMORY_ENTRY_MAX = 64

export const TOOLKIT_LIST_MAX = 64
export const TOOLKIT_ID_MAX = 40
export const TOOLKIT_NAME_MAX = 64
export const TOOLKIT_URL_MAX = 2048
export const TOOLKIT_NAMES_MAX = 32
export const TOOLKIT_ARGS_MAX = 64
export const TOOLKIT_ARG_MAX = 1024
export const TOOLKIT_COMMAND_MAX = 1024
export const TOOLKIT_VALUE_MAX = 8192
export const TOOLKIT_STATUS_MAX = 256
export const TOOLKIT_FOUND_MAX = 128
export const TOOLKIT_DETAIL_MAX = 200
export const TOOLKIT_CREDENTIAL_MAX = 128
export const TOOLKIT_ACCOUNT_MAX = 64
export const TOOLKIT_PROVIDER_MAX = 32
export const TOOLKIT_BODY_MAX_BYTES = 4 * 1024 * 1024
export const TOOLKIT_STREAMS_PER_MACHINE = 16

export const CONNECTION_KEY_MIN = 8
export const CONNECTION_KEY_MAX = 512
export const CONNECTION_LABEL_MAX = 60
export const CONNECTION_MODEL_ID_MAX = 200
export const CONNECTION_MODEL_LABEL_MAX = 200
export const CONNECTION_MODELS_MAX = 200
export const HUB_CONNECTIONS_MAX = 32
export const MODEL_BODY_MAX_BYTES = 32 * 1024 * 1024
export const MODEL_STREAMS_PER_MACHINE = 64
export const CONNECTION_BASE_URL_MAX = 500
export const CONNECTION_CONTEXT_MIN = 1000
export const CONNECTION_CONTEXT_MAX = 10_000_000
export const HELLO_CONNECTION_KINDS_MAX = 20
export const CONNECTION_KIND_ID_MAX = 40
