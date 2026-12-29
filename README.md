# Bookshelf

Bookshelf is a self-hosted reading tracker for one person. Search Open Library or scan an ISBN, choose an edition and rate books in half-star steps. One Node process serves the UI and API. SQLite and the local cover cache share a single data directory.

![Bookshelf's dark library grid with illustrated covers, reading statuses and star ratings](preview/library-1440.png)

## Run with Docker

The [published images](https://github.com/galind/bookshelf/releases) support Linux AMD64 and ARM64. Start with an empty library at [localhost:3000](http://127.0.0.1:3000). Docker keeps your books and covers in a named volume.

```sh
docker run -d --name bookshelf --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v bookshelf_library:/data \
  ghcr.io/galind/bookshelf:1.0.0
```

For private HTTPS access, follow the [Compose and Caddy guide](docs/hosting.md#private-deployment-with-compose). Bookshelf has no sign-in screen. Keep it on a trusted network.

## Try it with Node

Use Node.js 24.14 or newer in the 24.x line with its bundled npm. [CI's Node version](.node-version) is a good starting point. On a fresh checkout run `npm ci` once.

| Command                      | What opens                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm run demo`               | [Preview on 4173](http://127.0.0.1:4173) with 18 fictional reading records and original jackets. Saves changes in `.demo/`. |
| `npm run dev`                | [Personal library on 5173](http://127.0.0.1:5173) with live editing. Starts empty in `data/`.                               |
| `npm run build && npm start` | [Production on 3000](http://127.0.0.1:3000) using that same personal directory.                                             |

Stop with Ctrl+C. To stop the preview from a second terminal, run `npm run demo:stop`. The two libraries are independent. To reset the demo, stop it and move `.demo/` aside before starting again.

[Desktop](preview/library-1440.png) · [Phone](preview/library-375.png) · [Add book](preview/search-430.png) · [Rating](preview/rating-430.png) · [Empty library](preview/empty-375.png) · [Books without jackets](preview/bindings-1440.png)

## Everyday use

- **Add book** opens [Open Library search](docs/provider.md). Try `Mercè Rodoreda` or `978-0-14-032872-1`. Tap **+ Want to read** once to save. The adjacent arrow lets you save directly to another status. Choose **Other editions** to compare covers or languages. **Add manually** needs only a title.
- **Scan ISBN** uses the camera only on request, decodes EAN-13 locally with ZXing, and puts the ISBN in search for your review. Use HTTPS or localhost. The camera stops after a match, cancellation, timeout or leaving the page.
- Tap the status below a cover to change it. Open the book to edit details, find or change an edition, replace just the cover, rate or remove it. Only explicit saves replace metadata. No finish dates are inferred.
- Tap a whole star and use **−** or **+** for half steps. With a mouse, point at either half of a star. With a star focused, use the arrow keys, Home or End. **Set 0 stars** and **Clear rating** are different actions.
- Press `/` to search saved books by title, author or ISBN. This search stays in the browser. Use the status filter and sort together. **Rating** sorts highest first with unrated books after zero.

## Keep your books

The sliders icon opens **Library settings**. Export JSON, or choose a Bookshelf JSON file and press **Import books**. Import checks the whole file before writing. It adds new records in one transaction, skips duplicates and reports conflicts without replacing existing books. The UI accepts files up to 32 MiB.

Version 1 preserves UUIDs, metadata, edition and cover IDs, statuses, UTC creation and update timestamps and integer half-star ratings from 0 to 10 or `null`. JPEG files stay in the local cache. Missing images can be fetched again when displayed. Demo-only jackets have reserved IDs and are served only by the demo and tests.

**For a complete backup**, stop Bookshelf and archive the whole data directory, including `bookshelf.sqlite`, any SQLite sidecars and `covers/`. Restore into a new directory and point `DATA_DIR` at it. Verify the library before replacing any existing data. [Backup and deployment commands](docs/hosting.md) · [BookLogr v1.11.1 offline conversion](docs/booklogr.md)

## Development

- `npm run browsers` installs the Playwright browsers inside this checkout. Then `npm run check` runs formatting, lint, type checks, Node tests, the production build and Chromium and WebKit tests with isolated databases and catalog fixtures.
- `npm run live` optionally checks a few public queries, edition choices and a cover against Open Library. `npm run screenshots` refreshes the preview images from fixtures.
- `npm run test:container` builds and replaces a disposable container on a running local Docker engine. `npm run release:rehearse` checks release logic offline. [Contributor guide](AGENTS.md) · [Verification](docs/work.md) · [Release process](docs/releases.md)

The local default is loopback. Configure `PORT`, `DATA_DIR`, production `HOST`, `DEMO_PORT` or optional `OPEN_LIBRARY_EMAIL` through the process environment. Set `APP_ORIGIN` to the external origin when using a reverse proxy. The [example environment](.env.example) is for Compose. **Use a trusted private network. Anyone who can reach the app can read and change the library.**
