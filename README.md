# Bookshelf

Bookshelf is a private reading tracker for one person. Save a book with just a title or find the exact edition on Open Library. Browse your covers, update your reading status and rate a book whenever you like.

![Bookshelf’s light library grid with illustrated covers, reading statuses and star ratings](preview/library-1440.png)

## Start a library

Use Node.js 24.14 or newer in the 24.x line with its bundled npm. On a fresh checkout run

```sh
npm ci
npm run build
npm start
```

Open [Bookshelf on this computer](http://127.0.0.1:3000). One process serves the app and API. Your books and cached covers stay in `data/` across restarts. Stop with Ctrl+C and use `npm start` to return.

For a separate sample library, run `npm run demo` and open [the demo](http://127.0.0.1:4173). The 18 sample records and your edits stay in `.demo/`. Stop with Ctrl+C or `npm run demo:stop`.

Bookshelf follows your system’s light or dark appearance, including changes while the app is open.

[Desktop](preview/library-1440.png) · [Dark desktop](preview/library-dark-1440.png) · [Phone](preview/library-375.png) · [Dark phone](preview/library-dark-375.png) · [Add book](preview/search-430.png) · [Rating](preview/rating-430.png) · [Empty library](preview/empty-375.png) · [Books without jackets](preview/bindings-1440.png)

## Everyday use

- **Add a book.** Enter a title or author and press **Search** or Enter. A complete valid ISBN starts a lookup immediately. Tap **+ Want to read** to save and return to your shelf. Use the arrow to pick another status. Choose **Other editions** to compare copies. **Add manually** works with just a title when Open Library is unavailable. You still need a connection to your own server.
- **Find a saved book.** The newest additions appear first. Choose a reading status or press `/` to search by title, author or ISBN. This search stays in the browser. New books keep your current filter. Use **Open** or **Undo** in the confirmation.
- **Update a book.** Change its status below the cover. Open the book to edit, rate, change edition or remove it. Only a specific edition can replace existing metadata. Search again by title or ISBN if the correct match is missing. Changing an ISBN to a different one clears the old catalog links. [How matching works](docs/provider.md)
- **Rate a book.** Tap a star and use **−** or **+** for half steps. With a mouse, point at either half of a star. With a star focused, use the arrow keys, Home or End. **Set 0 stars** and **Clear rating** are different actions.

**Scan ISBN** is optional on HTTPS or localhost. It reads a barcode locally and looks up the number for you to review. The camera stops after a match, cancellation, timeout or leaving the page.

## Keep your books

The sliders icon opens **Library settings**. Export JSON, or choose a Bookshelf JSON file and press **Import books**. Import checks the whole file before writing. It adds new records in one transaction, skips duplicates and reports conflicts without replacing existing books. The UI accepts files up to 32 MiB.

Version 1 preserves UUIDs, metadata, edition and cover IDs, statuses, UTC creation and update timestamps and integer half-star ratings from 0 to 10 or `null`. JPEG files stay in the local cache. Missing images can be fetched again when displayed. Demo-only jackets have reserved IDs and are served only by the demo and tests.

**For a complete backup**, stop Bookshelf and archive the whole data directory, including `bookshelf.sqlite`, any SQLite sidecars and `covers/`. Restore into a new directory and point `DATA_DIR` at it. Verify the library before replacing any existing data. [Backup and deployment commands](docs/hosting.md) · [BookLogr v1.11.1 offline conversion](docs/booklogr.md)

## Run the published version with Docker

To try changes from this checkout, use the Node instructions above. The [published images](https://github.com/galind/bookshelf/releases) support Linux AMD64 and ARM64. Start with an empty library at [localhost:3000](http://127.0.0.1:3000). Docker keeps your books and covers in a named volume.

```sh
docker run -d --name bookshelf --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v bookshelf_library:/data \
  ghcr.io/galind/bookshelf:1.1.1
```

For private HTTPS access, follow the [Compose and Caddy guide](docs/hosting.md#private-deployment-with-compose). Bookshelf has no sign-in screen. Keep it on a trusted network.

## Development

- `npm run dev` starts the local development server at [port 5173](http://127.0.0.1:5173) with the same `data/` as `npm start`. Use a separate `DATA_DIR` for testing.
- `npm run browsers` installs the Playwright browsers inside this checkout. Then `npm run check` runs formatting, lint, type checks, Node tests, the production build and Chromium and WebKit tests with isolated databases and catalog fixtures.
- `npm run live` optionally checks a few public queries, edition choices and a cover against Open Library. `npm run screenshots` refreshes the preview images from fixtures.
- `npm run test:container` builds and replaces a disposable container on a running local Docker engine. `npm run release:rehearse` checks release logic offline. [Contributor guide](AGENTS.md) · [Verification](docs/work.md) · [Release process](docs/releases.md)

The local default is loopback. Configure `PORT`, `DATA_DIR`, production `HOST`, `DEMO_PORT` or optional `OPEN_LIBRARY_EMAIL` through the process environment. Set `APP_ORIGIN` to the external origin when using a reverse proxy. The [example environment](.env.example) is for Compose. **Use a trusted private network. Anyone who can reach the app can read and change the library.**
