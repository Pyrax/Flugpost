/** A see-through version of a color such as #1C62B8. Lynx cannot mix colors itself. */
export const fade = (hex: string, alpha: number) =>
  `rgba(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')}, ${alpha})`
