# Releasing Bookshelf

[Check Bookshelf](../.github/workflows/check.yml) runs on branch pushes and pull requests. It checks the app, runs the browser tests and validates Compose. Two native Linux jobs build Docker images and check the home page, health endpoint, non-root permissions and SQLite persistence after container replacement.

[Publish Bookshelf](../.github/workflows/publish.yml) runs on a new stable version tag. The tag must match the package and lockfile versions at the tip of `main`. The workflow runs the checks again for that commit. It transfers both tested images to a separate publishing job as one-day artifacts. Only that job gets package write access. It uses the workflow token and needs no personal registry credential.

## Publish a version

1. Update the version with `npm version patch --no-git-tag-version` or the appropriate minor or major bump. Update the version in the Compose example, deployment notes and README. Review the diff, run `npm run check` and land the changes on `main`.
2. Wait for the branch checks. Confirm the working tree is clean, `HEAD` matches `origin/main` and the selected version is new. Push only the annotated release tag over the configured SSH remote.

   ```sh
   version=$(node -p "require('./package.json').version")
   git tag -a "v$version" -m "Bookshelf v$version"
   git push origin "refs/tags/v$version"
   ```

3. Wait for [Publish Bookshelf](https://github.com/galind/bookshelf/actions/workflows/publish.yml). It uploads the two architecture tags, creates the combined version tag, checks both platform entries and pulls by digest to verify the revision before updating `latest`. Use the combined version tag or its digest for deployment.
4. Verify the public pull from a Docker client and check the platforms. Publish the [GitHub release](https://github.com/galind/bookshelf/releases/new) against the existing tag. Include the changes, image reference, digest, upgrade notes and a link to the tagged deployment guide.

   ```sh
   docker pull "ghcr.io/galind/bookshelf:$version"
   docker buildx imagetools inspect "ghcr.io/galind/bookshelf:$version"
   ```

Keep tags in increasing version order. The workflow refuses to replace an existing combined version. If a release needs a code fix, issue a new patch version. No workflow connects to a homelab or changes running services.

## Resume an interrupted publication

If GHCR already has both architecture tags but lacks the combined tag, open **Publish Bookshelf** in Actions. Select **Run workflow** on `main` and enter the existing Git tag, including the `v` prefix. This reruns the checks and verifies the platform, version and Git revision of both published images before combining them. Only workflow and documentation fixes under `.github/workflows/` and `docs/` may differ from the tagged tree. The resume operation leaves the original tag and architecture images untouched.
