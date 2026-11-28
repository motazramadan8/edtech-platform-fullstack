# Releasing and deploying versioned images

Start with **v1.0.0** to establish the first versioned image and rollback contract for the existing production platform. Use patch for compatible fixes, minor for compatible features and major for breaking interfaces. Database changes still follow [the migration policy](MIGRATION_POLICY.md).

## Cut a release

On the release workstation, prepare and review the changelog on a branch. For subsequent releases set PREVIOUS to the preceding production tag. Use a dash for the first release. Replace the draft section in CHANGELOG.md with the generated Markdown, retaining historical releases.

```bash
git fetch origin --tags
git switch main
git pull --ff-only origin main
VERSION=v1.0.0
PREVIOUS=-
python3 scripts/changelog.py "$PREVIOUS" HEAD --title "$VERSION" > /tmp/release-notes.md
# Review and merge the changelog PR before tagging.
git pull --ff-only origin main
git tag -a "$VERSION" -m "Release $VERSION"
git push origin "refs/tags/$VERSION"
gh run list --workflow build-client.yml --branch "$VERSION"
# Use the run ID from the preceding command.
gh run watch "$RUN_ID" --exit-status
```

Release tags are immutable. A tag builds one linux/amd64 backend for web and worker plus frontend and dashboard for every real client. GHCR images carry the semantic tag and the full peeled Git commit SHA. Record digests from the job summaries. After this workflow lands on the default branch, build a single client's web pair from an existing tag with:

```bash
gh workflow run build-client.yml --ref main -f client=captain-english -f version="$VERSION"
```

## Captain's first image-based deploy (requires its own window)

1. Confirm target architecture, disk space, client slug, HTTPS API origin, green release jobs and recorded digests. Authenticate the **workstation** for GHCR read access. Preserve the existing compose project name, ports, PostgreSQL/Redis images and volumes. Do not prune the old locally built images. Record each running service's image ID and tag a rollback copy if needed.
2. Make the verified private backup in [the deployment guide](TESTING_AND_DEPLOYMENT_GUIDE.md#4-deploy-procedure-existing-server). Keep the current compose, both env files, config, nginx, DB dump, media and previous commit. Transfer the tagged source/compose using the existing bundle process. Keep the live runtime config and media outside the images.
3. Import images before switching. On an authorized workstation with a Docker-enabled remote login:

```bash
set -euo pipefail
repo=ghcr.io/motazramadan8/edtech-platform-fullstack
images=("$repo-backend:$VERSION" "$repo-frontend-captain-english:$VERSION" "$repo-dashboard-captain-english:$VERSION")
for img in "${images[@]}"; do docker pull --platform linux/amd64 "$img"; docker inspect -f '{{.Id}} {{json .RepoDigests}}' "$img"; done
docker save "${images[@]}" | ssh "$DOCKER_HOST_ALIAS" docker load
```

   Captain uses an owner-operated root pane. Instead of granting Docker access to its SSH user, run `docker save "${images[@]}" | gzip > captain-images.tar.gz` on the workstation, copy the archive with scp, and run `docker load -i captain-images.tar.gz` inside the approved pane. Compare loaded image IDs and revision/version labels with the workstation. Image loading requires no server registry login. Keep the archive until verification completes.
4. Set PLATFORM_VERSION to the exact semantic tag in the compose .env and confirm CLIENT_SLUG=captain-english and the existing PUBLIC_API_URL. Preserve the mount paths and ownership. Run `docker compose -f docker-compose.prod.yml config --quiet`, verify its resolved image names with `config --images`, then run the existing one-off deploy check and migration plan. Stop on unexpected pending migrations. Keep production probes running through the switch.
5. Run `docker compose -f docker-compose.prod.yml up -d --no-build --pull never`. Verify container health, worker readiness, protected media, asset URLs, client-config flags, row/media counts, public health, and detailed health reporting the exact tag. Record downtime and backup path. Host nginx needs no image-release configuration change.
6. On failure, restore backed-up compose and runtime config, then reuse the retained old image IDs/tags and previous code. For later releases select the previous PLATFORM_VERSION. Run the same probes. Preserve the database. A database restore requires explicit approval.

Local development continues to use the build-based docker-compose.yml.
