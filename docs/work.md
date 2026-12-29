# Developing and verifying Bookshelf

Read [AGENTS.md](../AGENTS.md) for the product constraints and source map. Node 24 runs erasable TypeScript directly. Use Node 24.14 or newer in the 24.x line with its bundled npm. [`.node-version`](../.node-version) pins the CI version. Vite builds the React UI, and Express serves it alongside the API.

## A clean checkout

```sh
npm ci
npm run browsers
npm run check
```

The check runs Prettier, ESLint, TypeScript, Node tests, the production build and Playwright. On fresh Linux runners use `./node_modules/.bin/playwright install --with-deps chromium webkit` with `PLAYWRIGHT_BROWSERS_PATH=.tmp/browsers` exported. Installing system dependencies may require privileges.

| Change                            | Focused checks                                                                                                                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, schema, import or conversion | `node --test tests/library.test.ts tests/server.test.ts tests/booklogr.test.ts`                                                                                                                      |
| Catalog, ISBN or covers           | `node --test tests/provider.test.ts` and [provider notes](provider.md)                                                                                                                               |
| UI or user flows                  | `npm run build && npm run test:e2e` or append `-- --grep 'bookshop'` to focus Playwright                                                                                                             |
| Release logic                     | `npm run release:rehearse` simulates publication with no Docker, credentials or network. See [releases](releases.md).                                                                                |
| Workflows and containers          | `actionlint`, `sh -n scripts/container-smoke.sh`, `shellcheck scripts/container-smoke.sh`, `docker compose --env-file .env.example -f compose.example.yaml config --quiet`, `npm run test:container` |

Node tests create temporary SQLite libraries and synthetic BookLogr snapshots. Playwright starts its own fixture server on loopback port 4891 and clears its library between tests. Run one full check at a time across worktrees. Never redirect tests at a running library.

The [T3 Dev action](../t3.json) uses a free port and stores books in this worktree’s `.tmp/dev/`. It can still contact Open Library. Use the Playwright catalog fixtures for offline checks. Running `npm run dev` directly normally shares `data/` with `npm start`. `npm run demo` persists changes in `.demo/`.

For a disposable manual session after building, record the temporary path and remove only that directory after stopping.

```sh
scratch=$(mktemp -d) && echo "$scratch" && DATA_DIR="$scratch" HOST=127.0.0.1 PORT=3491 npm start
```

Use a **local** Docker engine. The smoke script creates a unique volume and container, checks the home page and non-root access, and compares version 1 exports across replacement. It removes its own resources. Pass an existing local image with `npm run test:container -- IMAGE` to test that image without rebuilding or deleting it. Never prune shared resources.

## Evidence for review

- Add a failing regression or characterize current behavior first. For persistence changes check restart, zero versus unrated, duplicate handling, round trips, rollback on failure and refusal of newer schemas. Keep the [offline converter](booklogr.md) compatible.
- For UI changes run desktop Chromium and touch WebKit. Check the keyboard path, fast saves, edition selection, stale responses, undo and provider failure. Compare representative views when appearance changes. `npm run screenshots` writes tracked previews from synthetic fixtures. Inspect its diff before including any files.
- Automated camera tests use a generated barcode and a synthetic stream. A physical camera, software keyboard, reverse proxy and real backups require separate operator checks. `npm run live` contacts Open Library and is optional.
- Keep action pins at reviewed commit SHAs. When upgrading Node, review the Docker multi-platform base digest and `.node-version` together. Confirm both Linux platforms with `docker buildx imagetools inspect`, reinstall with `npm ci` and repeat both native container jobs.
