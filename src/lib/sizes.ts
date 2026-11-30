// Pointures GS : "37", "37.5", "37,5", "36 2/3", "37 1/3"
export function sizeValue(size: string): number {
  const s = size.trim().replace(',', '.')
  const frac = s.match(/^(\d+)\s+(\d+)\/(\d+)$/)
  if (frac) return Number(frac[1]) + Number(frac[2]) / Number(frac[3])
  const n = parseFloat(s)
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY
}

export const KIDS_GROUP = 'enfant'
const ADULT_MIN = 35

// Groupe affiché dans le filtre : la pointure entière (37,5 et 37 2/3 → 37), ou « enfant »
export function sizeGroup(size: string): string {
  const v = sizeValue(size)
  if (!Number.isFinite(v)) return size
  return v < ADULT_MIN ? KIDS_GROUP : String(Math.floor(v))
}

export function bySize(a: string, b: string) {
  return sizeValue(a) - sizeValue(b)
}
