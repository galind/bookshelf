# Releasing Bookshelf

A release has three distinct steps. An authorized maintainer pushes an annotated Git tag, Actions publishes the tested Linux images, then a maintainer verifies public access and publishes the GitHub release. Deployment is separate. Follow the [GitHub policy](../AGENTS.md#github-and-releases) throughout. Get fresh authorization for each external write, including a rerun or recovery that could publish.

## What runs

| Event                            | Result                                                                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature branch push              | Run local checks. Open a PR when authorized, or select the branch in **Check Bookshelf** for a manual read-only run.                                                                                  |
| PR or push to `main`             | [Check Bookshelf](../.github/workflows/check.yml) runs the app checks and two native container jobs in parallel. New checks cancel superseded checks on that ref. A PR update gets one automatic run. |
| New stable tag on current `main` | [Publish Bookshelf](../.github/workflows/publish.yml) validates the source and registry, calls Check on the tagged commit, then publishes. Tag changes and deletions never authorize publication.     |
| Publish rerun or manual recovery | Can write to GHCR. See [recovery](#recover-an-interrupted-release). A manual run requires `main` and an existing tag.                                                                                 |

Keep `main` reviewed and restrict creation, movement and deletion of release tags. Only trusted maintainers should control release workflows or write packages. Keep the existing GHCR package public. The workflow serializes releases without cancelling an active publisher. Start one release at a time, since a newer pending run can displace an older pending run. Registry checks cannot exclude an independent writer changing tags between a read and a write.

## Prepare and rehearse

1. Choose a new stable `X.Y.Z` greater than published versions. Use a patch for compatible fixes, minor for compatible additions, major for incompatible changes. Review changes since the previous tag, especially migrations, backup compatibility and operator actions. Confirm the previous release finished.
2. Run `npm version patch --no-git-tag-version` (or `minor` or `major`). Update the Docker example in [README](../README.md) and `BOOKSHELF_VERSION` in [the example environment](../.env.example). Check both lockfile versions and the package version.
3. Use Node from `.node-version` and a local Docker engine. Run the [clean checks](work.md#a-clean-checkout), then verify the release inputs.

   ```sh
   npm run release:rehearse
   actionlint
   sh -n scripts/container-smoke.sh
   shellcheck scripts/container-smoke.sh
   docker compose --env-file .env.example -f compose.example.yaml config --quiet
   docker compose --env-file .env.example -f compose.example.yaml config --images
   npm run test:container
   ```

   Expect exactly `ghcr.io/galind/bookshelf:X.Y.Z` from Compose. The rehearsal is also in `npm test`. It checks actual version files and exercises the [release scripts](../scripts/release/) with simulated Git, Docker and registry responses. It uses no credentials, Docker daemon, real tags or network. It cannot prove runner setup, GHCR availability or permissions.

4. Review the diff, including untracked files. Land the approved changes on `main`. Confirm green checks for the exact commit via the connected GitHub app. Keep `main` stable until publication completes.

## Tag and verify

Use the configured SSH remote. After authorization, refresh local refs. Confirm a clean tree, matching commit and unused version. Stop if any check fails or the tag already exists.

```sh
git fetch origin --tags
git status --short --branch
git rev-parse HEAD origin/main
version=$(node -p "require('./package.json').version")
git tag --list "v$version"
git ls-remote --tags origin "refs/tags/v$version"
```

Only after explicit approval to create and push this tag, run the following from the verified commit. Never force a tag.

```sh
git tag -a "v$version" -m "Bookshelf v$version" &&
  git push origin "refs/tags/v$version"
```

Watch [Publish Bookshelf](https://github.com/galind/bookshelf/actions/workflows/publish.yml). Check the revision and combined SHA-256 digest in its summary. Only the publisher has package write access via the workflow token. It installs no project dependencies. Test runners build missing images or pull matching architecture images by digest and test non-root access and persistence across replacement. One-day artifacts carry either a tested manifest digest or a saved build and its configuration digest.

The publisher checks both artifacts and the public registry before writing. It verifies platform, revision, version and config, combines **digest references** for AMD64 and ARM64, verifies the version and pulls by digest before promoting `latest`. Labels stay on the images. Docker manifest lists reject OCI index annotations. A matching published version is verified in place. A conflicting version or equal or newer conflicting `latest` stops publication.

On a **signed-out Docker client** with Buildx, use the exact version and copy the combined `sha256:…` from the summary into `digest`. Use a fresh client or disposable engine for smoke checks.

```sh
image=ghcr.io/galind/bookshelf
docker buildx imagetools inspect "$image:$version"
docker buildx imagetools inspect "$image@$digest"
docker buildx imagetools inspect "$image:latest"
docker pull "$image:$version"
docker pull "$image@$digest"
docker image inspect -f '{{.Os}}/{{.Architecture}} {{json .Config.Labels}}' "$image@$digest"
npm run test:container -- "$image@$digest"
```

Require the same combined digest for all three references and exactly `linux/amd64` and `linux/arm64`. Compare each child digest with `docker buildx imagetools inspect "$image:$version-amd64"` and the ARM64 equivalent. Confirm the pulled image's version and revision match the tag. Treat any mismatch or anonymous pull failure as incomplete.

After approval, create the [GitHub release](https://github.com/galind/bookshelf/releases/new) against the **existing tag**. Agents use the connected GitHub app only. If it cannot create releases, report that gap for the maintainer to complete in the web UI. Include a short change list, the version and digest pull references, platforms, migration and backup requirements, rollback advice, known issues and a link to `docs/hosting.md` at that tag. Verify the published page points to the correct tag.

## Recover an interrupted release

Record the failed step, SHA and observed digests. Check the original run via the connected app. Never delete or retag published artifacts to make a retry pass.

- **Transient failure with intact artifacts** — rerun failed jobs after authorization. A publisher retry rechecks source, registry and the original test records. It can reuse a matching upload even when the previous push lost its response.
- **Expired artifacts or uncertain tests** — rerun all jobs if the tag is still at the tip of `main`. To pick up a release repair, select **Publish Bookshelf → Run workflow** on `main` with `resume_tag=vX.Y.Z`. This is a real publication. The tag must be an ancestor with unchanged application and build inputs. Only `.github/workflows/`, `docs/`, `scripts/release/` and `tests/release.test.ts` may differ. The repaired release logic is rehearsed and the tagged app and both native images are tested again.

| Observed state                                                                | Expected recovery                                                                                                                                                          |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Neither architecture exists                                                   | Build, test and upload both.                                                                                                                                               |
| Only one exists                                                               | Verify and reuse its digest. Build and test the missing architecture.                                                                                                      |
| Both exist, version missing                                                   | Verify both and combine by digest. No architecture push.                                                                                                                   |
| Version exists, promotion incomplete                                          | Require the exact two child digests. Verify and pull the version before promoting.                                                                                         |
| Version and `latest` already agree                                            | Verify without writes. Finish the public checks and release notes.                                                                                                         |
| Unknown registry state                                                        | Only a manifest lookup returning HTTP 404 with `MANIFEST_UNKNOWN` means an absent tag. Resolve access errors, timeouts, throttling or ambiguous responses before retrying. |
| Conflicting digest, revision, platform, newer `latest` or changed application | Stop. Investigate the discrepancy. Preserve the artifacts and use a new version for a correction.                                                                          |

## Roll back a deployment

Select the last verified version or digest, stop the service and preserve the current data. For an incompatible schema, restore the matching pre-upgrade backup into a **new volume** before starting the older image. Follow [backup and restore](hosting.md#volume-backup-and-restore), check health, book counts, zero and unrated ratings, and covers. Keep the original volume until verified. A deployment rollback never moves a Git or GHCR tag. Ship a new patch for the fix.
