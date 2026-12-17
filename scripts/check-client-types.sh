#!/usr/bin/env bash
# Type-check one app (frontend or dashboard) against EVERY client folder (blocking in CI).
#
#   scripts/check-client-types.sh <frontend|dashboard>
#
# tsconfig.app.json maps @client/* to ONE client folder, so `tsc` (and `npm run build` in the release images)
# only ever type-checks that client's Landing.tsx, brand.ts and i18n. This runs tsc once per clients/<slug>/
# folder with @client/* pointed at it. Files under clients/ live outside the app, so bare imports there
# (react, motion, ...) resolve from the app's node_modules, as Vite does at build time.
# Also fails when a folder under clients/ has no brand.ts: every client folder must be built and checked.
# Folders whose name starts with _ and hold no brand.ts (clients/_standard-landing/, shared code) are not clients;
# they are type-checked through every client that imports them.
set -euo pipefail

app=${1:?usage: check-client-types.sh <frontend|dashboard>}
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root/$app"

missing=0
for d in "$root"/clients/*/; do
  case "$(basename "$d")" in _*) [ -f "$d/brand.ts" ] || continue ;; esac
  if [ ! -f "$d/brand.ts" ]; then
    echo "::error::clients/$(basename "$d") has no brand.ts (every folder under clients/ must be a client)"
    missing=1
  fi
done
[ "$missing" -eq 0 ] || exit 1

tmp=node_modules/.tmp
mkdir -p "$tmp"
failed=""
for b in "$root"/clients/*/brand.ts; do
  c=$(basename "$(dirname "$b")")
  cfg="$tmp/tsconfig.client-$c.json"
  cat > "$cfg" <<EOF
{
  "extends": "../../tsconfig.app.json",
  "compilerOptions": {
    "tsBuildInfoFile": "./client-$c.tsbuildinfo",
    "paths": {
      "@/*": ["./src/*"],
      "@client/*": ["../clients/$c/*"],
      "*": ["./node_modules/@types/*", "./node_modules/*"]
    }
  }
}
EOF
  if npx tsc -p "$cfg" --noEmit; then
    echo "✓ $app type-checks with clients/$c"
  else
    echo "::error::$app does not type-check with clients/$c"
    failed="$failed $c"
  fi
done
[ -z "$failed" ] || { echo "type errors with:$failed" >&2; exit 1; }
