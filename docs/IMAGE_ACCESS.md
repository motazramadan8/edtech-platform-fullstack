# How a client server gets its images

A server needs three images per release: the shared `edtech-backend` image and its own
`edtech-frontend-<slug>` and `edtech-dashboard-<slug>` (docs/RELEASES.md). `deploy.sh` works the same way
whichever source is used. It looks for the three images locally, and only if one is missing does it log in with
the token from stdin, pull, and log out. Options in order of preference:

## (a) Normal: the control plane's registry, one pull account per client

```
GitHub Actions ──push──> GHCR (ghcr.io/<owner>/edtech-*)            CI's own store; servers never see it
                           │ mirror (control plane, its own GHCR read token)
                           v
             control plane registry  registry.<cp-domain>/edtech/edtech-*
                           │ pull, per-client account, token sent at deploy time only
                           v
                     client server (deploy.sh)
```

- **Why not GHCR directly:** a GHCR token is a GitHub token and cannot be limited to some packages, so any token
  on a client server could pull every client's images. Client servers therefore **never** get GHCR credentials.
- **Mirror:** the control plane copies each stable release (a tag with `release.json`) from GHCR into its own
  registry, by digest (`release.json` → `images.*.ref`), and checks the digests after the copy.
- **One account per client:** account `<slug>` may **pull** only `edtech/edtech-backend`,
  `edtech/edtech-frontend-<slug>` and `edtech/edtech-dashboard-<slug>`, and may push nothing. That is why every
  client image has its own repository. Revoking one client's account blocks only that client.
- **Token at deploy time only:** the control plane sends a short-lived token on the SSH session's stdin:
  `ssh edtech-ops@<server> deploy vX.Y.Z <<< "$token"`. `deploy.sh` keeps it only in memory and in a throwaway
  `DOCKER_CONFIG` directory in RAM (`/dev/shm`). It runs `docker login --password-stdin`, pulls, then
  `docker logout`, removes that directory, and the EXIT trap logs out again whatever happens. The token is never
  stored on the server: not in `~/.docker/config.json`, `.env`, logs, argv or the environment
  (`scripts/server/tests/run.sh` checks all of these).
- **Server settings:** `.env`: `REGISTRY_HOST=registry.<cp-domain>/edtech`, optionally `REGISTRY_USER=<slug>`
  (default). The compose file uses `${REGISTRY_HOST}/edtech-...:${PLATFORM_VERSION}`.

Building the registry (auth, per-repository permissions, mirroring) is control plane work. This repo only
defines the image names, the per-client split and the server side of the contract.

## (b) Fallback: `docker save | ssh | docker load`

Use this until the control plane's registry exists, or when it is down. A human with the `deploy` user (and its
sudo password) copies the three images. Nothing is pulled on the server and no token is used:

```bash
V=v1.0.0; S=<client-slug>; R=<REGISTRY_HOST value on that server>
# on a machine that can pull them (e.g. logged in to GHCR):
docker pull "ghcr.io/<owner>/edtech-backend:$V" "ghcr.io/<owner>/edtech-frontend-$S:$V" "ghcr.io/<owner>/edtech-dashboard-$S:$V"
for i in edtech-backend "edtech-frontend-$S" "edtech-dashboard-$S"; do docker tag "ghcr.io/<owner>/$i:$V" "$R/$i:$V"; done
docker save "$R/edtech-backend:$V" "$R/edtech-frontend-$S:$V" "$R/edtech-dashboard-$S:$V" | gzip > "edtech-$S-$V.tar.gz"
sha256sum "edtech-$S-$V.tar.gz"
scp "edtech-$S-$V.tar.gz" deploy@<server>:/tmp/
# on the server, in the owner's root shell: compare the sha256, then
gunzip -c "/tmp/edtech-$S-$V.tar.gz" | docker load && rm "/tmp/edtech-$S-$V.tar.gz"
/usr/local/lib/edtech/deploy.sh "$V" < /dev/null     # finds the 3 images locally: no login, no token
```

The image names must match the server's `REGISTRY_HOST`, so the images are re-tagged before `docker save`. GHCR
credentials stay on the machine that pulls from GHCR, never on the client server. `deploy.sh` checks the image
labels (version, client, API origin) whatever the source. Before the first image-based deploy, a server can set
`REGISTRY_HOST=ghcr.io/<owner>` and use only this fallback: the names then match GHCR and no re-tagging is needed.
That still gives the server no GHCR credentials.
