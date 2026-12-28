CREATE TABLE books (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 1024),
  author TEXT NOT NULL CHECK (length(author) <= 1024),
  isbn TEXT NOT NULL CHECK (length(isbn) IN (0, 10, 13)),
  year TEXT NOT NULL CHECK (length(year) <= 64),
  publisher TEXT NOT NULL CHECK (length(publisher) <= 512),
  language TEXT NOT NULL CHECK (length(language) <= 128),
  editionId TEXT NOT NULL,
  workId TEXT NOT NULL,
  coverId INTEGER CHECK (coverId BETWEEN 1 AND 2147483647),
  status TEXT NOT NULL CHECK (status IN ('want', 'reading', 'finished', 'dnf')),
  rating INTEGER CHECK (rating BETWEEN 0 AND 10),
  createdAt TEXT NOT NULL CHECK (julianday(createdAt) IS NOT NULL),
  updatedAt TEXT NOT NULL CHECK (julianday(updatedAt) >= julianday(createdAt) AND julianday(updatedAt) IS NOT NULL),

  -- Normalize both printed ISBN formats to one 13-digit key. Missing ISBNs
  -- have NULL keys, so title-only books and different editions can coexist.
  isbnKey TEXT UNIQUE CHECK (
    (isbn = '' AND isbnKey IS NULL) OR
    (isbn <> '' AND isbnKey IS NOT NULL AND length(isbnKey) = 13)
  ),
  requestKey TEXT UNIQUE,
  requestHash TEXT,
  CHECK ((requestKey IS NULL) = (requestHash IS NULL))
) STRICT;

CREATE UNIQUE INDEX one_copy_per_edition ON books(editionId) WHERE editionId <> '';
CREATE INDEX recently_added ON books(createdAt DESC, id);
CREATE INDEX saved_covers ON books(coverId);
