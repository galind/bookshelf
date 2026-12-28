// Input lengths are measured in UTF-16 code units, as in HTML maxLength and
// Zod. ISBN length applies to the printed input before normalization.
export const textLimits = {
  title: 1024,
  author: 1024,
  isbn: 128,
  year: 64,
  publisher: 512,
  language: 128,
} as const

export const workPattern = /^OL[1-9]\d{0,15}W$/
export const editionPattern = /^OL[1-9]\d{0,15}M$/

// Version 1 stores positive signed 32-bit IDs. The upper range is
// reserved for local jackets and must never reach Open Library.
export const maxCoverId = 2_147_483_647
export const demoCoverBase = 2_000_000_000
export function isProviderCoverId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id < demoCoverBase
}
