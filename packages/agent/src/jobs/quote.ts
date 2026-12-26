export const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`
