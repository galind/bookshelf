# Moving from BookLogr v1.11.1

This offline converter supports the single-user SQLite schema. Only synthetic databases have been tested. It reads a **standalone copy** of `books.db` and produces a version 1 Bookshelf JSON file for review. It never opens your Bookshelf database or contacts a provider.

## Run locally

1. Preserve the original and a complete backup. Prepare a consistent SQLite snapshot in a private folder. Use a proper SQLite backup or a cleanly stopped, checkpointed copy. Copying one file while a writer is running can lose recent changes. Keep the snapshot and JSON outside source control.
2. Run the default dry run with Node 24 and the project dependencies installed.

   ```sh
   npm run booklogr -- /path/to/snapshot/books.db
   ```

3. Check the source count, status counts, zero and unrated counts, excluded fields and any IDs flagged for review. Compare them to the snapshot. Resolve errors on a separate working copy and repeat the dry run.
4. Choose a **new** JSON filename in a private folder.

   ```sh
   npm run booklogr -- /path/to/snapshot/books.db --write /path/to/private/bookshelf.json
   ```

5. On a fresh Bookshelf instance open **Library settings → Import library**, choose the JSON, then **Import books**. Check totals, a few titles and ratings before adopting the new library. Keep the original backup. For an existing Bookshelf instance back up the full data directory first. Exact repeats count as duplicates. An existing ID with different data, or a matching edition or ISBN under another ID, counts as a conflict. Neither overwrites anything.

The source opens in [read-only, immutable mode](https://www.sqlite.org/uri.html#uriimmutable). The converter refuses adjacent SQLite journal, WAL or SHM files. Never delete those to bypass the check. Obtain a standalone backup instead. Existing output files are protected against overwrite.

## Mapping

| BookLogr                                 | Bookshelf                                                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| To be read                               | Want to read                                                                                                                                                 |
| Currently reading                        | Currently reading                                                                                                                                            |
| Read                                     | Finished                                                                                                                                                     |
| Did not finish                           | Did not finish                                                                                                                                               |
| SQL NULL rating                          | Unrated                                                                                                                                                      |
| Numeric 0 through 5 stars, in half steps | Integer half-star units from 0 through 10. Explicit zero stays zero.                                                                                         |
| Title, author, ISBN                      | Trimmed title and author, normalized ISBN. Missing author or ISBN stays blank.                                                                               |
| Owner 1 and source book ID               | Deterministic UUID for repeat imports from the same installation.                                                                                            |
| `created_on`                             | UTC created and updated times, truncated to milliseconds. When null, the snapshot file modification time is used and reported. No finish dates are inferred. |

Invalid ISBNs, repeated ISBNs (including equivalent 10- and 13-digit forms), unrepresentable ratings, unknown statuses, unexpected owners, invalid dates and missing titles block the whole conversion. The report identifies source row IDs without printing titles or reviews. Same-title, same-author pairs are flagged for review and remain separate when their identifiers permit. If the schema check fails, verify the release and migration revision on your copy before adapting the converter.

Descriptions, page data, notes, quotes and sessions are counted and excluded. Accounts, settings, tasks and files stay behind. This version's book table lacks cover IDs, provider edition IDs, publisher, language and year. Imported books start with typographic covers. You can edit their details in Bookshelf.

## Verified upstream references

The [v1.11.1 release](https://github.com/Mozzo1000/booklogr/releases/tag/v1.11.1) resolves to `9c0b013b7de546acb13192375b23acd1a52c5f25`. The converter checks the [migration revision](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/migrations/versions/85ac23ba45cb_add_profile_picture_column_to_profile_.py#L12-L14) and the [book table columns](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/api/models.py#L98-L112). The [single-user helper](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/api/utils.py#L37-L40) selects owner 1. The [update route](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/api/routes/books.py#L437-L465) and [rating UI](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/web/src/components/Library/BookRating.jsx#L81-L90) establish the statuses and star scale. Older books can lack a timestamp because the [creation date migration](https://github.com/Mozzo1000/booklogr/blob/9c0b013b7de546acb13192375b23acd1a52c5f25/migrations/versions/a1a14989ad81_add_created_on_column_to_books_table.py#L19-L24) added a nullable [SQLAlchemy datetime](https://docs.sqlalchemy.org/en/20/dialects/sqlite.html#sqlalchemy.dialects.sqlite.DATETIME).
