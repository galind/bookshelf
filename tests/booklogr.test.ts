import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { openLibrary, validateBackup } from '../server/library.ts'

// Standalone synthetic subset of v1.11.1. No user database or network required.
function snapshot(t: TestContext, records: string) {
  mkdirSync('.tmp', { recursive: true })
  const dir = mkdtempSync('.tmp/bookshelf-booklogr-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'private #1 ? %.db')
  const target = join(dir, 'output.json')
  const db = new DatabaseSync(source)
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE alembic_version(version_num VARCHAR(32) PRIMARY KEY NOT NULL);
      INSERT INTO alembic_version VALUES ('85ac23ba45cb');
      CREATE TABLE books(
        id INTEGER PRIMARY KEY NOT NULL, title VARCHAR, isbn VARCHAR, description VARCHAR,
        reading_status VARCHAR, current_page INTEGER, total_pages INTEGER, author VARCHAR,
        owner_id INTEGER, rating NUMERIC(3, 2), created_on DATETIME
      );
      CREATE TABLE notes(id INTEGER PRIMARY KEY, book_id INTEGER, content VARCHAR);
      INSERT INTO notes VALUES (1,1,'Private notes');
      CREATE TABLE reading_sessions(id INTEGER PRIMARY KEY, book_id INTEGER, status VARCHAR);
      INSERT INTO reading_sessions VALUES (1,1,'Read');
      ${records}
    `)
  } finally {
    db.close()
  }
  chmodSync(source, 0o400)
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/booklogr.ts', source, ...args], { encoding: 'utf8' })
  return { dir, source, target, run }
}

test('standalone read-only snapshot, dry run, stable conversion, safe repeat import', (t) => {
  const { dir, source, target, run } = snapshot(
    t,
    `
    INSERT INTO books VALUES
    (1,'Private title','0-8044-2957-x','Private description','Read',101,101,'Private author',1,3.5,'2020-03-01 02:03:04.982765'),
    (2,'Blue',NULL,NULL,'To be read',NULL,NULL,NULL,1,NULL,NULL),
    (3,'Red','978 0 14 032872 1',NULL,'Currently reading',22,NULL,'A. Smith',1,0,'2024-12-31 00:01:02'),
    (4,'Blue','',NULL,'Did not finish',NULL,NULL,'',1,5,'2022-10-09 08:07:06.010000');
  `,
  )
  const before = readFileSync(source)
  const dry = run()
  assert.equal(dry.status, 0, dry.stderr)
  assert.match(dry.stdout, /Dry run complete/)
  assert.match(dry.stdout, /Found 4 source books/)
  assert.match(dry.stdout, /1 notes or quotes and 1 reading sessions/)
  assert.match(dry.stdout, /Unrated 1 · Zero stars 1/)
  assert.match(dry.stderr, /Missing creation time/)
  assert.match(dry.stderr, /Same title and author/)
  assert.doesNotMatch(dry.stdout + dry.stderr, /Private|9780140328721/)
  assert.equal(readdirSync(dir).length, 1)
  const write = run('--write', target)
  assert.equal(write.status, 0, write.stderr)
  assert.equal(statSync(target).mode & 0o077, 0)
  assert.deepEqual(readFileSync(source), before)
  assert.equal(readdirSync(dir).length, 2)
  const data = readFileSync(target, 'utf8')
  assert.doesNotMatch(data, /Private description|Private notes/)
  const backup = validateBackup(JSON.parse(data))
  assert.deepEqual(
    backup.books.map((b) => b.status),
    ['finished', 'want', 'reading', 'dnf'],
  )
  assert.deepEqual(
    backup.books.map((b) => b.rating),
    [7, null, 0, 10],
  )
  assert.deepEqual(
    backup.books.map((b) => b.isbn),
    ['080442957X', '', '9780140328721', ''],
  )
  assert.equal(backup.books[0].createdAt, '2020-03-01T02:03:04.982Z')
  assert.equal(backup.books[1].createdAt, statSync(source).mtime.toISOString())
  assert.equal(backup.books[2].createdAt, '2024-12-31T00:01:02.000Z')
  const second = join(dir, 'second.json')
  assert.equal(run('--write', second).status, 0)
  assert.equal(readFileSync(second, 'utf8'), data)
  const lib = openLibrary(join(dir, 'bookshelf'))
  try {
    assert.equal(lib.importBackup(backup).imported, 4)
    assert.equal(lib.importBackup(JSON.parse(data)).duplicates, 4)
    assert.deepEqual(new Set(lib.exportBackup().books), new Set(backup.books))
  } finally {
    lib.close()
  }
  assert.match(run('--write', target).stderr, /Output already exists/)
  assert.equal(readFileSync(target, 'utf8'), data)
})

test('bad source values are reported together with row IDs, never rounded, merged or dropped', (t) => {
  const { target, run } = snapshot(
    t,
    `
    INSERT INTO books (id,title,owner_id,isbn,rating,reading_status,created_on) VALUES
    (1,'Example',1,'0140328726',3,'Read','2020-02-29 12:00:00'),
    (2,'Other',1,'9780140328721',4.25,'Read','2020-02-29 12:00:00'),
    (3,'',1,'bad',5.5,'unknown','2021-02-29 12:00:00'),
    (4,NULL,2,NULL,-0.5,'Read',NULL),
    (5,'Unread',NULL,NULL,'missing',NULL,NULL);
  `,
  )
  const report = run('--write', target)
  assert.equal(report.status, 1)
  assert.equal(existsSync(target), false)
  for (const issue of [
    'Duplicate ISBN with book 1',
    'Unknown reading status',
    'Invalid creation time',
    'Invalid title',
    'Invalid ISBN',
    'Unexpected owner',
  ])
    assert(report.stderr.includes(issue), report.stderr)
  assert.equal(report.stderr.match(/Rating cannot/g)?.length, 4)
  assert.match(report.stderr, /No export was written/)
})

test('unknown schema, sidecars and contradictory options block output', (t) => {
  for (const change of [
    'DROP TABLE books',
    'ALTER TABLE books ADD COLUMN subtitle VARCHAR',
    'ALTER TABLE books DROP COLUMN rating',
    "UPDATE alembic_version SET version_num = 'unknown'",
    'DROP TABLE notes; CREATE VIEW notes AS SELECT * FROM books',
  ]) {
    const { target, run } = snapshot(t, change)
    assert.equal(run('--write', target).status, 1)
    assert.equal(existsSync(target), false)
  }
  const { source, target, run } = snapshot(t, '')
  assert.equal(run('--dry-run', '--write', target).status, 1)
  writeFileSync(source + '-wal', 'synthetic')
  assert.match(run('--write', target).stderr, /standalone SQLite backup/)
  assert.equal(existsSync(target), false)
})
