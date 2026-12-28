import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const migrations = ['001-library.sql']

// Reserve the writer before checking identities or reading the version. This
// makes read-modify-write atomic across connections, including an offline CLI.
export function transaction<T>(db: DatabaseSync, run: () => T, dryRun = false): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec(dryRun ? 'ROLLBACK' : 'COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dataDir, 'bookshelf.sqlite'), { timeout: 5000 })
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
    transaction(db, () => {
      const current = Number(db.prepare('PRAGMA user_version').get()?.user_version)
      if (!Number.isInteger(current) || current < 0 || current > migrations.length) {
        throw new Error(
          'Unsupported Bookshelf database version. Check the application version before opening this library.',
        )
      }
      for (const [index, file] of migrations.entries()) {
        if (index < current) continue
        db.exec(readFileSync(new URL('./migrations/' + file, import.meta.url), 'utf8'))
        db.exec('PRAGMA user_version = ' + (index + 1))
      }
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
