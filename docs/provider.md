# Finding books online

Bookshelf uses [Open Library](https://openlibrary.org/) without an API key. Only the Add book search and edition picker look up metadata online. Library search, filtering, status and rating changes use saved data. When a saved cover is missing locally, displaying it may contact the cover service.

## Matching

- Submit a title or author with **Search** or Enter. Pauses between letters do not send partial searches. A valid ISBN starts a lookup immediately. **Find edition** starts with the saved ISBN or title when a book has no known work. For a known work the picker starts with its editions and keeps search available.
- The [Search API](https://openlibrary.org/dev/docs/api/search) returns up to eight works with a matching edition. Bookshelf favors matching titles and authors, preserves accents and apostrophes, and gives English, Spanish or Catalan ranking hints based on the query. These are preferences, so other languages can appear. An empty text result can trigger one more search using a trailing word prefix.
- ISBN-10 and ISBN-13 checks include the check digit. Lookups use the equivalent ISBN-13 and require confirmation from the matched edition's ISBN list. Missing or inconsistent edition metadata can therefore produce an empty result. Manual entry remains available.
- The [editions endpoint](https://openlibrary.org/dev/docs/api/books) supplies up to 80 alternatives for a work. For large catalogs this is a selection. Pasting an exact ISBN can find editions outside that selection. Edition-specific fields come from the same edition. When only the work matches, **No specific edition** lets you know you can save a new entry without an edition. To replace a saved book's details, choose a specific edition. This replaces its metadata and cover, preserving status and rating. Manually switching between equivalent ISBN-10 and ISBN-13 values keeps the catalog links. Changing the ISBN to a different book clears both work and edition links.

## Traffic and privacy

Open Library's [usage guidelines and rate limits](https://openlibrary.org/developers/api) request human-initiated lookups, caching and identification. Bookshelf identifies itself in the User-Agent and spaces catalog requests at least one second apart, even with a contact configured. If using the API regularly, set `OPEN_LIBRARY_EMAIL` to an address you are comfortable sending to the provider and review their registration request. No registration is submitted by the app. A throttle pauses further requests. Lookups are cached in memory for five minutes. Bookshelf keeps no search log. A separately configured reverse proxy could log query strings.

The [Covers API](https://openlibrary.org/dev/docs/api/covers) has separate rules for numeric cover IDs. Bookshelf fetches these on demand, with up to four concurrent downloads. HTTPS redirects are restricted to Internet Archive cover files. Incoming JPEG, PNG and WebP files are limited to 3 MiB and 12 megapixels, decoded and re-encoded as JPEG. Only covers for saved books are cached on disk at `covers/<id>.jpg` under the data directory. Removing or changing a book may leave a cached image behind. JSON exports contain IDs only. Back up the entire directory for a complete offline copy of cached covers.

Use this cache privately. [Catalog licensing](https://openlibrary.org/developers/licensing) leaves existing rights intact. Cover art may have separate rights. Open Library requests direct linking for public-facing cover displays. Bookshelf is intended for a private network.

## Verification

Run `npm run live` for optional public English, Spanish, Catalan, ISBN, edition and cover checks. It uses a temporary folder. Normal tests use fixtures. Availability, result order and image redirects can change independently of Bookshelf.
