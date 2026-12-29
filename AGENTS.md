# Working on Bookshelf

Bookshelf is a private reading tracker for one person. Think of a bookshop, one free hand and ten seconds to recognize the right edition and save it. Protect one-tap add, edition choice, undo, keyboard and touch access, and the cover-first Imprint design with system light and dark themes. Keep title-only manual entry useful when Open Library fails. Keep library search local. Leave out accounts, analytics, social features, progress and goals.

## Follow a book

- `src/Search.tsx` → `server/provider*.ts` handles catalog search and editions. `src/library.ts` owns local filtering, duplicate matching, refreshes and serialized writes. `src/App.tsx` owns navigation. `src/Book.tsx` handles editing and rating.
- `shared/model.ts` defines Want to read, Currently reading, Finished and Did not finish. All books is a view. Allow any transition. Ratings are independent nullable integer half-stars from 0 to 10. Preserve explicit zero separately from `null`.
- `shared/metadata.ts` and `shared/isbn.ts` define limits and identifiers. `server/library.ts` validates create, patch and version 1 backup data, including ratings, and binds SQLite writes. Preserve idempotent retries, revision checks, unique ISBN/edition protection and transactional imports. Add migrations through `server/db.ts` and `server/migrations/`. Never edit a shipped migration.

## Work safely

- Read the [README](README.md), inspect Git state and preserve unrelated changes. Work directly unless asked to delegate. Start with one reader action, state assumptions that affect the outcome and make the smallest change that works.
- Check both the normal action and a plausible failure. In the [lost reply test](tests/flows.spec.ts), a save succeeds but its reply is lost. Edit the book before retrying the save. Expect one book with the newer edit and no Undo button that could delete it.
- Use Node 24 from `.node-version` with its npm. Run `npm ci`, `npm run browsers`, then `npm run check`. Use `npm test` for focused development and `npm run release:rehearse` for offline release checks. See [verification](docs/work.md) for targeted tests and Docker.
- Use synthetic data, temporary directories and loopback. Keep personal data, secrets, backups and demo state out of Git and the image. Never touch live services or a real BookLogr instance. See [backup and hosting](docs/hosting.md) and [offline conversion](docs/booklogr.md).
- Preserve one non-root Node process serving the built UI and same-origin API on a trusted network, with SQLite and covers together under `DATA_DIR`.
- Before finishing, review the diff and untracked files. Report changed behavior, checks run, failures and gaps. Include regression evidence and desktop Chromium and phone WebKit evidence for UI changes.
- If work pauses, name the checkout or branch, uncommitted changes, last verified result and next step.

## GitHub and releases

Use ordinary Git and the configured SSH remote. Use the connected GitHub app for all GitHub API work, including PRs and checks. Never use `gh`, direct API calls or personal tokens. Report the exact blocker if SSH or the app is unavailable.

Leave changes local unless authorized. Ask before pushing, opening a PR, creating tags, starting a writing workflow, publishing images or creating a release. Never move a published tag or replace a version. Follow the [release checklist](docs/releases.md). There is no automated deployment.
