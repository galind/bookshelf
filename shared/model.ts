export const statuses = ['want', 'reading', 'finished', 'dnf'] as const
export type Status = (typeof statuses)[number]
export const labels: Record<Status, string> = {
  want: 'Want to read',
  reading: 'Currently reading',
  finished: 'Finished',
  dnf: 'Did not finish',
}
export interface Metadata {
  title: string
  author: string // all authors, display string
  isbn: string // normalized, may be empty
  year: string
  publisher: string
  language: string
  editionId: string // Open Library ID, e.g. OL123M or empty
  workId: string // e.g. OL123W or empty
  coverId: number | null // positive Open Library image id
}
export const emptyMetadata: Metadata = {
  title: '',
  author: '',
  isbn: '',
  year: '',
  publisher: '',
  language: '',
  editionId: '',
  workId: '',
  coverId: null,
}
export interface Book extends Metadata {
  id: string
  status: Status
  rating: number | null // integer half-star units [0,10]
  createdAt: string // ISO UTC
  updatedAt: string
}
export interface SearchResult extends Metadata {
  editionCount: number
}
export interface Backup {
  version: 1
  books: Book[]
}
export interface ImportReport {
  imported: number
  duplicates: number
  conflicts: number
}
