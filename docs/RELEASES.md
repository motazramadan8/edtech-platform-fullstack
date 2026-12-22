# Releases and images

How code becomes a versioned, deployable release (Epic E). Decision 2026-12-01: Claude Code's job ends when
a change is merged and tagged; GitHub Actions builds and publishes images on a tag and never touches a server;
only the control plane deploys (with `scripts/server/deploy.sh`, Epic E2).

## Versions

Semantic version tags `vX.Y.Z` on `main`. A release is a tag, never a branch.

| Part | Raise it when |
| --- | --- |
| `X` major | a release needs a manual step on servers (new required env key, an `incompatible` migration, a compose/server contract change) |
| `Y` minor | new features (behind flags), additive migrations |
| `Z` patch | fixes only, no migration |

Pre-release tags `vX.Y.Z-<pre>` (e.g. `v0.0.0-test.1`) exist only to test the pipeline: they build and publish
like a release, but their GitHub release is marked pre-release and `deploy.sh` accepts only `vX.Y.Z`.

**First version: `v1.0.0`.** Captain English has run this code in production with real students since
November 2026, and Epic E adds the last pieces that make a release well-defined: images, a version, a
changelog, a deploy contract and a migration policy. `0.x` would say "not yet in production use", which is no
longer true. Every later release is compared against `v1.0.0` (changelog, migrations, rollback).

## What a release contains

| Image | One per | Built from |
| --- | --- | --- |
| `ghcr.io/<owner>/edtech-backend` | release (every client runs the same backend) | `docker/backend/Dockerfile.prod` |
| `ghcr.io/<owner>/edtech-frontend-<slug>` | client folder | `docker/frontend/Dockerfile.prod`, `VITE_CLIENT=<slug>` |
| `ghcr.io/<owner>/edtech-dashboard-<slug>` | client folder | `docker/dashboard/Dockerfile.prod`, `VITE_CLIENT=<slug>` |

- Tags: the version (`v1.0.0`) and the full git sha. Never `latest` (CI fails on it, `scripts/check-workflows.py`).
- linux/amd64. Labels: `org.opencontainers.image.version`, `.revision` (git sha), `.source`; frontends also
  `io.edtech.client` and `io.edtech.api-origin`.
- The version is baked in: backend `/app/RELEASE_VERSION` (what the detailed `GET /api/health/` reports, read
  before any env value, `backend/project/release.py`); frontends `/etc/edtech/RELEASE_VERSION`, outside the web
  root, so the served files are exactly the Vite build output.
- One repository per client image, so a registry can give each client a pull account limited to the shared
  backend image and its own two images (docs/IMAGE_ACCESS.md, Epic E2).

**Client list.** Always the `clients/` folder: every folder with a `brand.ts` except `_template`. Workflows and
core files never name a client (`scripts/check-workflows.py`). A client's images need its API origin, which
both SPAs bake in at build time, so it lives in the client folder: `clients/<slug>/build.json`
`{"apiOrigin": "https://api.<domain>"}`. A client with `"apiOrigin": null` (no server yet) is skipped and listed
under `skipped_clients` in `release.json`. Set its origin, then run **build-client** for the release it should start on.
The same file has `"errorReportingDsn"` (default `null`): browser error reporting for that client's two web images,
passed as the `VITE_SENTRY_DSN` build argument only when set (docs/ERROR_MONITORING.md).

**Every client builds on every PR.** `client-images.yml` builds both web images of every client folder from
`Dockerfile.prod` on each pull request, build only (no registry login, nothing pushed). A client with
`"apiOrigin": null` is built there with the reserved origin `https://api.invalid` (RFC 6761, never resolves) and
shown as "no apiOrigin yet"; that origin exists only in the check and never in a plan or `release.json`, so the
client stays under `skipped_clients` until its real origin is in `build.json`. About 2 minutes per image on a cold
cache, the images in parallel (one runner each), so the workflow takes about 2 minutes and runs alongside CI.

**No secrets in images.** `client-config.json`, `.env`, `.env.prod` and keys stay on the server; `.dockerignore`
excludes them and `scripts/check-image.py` checks every built image before it is pushed: every layer (also files
a later layer deleted), the environment variable names, the labels and the build history. It fails on `.env*`
files, `client-config.json`, SSH/TLS private keys, token patterns (GitHub, AWS, Slack, Google), secret-named env
vars with a value, and secret-named build arguments.

**Client isolation on the images.** Each frontend/dashboard image's web root is copied out and checked with
`scripts/check-client-isolation.mjs` (no other client's files or names), the same check CI runs on builds.

## Pipeline (`.github/workflows/`)

| Workflow | Trigger | Does |
| --- | --- | --- |
| `ci.yml` | push to main, PRs, called by `release.yml` | tests, builds, client isolation, release guards (no server access in workflows, no client names in core release files, no `latest`, migration policy on PRs) |
| `release.yml` | push of a tag `v*` | 1. the full `ci.yml` on the tag; 2. `_images.yml`: plan, then per image build, check identity, check secrets, check isolation, smoke test, push version + sha tags; 3. `brand-preview`: the wizard's preview tarball, then `manifest`: `release.json`; 4. `sign` (environment `release`, owner approval; only when the tag has `scripts/server/release-signing.pub`): `release.json.sig`; 5. publish: GitHub release with `release.json`, the brand preview tarball (checked against `release.json`) (+ `release.json.sig`) |
| `build-client.yml` | manual (`client`, `version`) | one client's two images for an existing release, then its entry in that release's `release.json`, signed again like `release.yml` (`release.json.sig` replaced) |
| `_images.yml` | reusable | the image jobs above |
| `client-images.yml` | PRs, manual | build check: the frontend + dashboard image of every client folder (`release.py check`), with the release image checks (identity, secrets, isolation, smoke test); never pushed |

No workflow has SSH, server addresses, deploy jobs or any secret except the built-in `GITHUB_TOKEN`, and the release
signing key below, only in a `sign` job of the `release` environment without write permissions
(`scripts/check-workflows.py` enforces both).

**Stable release** = a tag on `main` whose `release.yml` run is green: the GitHub release (not marked
pre-release) and its `release.json` asset are created in the last job, only after CI passed and every planned
image was pushed. A failed run leaves the tag without a release. The control plane lists only releases that
have a `release.json`, so a failed tag is never offered for deploy. Some images of a failed run may already be in GHCR; they belong to no
release and the next run of the same tag overwrites them.

## `release.json` (GitHub release asset, schema 1)

```json
{
  "schema": 1,
  "version": "v1.0.0",
  "stable": true,
  "git_sha": "<40 hex>",
  "previous_version": null,
  "date": "<commit date, ISO 8601>",
  "images": {
    "backend": {"app": "backend", "client": null, "image": "ghcr.io/<owner>/edtech-backend",
                "tags": ["v1.0.0", "<sha>"], "digest": "sha256:...", "ref": "<image>@sha256:...", "size_bytes": 0},
    "clients": {"<slug>": {"frontend": {"...": "..."}, "dashboard": {"...": "..."}}}
  },
  "skipped_clients": [{"client": "<slug>", "reason": "..."}],
  "server_scripts": {"scripts/server/deploy.sh": "<sha256 hex>", "scripts/server/edtech-ops-setup.sh": "<sha256 hex>", "...": "every file directly in scripts/server/ at git_sha"},
  "server_files": [{"path": "docker-compose.prod.yml", "sha256": "<sha256 hex>", "mode": "0644", "dest": "compose"}, "...one per fixed role"],
  "migrations": [{"name": "app.0001_x", "source": "project", "path": "...",
                  "policy": "safe|compatible|incompatible|unreviewed", "operations": [], "reason": ""},
                 {"name": "auth.0013_x", "source": "third-party", "policy": "needs-review", "operations": [], "reason": "..."}],
  "migration_inventory": ["contenttypes.0001_initial", "...every migration the backend image ships, in order"],
  "changes": [{"sha": "abc1234", "pr": 18, "title": "..."}],
  "changelog_markdown": "## v1.0.0 (...)\n...",
  "artifacts": {"brand_preview": {"file": "brand-preview-v1.0.0.tar.gz", "sha256": "<64 hex>", "size": 181105}}
}
```

Deploy by digest (`ref`) when possible: a tag can be re-pushed, a digest cannot change.

`server_scripts` pins the server scripts of the release: `edtech-ops-setup.sh` and the files it installs, plus
`release-signing.pub` when committed. A caller that installs them from the tag (the control panel's "prepare a new
server", EDTECH_OPS.md "Unattended runs") checks every file against this list, which the release signature covers,
before running anything. Releases before v1.3.0 have no `server_scripts`; a caller refuses them for that action.

`server_files` (v1.3.1 on; R15, the control panel's Prepare stages) pins the other files a server needs, each under a
fixed role that the server scripts map to a fixed path: no free paths. The table is `SERVER_FILES` in
`scripts/release.py`; the manifest fails if one is missing at the tag:

| `dest` | `path` | `mode` |
| --- | --- | --- |
| `compose` | `docker-compose.prod.yml` | 0644 |
| `backup` | `deploy/backup.sh` | 0755 |
| `offsite_backup` | `deploy/offsite-restic.sh` | 0755 |
| `restore` | `deploy/restore.sh` | 0755 |
| `client_config_example` | `deploy/client-config.example.json` | 0644 |
| `nginx_site_frontend` / `nginx_site_dashboard` / `nginx_site_api` | `deploy/nginx/{frontend,dashboard,api}.conf` | 0644 |
| `nginx_rate_limit` | `deploy/nginx/rate-limit.conf` | 0644 |
| `nginx_default_deny` | `deploy/nginx/00-default-deny.conf` | 0644 |

A caller that installs them from the tag checks each file against this list, which the release signature covers.
Releases before v1.3.1 have no `server_files`; a caller refuses them for the stages that need them.

`artifacts` lists the other files published beside `release.json`, each pinned by name, size and sha256 so the
release signature covers them. Today there is one: `brand_preview`, the control panel wizard's preview bundle
(`scripts/build-brand-preview.mjs`; the panel contract is W-1b v1). The `brand-preview` job builds it from the tag
(`npm ci`, no dependency cache, no token in its environment; npm and Vite never run in the job that writes
`release.json`, `scripts/check-workflows.py` enforces that), `release.py manifest --brand-preview` measures the tarball itself (it must be named
`brand-preview-<version>.tar.gz`, 1 byte to 15 MB), and `publish` runs `release.py verify-artifacts` before uploading
it, so a tarball that changed between jobs stops the release. The panel downloads it with `release.json`, checks
size and sha256 against the signed `release.json`, and applies its own unpack limits (40 MB, 400 files, regular
files and dirs only). `build-client.yml` keeps `artifacts` unchanged when it merges a client. A release without
`artifacts.brand_preview` (older than this) simply has no preview in the wizard. `artifacts` is top level on purpose:
`images` holds container references only.

## Signed `release.json` (P10)

Each published `release.json` gets a detached SSH signature, the release asset **`release.json.sig`**, made with the
release key so a server can check, on its own, that a release is genuine (control plane SECURITY_AND_PERMISSIONS.md
§4.4, option B). The names are fixed:

| Thing | Value |
| --- | --- |
| Key | OpenSSH Ed25519, `ssh-keygen -Y sign` / `-Y verify` |
| Namespace / signer identity | `edtech-release-v1` / `edtech-release` |
| Private key | GitHub environment **`release`** (the owner is its required reviewer), secret **`RELEASE_SIGNING_KEY`** |
| Public key | `scripts/server/release-signing.pub` (one line); on servers `/etc/edtech/release_signers` (allowed_signers, root 0644, written by `edtech-ops-setup.sh`) |
| Committed key | 17 Dec 2026, made by the owner off any Claude machine: `SHA256:99VLpFrlPMBVZBIlXf/UnlPQ6bHCm9Ef8b+ueczrxJM` (`ssh-keygen -lf scripts/server/release-signing.pub`) |

- **Signing.** `release.yml` builds `release.json` in the `manifest` job, then the `sign` job (environment `release`,
  `contents: read`, checkout without credentials) runs `scripts/release_sign.py sign`: it checks the manifest is
  schema 1 for the tag and that the secret's key matches the committed public key, writes the key to a 0600 file in a
  0700 temporary folder, signs, removes the key whatever happens, and verifies the signature the way a server does.
  `publish` verifies it again and uploads `release.json` and `release.json.sig` together. `build-client.yml` re-signs
  the merged `release.json` the same way and replaces both assets.
- **Approval.** The `release` environment's required reviewer approves the `sign` job of each release and each
  build-client run.
- **Fail closed.** With the public key committed, a missing or wrong secret fails `sign` and nothing is published.
- **Transition.** Until `scripts/server/release-signing.pub` is committed, the `sign` job is skipped (a workflow
  warning) and `release.json` is published unsigned, as before. Servers without a pinned key accept that with a
  WARNING (`"release_signature":"not_pinned"`); once setup pinned a key, they refuse unsigned releases.
- **Deploy.** The control plane passes `release.json` and `release.json.sig` byte for byte on deploy.sh's stdin after
  the registry token (docs/DEPLOY_SCRIPT.md "Stdin"); deploy.sh verifies the signature, the version and its client,
  and pulls the images by the listed digests. It also refuses any version older than the running one (P5), so an
  older signed file cannot be replayed.
- **build-client verifies before it re-signs.** With the key committed at the tag, `build-client.yml` downloads the
  published `release.json.sig` too and `release.py merge-client --signature … --public-key …` verifies the existing
  `release.json` first; a missing or bad signature stops the run, so a tampered asset is never re-signed.
- **Same-version replay (accepted).** A server accepts any validly signed `release.json` of the version it is asked
  for, including one a later build-client run superseded (owner decision: a same-version re-deploy is allowed). The
  future fix is a signed monotonic field (a sequence number or `signed_at`) that deploy.sh records per version.
- **Pinned servers need the registry:** the `docker load` fallback has no registry digest to check.
- **Rotation / leak.** the owner's one-time key procedure (kept outside this repo): a new key, a new `release-signing.pub` in a PR, setup
  re-run on every server. Deleting the secret stops all new signing at once.
- **Check by hand:** `python3 scripts/release_sign.py verify --manifest release.json --signature release.json.sig
  --public-key scripts/server/release-signing.pub`.

## Cutting a release (exact commands)

From an up-to-date `main`, with every PR for the release merged and CI green on `main`:

```bash
git switch main && git pull --ff-only
PREV=$(python3 scripts/changelog.py --previous-of v1.1.0)        # "-" for the first release
git switch -c release/v1.1.0
python3 scripts/changelog.py "$PREV" HEAD --version v1.1.0 --write CHANGELOG.md
git add CHANGELOG.md && git commit -m "release: v1.1.0"
git push -u origin release/v1.1.0 && gh pr create --fill          # review the changelog, CI green
gh pr merge <n> --merge                                          # owner approves
git switch main && git pull --ff-only
git tag -a v1.1.0 -m v1.1.0 && git push origin v1.1.0            # starts release.yml
gh run watch "$(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh release view v1.1.0                                           # exists only when everything passed
```

When the section has **Newly gated modules**, the release switches those modules off on every server whose
flags file does not enable them. Before deploying it to a server that uses one, install a signed flags file that
enables it (`deploy.sh` refuses the release otherwise: `features_gate`, docs/FEATURE_ENTITLEMENTS.md).

### Screenshot proof for existing clients (flags off)

Existing clients run with `ui_v2` off, and with `staff_ui_v2` off until the release that turns it on by default (the one after v1.3.1: its notes must say so). Every CI run (PRs, main, release tags) attaches the
current screens shot with both flags off as the `ui-shots-student-v1` and `ui-shots-dashboard-v1` artifacts,
kept 90 days (`scripts/ui-shots/README.md`, "Flags-off shots"). Before merging the release PR, compare them with
the previous release's and attach the result to the release PR:

```bash
PREV=v1.0.0                                                       # the previous release tag
OLD=$(gh run list --workflow release.yml --branch "$PREV" --status success --limit 1 --json databaseId --jq '.[0].databaseId')
NEW=$(gh run list --workflow ci.yml --branch release/v1.1.0 --status success --limit 1 --json databaseId --jq '.[0].databaseId')
D=$(mktemp -d)
for app in student dashboard; do
  gh run download "$OLD" -n "ui-shots-$app-v1" -D "$D/old/$app"
  gh run download "$NEW" -n "ui-shots-$app-v1" -D "$D/new/$app"
done
node scripts/ui-shots/compare.mjs "$D/old" "$D/new" --out "$D/compare.md" --diff "$D/diff"
gh pr comment <n> --body-file "$D/compare.md"                     # the release PR
```

Then look at every changed shot (`$D/diff` marks the changed pixels in red; the pairs are in `$D/old` and
`$D/new`) and say in the release PR which change is intended (with the PR that made it). Any change to a current
screen that no PR in the changelog explains blocks the release. "Added" and "removed" list screens added to or
removed from `SCREENS_V1`, not app changes.

- `$NEW` must be the CI run on the release PR's head (`gh pr checks <n>` green): the tag is cut from that
  content.
- If the previous release's artifacts have expired (more than 90 days, GitHub's maximum for a public repository)
  or that tag predates this job, shoot it again on the tag: `gh workflow run ci.yml --ref "$PREV"` (only for a tag
  whose `ci.yml` has the flags-off job), then use that run as `$OLD`. The runner pins the clock and the fixtures,
  so a later run of the same tag gives the same shots.
- The result is only as good as the fixtures: a fixture or runner change between the two releases (in
  `scripts/ui-shots/`) also shows as changed screens; say so in the PR when it is the reason.

`release.yml` fails if a stable tag has no `## vX.Y.Z (` section in `CHANGELOG.md`. The changelog section in the
release notes and `release.json` is regenerated from the tags themselves, so it also covers the release PR.

Build one client for an existing release (new client, or its `build.json` changed):

```bash
gh workflow run build-client.yml -f client=<slug> -f version=v1.1.0
```

Never move or delete a published release tag. A broken release is fixed by the next patch release.
