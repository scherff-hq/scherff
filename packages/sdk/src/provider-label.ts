export interface ProviderLabelSource {
  providers: readonly { id: string; label: string }[]
  providerLabels?: Readonly<Record<string, string>> | undefined
}

export function providerLabelOf(machine: ProviderLabelSource | undefined, provider: string): string {
  return machine?.providers.find((entry) => entry.id === provider)?.label ?? machine?.providerLabels?.[provider] ?? provider
}
