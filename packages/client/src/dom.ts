declare const shownBrand: unique symbol

export type Shown = string & { readonly [shownBrand]: true }

export function data(text: string): Shown {
  return text as Shown
}
