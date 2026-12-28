/** Compact a printed ISBN without discarding malformed characters. */
export function normalizeIsbn(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/^\s*isbn(?:[\s-]?(?:10|13))?(?=\s|:)\s*:?/i, '')
    .replace(/[\s\p{Dash_Punctuation}\u00AD]/gu, '')
    .toUpperCase()
}

function checkDigit13(body: string): string {
  const sum = Array.from(body).reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}

export function isIsbn(value: string): boolean {
  const isbn = normalizeIsbn(value)
  if (/^97[89]\d{10}$/.test(isbn)) return isbn.at(-1) === checkDigit13(isbn.slice(0, 12))
  if (!/^\d{9}[\dX]$/.test(isbn) || isbn === '0000000000') return false
  const sum = Array.from(isbn).reduce(
    (total, digit, i) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - i),
    0,
  )
  return sum % 11 === 0
}

/** Stable comparison key for matching a printed ISBN-10 against ISBN-13. */
export function isbnKey(value: string): string {
  const isbn = normalizeIsbn(value)
  if (!isIsbn(isbn)) return ''
  if (isbn.length === 13) return isbn
  const body = '978' + isbn.slice(0, 9)
  return body + checkDigit13(body)
}
