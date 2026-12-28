import { Router } from 'express'
import { resolve } from 'node:path'
import { demoCoverBase } from '../shared/metadata.ts'
import { emptyMetadata, type Backup, type Status } from '../shared/model.ts'

const shelf: [string, string, string, Status, number | null, string?][] = [
  ['The Great Gatsby', 'F. Scott Fitzgerald', '1925', 'reading', null],
  ['The Secret Garden', 'Frances Hodgson Burnett', '1911', 'want', null],
  ['Moby-Dick', 'Herman Melville', '1851', 'finished', 9],
  ['Persuasion', 'Jane Austen', '1818', 'reading', null],
  ['Metamorphosis', 'Franz Kafka', '1915', 'finished', 8],
  ['A Room with a View', 'E. M. Forster', '1908', 'want', null],
  ['The Odyssey', 'Homer', '', 'want', null],
  ['Frankenstein', 'Mary Shelley', '1818', 'finished', 10],
  ['Don Quixote', 'Miguel de Cervantes', '1605', 'dnf', 5, 'Spanish'],
  ['The Yellow Wallpaper', 'Charlotte Perkins Gilman', '1892', 'finished', 7],
  ['Dracula', 'Bram Stoker', '1897', 'want', null],
  ['The Time Machine', 'H. G. Wells', '1895', 'finished', null],
  ['La plaça del Diamant', 'Mercè Rodoreda', '1962', 'reading', null, 'Catalan'],
  ['One Hundred Years of Solitude', 'Gabriel García Márquez', '1967', 'finished', 10],
  ['A Tale of Two Cities', 'Charles Dickens', '1859', 'dnf', 0],
  ['The Strange Case of Dr Jekyll and Mr Hyde', 'Robert Louis Stevenson', '1886', 'want', null],
  ['L’illa del tresor', 'Robert Louis Stevenson', '1883', 'finished', 9, 'Catalan'],
  ['El árbol de la ciencia', 'Pío Baroja', '1911', 'want', null, 'Spanish'],
]
export const seed: Backup = {
  version: 1,
  books: shelf.map(([title, author, year, status, rating, language = 'English'], i) => {
    const date = new Date(Date.UTC(2026, 3, 28 - i)).toISOString()
    return {
      ...emptyMetadata,
      id: '479e7f60-c4d0-41fb-8d46-' + String(i + 1).padStart(12, '0'),
      title,
      author,
      year,
      status,
      rating,
      language,
      coverId: i < 12 ? demoCoverBase + i + 1 : null,
      createdAt: date,
      updatedAt: date,
    }
  }),
}
export function jackets() {
  const router = Router()
  router.get('/covers/:id', (req, res, next) => {
    const number = Number(req.params.id) - demoCoverBase
    if (!Number.isInteger(number) || number < 1 || number > 12) return next()
    res.sendFile(number + '.webp', { root: resolve(import.meta.dirname, 'covers') })
  })
  return router
}
