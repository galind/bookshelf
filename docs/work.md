# First release verification

## Decisions

- Node 24 runs erasable TypeScript directly. Vite builds the React UI, and Express serves the UI and API from one origin. No account, external font service, service worker, analytics, finish dates or session history.
- Four status codes and English labels live in `shared/model.ts`. Adding to **Want to read** takes one tap from a result. Changing a status on the shelf takes two. A possible title or work match asks before saving separately. Matching ISBNs or edition IDs are protected by database constraints.
- Local search and sorting work on the whole collection. Rendering grows in groups of 60. The demo uses its own SQLite database and 12 original generated jacket designs. The empty shelf illustration is original generated artwork. EB Garamond, DM Sans, Lucide, React and ZXing license notices are in `public/`.

## Local checks

- Apple Silicon macOS, Node 24.19.0. Checked fresh and previously initialized SQLite databases, all 11 ratings plus unrated, malformed inputs, transaction rollback, concurrent duplicate adds, large collections and synthetic BookLogr snapshots.
- Browser checks cover desktop Chromium and touch-enabled WebKit, keyboard and pointer input, delayed and failed operations, edition selection, JSON round trips and automated accessibility scans. A synthetic camera stream in both engines decoded a generated EAN-13 without saving automatically.
- Compared empty, populated, search and rating views at widths of 375, 430, 820 and 1440 pixels. Rechecked after making Add book reachable on scroll, labeling the quick-save destination, improving keyboard focus and keeping long titles out of the action area.
- Live public lookups returned English, Spanish and Catalan books and the matching formatted ISBN. Rehearsed a production-only install, title-only add during provider failure, edit, process restart, live add, local cover cache and stopped-directory archive restore. The export and cached cover matched after restore.
- Compose configuration and the container test script passed syntax checks. The Docker CLI was present but there was no running local engine. CI tests volume permissions and container replacement on native Linux AMD64 and ARM64 runners. A separate [release pipeline](releases.md) publishes tested images for version tags. Neither workflow deploys the service.

A physical camera, mobile software keyboard, the future proxy and an actual BookLogr snapshot still need operator verification. The live metadata provider may change availability or ordering. See [provider details](provider.md).
