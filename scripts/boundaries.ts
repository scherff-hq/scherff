export const allowedImports = {
  protocol: [],
  sdk: ['protocol'],
  client: ['sdk', 'protocol'],
  core: ['protocol', 'sdk'],
  agent: ['protocol'],
  'adapter-web': ['sdk', 'protocol', 'client', 'ui'],
  'adapter-telegram': ['sdk', 'protocol'],
  ui: ['client', 'sdk'],
  cli: ['core', 'agent'],
} satisfies Record<string, string[]>
