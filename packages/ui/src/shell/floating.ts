export const floating = {
  wide: {
    width: 'calc(100% - 24px)',
    maxWidth: 696,
    header: { marginTop: 16, minHeight: 48, paddingTop: 4, paddingRight: 8, paddingBottom: 4, paddingLeft: 4, borderRadius: 24, borderBottomWidth: 0 },
    composer: { marginBottom: 12, padding: 4, borderRadius: 24, borderTopWidth: 0 },
    composerRow: { alignItems: 'center' },
    composerField: { paddingVertical: 10, paddingHorizontal: 8 },
    contextPaddingLeft: 12,
  },
  narrow: {
    headerWrap: 'wrap',
    actionsOrder: 3,
    actionsBasis: '100%',
    backMarginLeft: -6,
    rowPaddingVertical: 9,
    rowPaddingHorizontal: 8,
    messagesPaddingHorizontal: 8,
    downRight: 10,
    messageMaxWidth: '95%',
  },
  messageMaxWidth: '85%',
} as const
