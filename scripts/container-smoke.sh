#!/bin/sh
set -eu
docker info >/dev/null
name="bookshelf-check-$(node -p 'crypto.randomUUID()')"
# With an image argument, exercise the exact build that CI will publish.
image=${1:-"$name:local"}
cleanup() {
  docker container rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$name" >/dev/null 2>&1 || true
  if [ "$image" = "$name:local" ]; then
    docker image rm "$image" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
if [ "$image" = "$name:local" ]; then
  docker build --tag "$image" .
fi
docker volume create "$name" >/dev/null
launch() {
  docker run --pull=never --detach --name "$name" --env PORT=3489 --publish 127.0.0.1::3489 --volume "$name:/data" "$image" >/dev/null
  address="http://$(docker port "$name" 3489/tcp)"
  # The published port can reset connections until the app starts listening.
  if ! curl -fs --max-time 3 --retry 12 --retry-all-errors --retry-delay 1 --retry-max-time 15 "$address/health" >/dev/null; then
    echo "Bookshelf did not become ready at $address" >&2
    docker logs "$name" >&2
    exit 1
  fi
  docker exec "$name" sh -ec 'test "$(id -u)" -ne 0 && test -w /data && test -w /data/covers && test ! -e /app/.env && test ! -e /app/.demo'
  curl -fsS "$address/" | grep -q '<title>Bookshelf</title>'
}
launch
test "$(curl -fsS "$address/api/books")" = '[]'
for book in '{"title":"Zero","rating":0}' '{"title":"Unrated"}'; do
  curl -fsS "$address/api/books" -H 'Content-Type: application/json' --data "$book" >/dev/null
done
before=$(curl -fsS "$address/api/export")
docker stop "$name"
docker container rm "$name"
launch
after=$(curl -fsS "$address/api/export")
if [ "$before" != "$after" ]; then
  echo "Library export changed across container replacement" >&2
  exit 1
fi
printf '%s' "$after" | node -e '
  const assert = require("node:assert/strict")
  const { version, books } = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  assert.equal(version, 1)
  assert.equal(books.length, 2)
  assert.deepEqual(Object.fromEntries(books.map(b => [b.title, b.rating])), { Zero: 0, Unrated: null })
'
echo "Container replaced. Export, explicit zero and unrated survived."
