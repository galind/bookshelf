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
  docker run --detach --name "$name" --env PORT=3489 --publish 127.0.0.1::3489 --volume "$name:/data" "$image" >/dev/null
  address="http://$(docker port "$name" 3489/tcp)"
  # The published port can reset connections until the app starts listening.
  if ! curl -fs --max-time 3 --retry 12 --retry-all-errors --retry-delay 1 --retry-max-time 15 "$address/health"; then
    echo "Bookshelf did not become ready at $address" >&2
    docker logs "$name" >&2
    exit 1
  fi
  docker exec "$name" sh -ec 'test "$(id -u)" -ne 0 && test -w /data && test -w /data/covers'
  curl -fsS "$address/" | grep -q '<title>Bookshelf</title>'
}
launch
curl -fsS "$address/api/books" -H 'Content-Type: application/json' --data '{"title":"Replacement test","rating":0}'
docker stop "$name"
docker container rm "$name"
launch
curl -fsS "$address/api/books" | node -e 'require("node:stream/consumers").json(process.stdin).then(b=>{if(b.length!==1||b[0].title!=="Replacement test"||b[0].rating!==0)process.exit(1)})'
echo "Container replaced. Book and explicit zero survived."
