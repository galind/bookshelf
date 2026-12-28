# Running and preserving Bookshelf

## Local backup and restore

Stop the process before copying files. Use a private destination and a new filename for each backup. The commands below assume the default local directory and an empty restore destination.

```sh
umask 077
tar -C data -czf bookshelf-backup.tar.gz .
mkdir restored-library
tar -C restored-library -xzf bookshelf-backup.tar.gz
DATA_DIR=restored-library npm start
```

Open the library and compare counts, a cover and an edited rating to the original. Preserve the old directory until verified. SQLite uses WAL and stores its migration version in `PRAGMA user_version`. Startup applies pending SQL migrations in a transaction. Back up before upgrading. An older version will refuse an unknown newer schema. Roll back with the corresponding backup.

## Local Docker trial

The multi-stage Dockerfile builds on the target architecture. The final image runs a single Node 24 process as the unprivileged `node` user. It listens on 3000 by default and checks `GET /health`. Keep one writer instance per local [volume](https://docs.docker.com/engine/storage/volumes/).

```sh
docker build -t bookshelf:local .
docker run --rm --name bookshelf-trial -p 127.0.0.1:3000:3000 -v bookshelf_trial:/data bookshelf:local
```

A fresh named volume inherits the image's writable `/data` directory. For a bind mount, provide an empty directory writable by UID 1000 and GID 1000. Change the internal `PORT` and port mapping together. `npm run test:container` checks a new named volume, access as a non-root user and book survival across replacement. It removes its own container, test volume and test image.

## Future private deployment

No registry publication is part of this checkout. Once a versioned image exists for the host architecture, copy [compose.example.yaml](../compose.example.yaml) and [.env.example](../.env.example) into a dedicated deployment directory as `compose.yaml` and `.env`. Set the registry owner, actual version tag, volume name and private hostname. The external [Compose network](https://docs.docker.com/compose/how-tos/networking/) named `proxy` must already exist and include Caddy. The example publishes no host ports.

```sh
docker compose config --quiet
docker compose pull bookshelf
docker compose up -d bookshelf
docker compose ps
```

Give Caddy the same `BOOKSHELF_HOST` in its own environment or substitute the hostname directly. Use your existing private DNS and HTTPS arrangement. A minimal [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) site is

```caddyfile
{$BOOKSHELF_HOST} {
    reverse_proxy bookshelf:3000
}
```

Keep the service and its proxy restricted to trusted devices. There is no account or access control layer. Preserve the original Host and Origin. Compose sets `APP_ORIGIN` to the HTTPS origin. Avoid logging search query strings.

## Volume backup and restore

Stop the service. Run the archive helper as the image user on that same volume. Keep the backup private and off the host.

```sh
umask 077
docker compose stop bookshelf
docker compose run --rm --no-deps -T --entrypoint tar bookshelf -C /data -czf - . > bookshelf-backup.tar.gz
tar -tzf bookshelf-backup.tar.gz
docker compose start bookshelf
```

To restore, stop Bookshelf and set `BOOKSHELF_VOLUME` in `.env` to a **new, unused** name. Keep the previous volume. Use a trusted archive and the same image version first.

```sh
docker compose run --rm --no-deps -T --entrypoint tar bookshelf -C /data -xzf - < bookshelf-backup.tar.gz
docker compose up -d --force-recreate bookshelf
docker compose ps
```

Verify health, book counts, ratings and covers. To go back, stop the service and restore the old volume name and version before recreating the container. Avoid deleting volumes during upgrades.
