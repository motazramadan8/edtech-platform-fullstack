#!/usr/bin/env bash
# Pull Docker Hub images through Google's public pull-through cache, mirror.gcr.io, and tag each one under its
# Docker Hub name. A later `docker run`, `docker save` or `docker build` (FROM, default builder) then finds it
# locally and never contacts Docker Hub. CI runners share Docker Hub's anonymous pull limit and its runner login,
# both of which fail intermittently ("toomanyrequests", "incorrect username or password").
# Needs no credentials. Falls back to Docker Hub, three tries, when the mirror does not answer or lacks the image.
#
#   scripts/hub-pull.sh postgres:17.2 koalaman/shellcheck-alpine:v0.10.0 ...
#
# An image that is already present locally is left as it is. HUB_MIRROR=<host> picks another mirror.
# Used by CI checks only. The release images (.github/workflows/_images.yml) still resolve their bases on Docker Hub.
set -uo pipefail

mirror=${HUB_MIRROR:-mirror.gcr.io}
rc=0
for image in "$@"; do
  case $image in
    */*/*|*@*|""|*.*/*|*:*/*|localhost/*) echo "hub-pull: not a Docker Hub name:tag: '$image'" >&2; rc=2; continue ;;
    */*) path=$image ;;
    *) path=library/$image ;;
  esac
  if docker image inspect "$image" > /dev/null 2>&1; then echo "present: $image"; continue; fi
  if docker pull -q "$mirror/$path" > /dev/null 2>&1 && docker tag "$mirror/$path" "$image"; then
    echo "mirror:  $image ($mirror/$path)"; continue
  fi
  ok=0
  for wait in 10 30 0; do
    if docker pull -q "$image" > /dev/null; then ok=1; break; fi
    [ "$wait" = 0 ] || sleep "$wait"
  done
  if [ $ok = 1 ]; then echo "hub:     $image (the mirror did not serve it)"; else echo "hub-pull: cannot pull $image" >&2; rc=1; fi
done
exit $rc
