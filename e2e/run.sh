#!/usr/bin/env bash
# End-to-end smoke (docs: e2e/README.md): one throwaway local stack, then e2e/smoke.spec.ts in Chrome.
#   register -> approve -> buy (manual payment) -> HLS lecture -> in-video question -> exam -> parent sees the result
# Everything lives in E2E_WORK (a new temp folder by default): SQLite, media, a throwaway feature-signing key.
# Needs: the backend's Python deps (PYTHON, default python3), Node 22.18+, Chrome (CHROME_PATH or the default
# channel), ffmpeg + ffprobe. Never touches a server; the signing key is generated here and thrown away.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=${E2E_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/edtech-e2e.XXXXXX")}
PY=${PYTHON:-python3}
API_PORT=${E2E_API_PORT:-8231} WEB_PORT=${E2E_WEB_PORT:-4231}
CLIENT=${E2E_CLIENT:-captain-english}
mkdir -p "$WORK"
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
say() { printf '\n== %s (%ss)\n' "$1" "$SECONDS"; }

export DEBUG=True ALLOWED_HOSTS=127.0.0.1,localhost SECRET_KEY="e2e-$(openssl rand -hex 24)"
export DB_ENGINE=django.db.backends.sqlite3 DB_NAME="$WORK/db.sqlite3" MEDIA_ROOT="$WORK/media"
export DEMO_PASSWORD_FILE="$WORK/demo-password" CELERY_BROKER_URL= REDIS_URL= PYTHONDONTWRITEBYTECODE=1

cd "$ROOT/backend"
say "database"
"$PY" manage.py migrate --noinput -v0

say "features: a throwaway dev key signs every released feature"
"$PY" manage.py features_dev keygen --out-dir "$WORK/keys" > /dev/null
pub=$(tr -d '[:space:]' < "$WORK/keys/features-dev-ed25519.pub")
[ -n "$pub" ] || { echo "features_dev keygen wrote no public key"; exit 1; }
released=$("$PY" -c 'import django,os;os.environ.setdefault("DJANGO_SETTINGS_MODULE","project.settings");django.setup()
from core.features import CATALOG
print(",".join(k for k, f in CATALOG.items() if getattr(f, "released", False)))')
"$PY" manage.py features_dev sign --key "$WORK/keys/features-dev-ed25519.pem" --version 1 --enable "$released" \
  --ttl 7200 --out "$WORK/features.json" > /dev/null
export FEATURES_FILE_PATH="$WORK/features.json" FEATURES_PUBLIC_KEY="$pub"
echo "on: $released"

say "seed: staff accounts (seed_demo, 14 days) and the e2e course (seed_e2e, HLS lecture)"
"$PY" manage.py seed_demo --days 14 > /dev/null
ffmpeg -v error -f lavfi -i testsrc=duration=12:size=640x360:rate=25 -f lavfi -i sine=frequency=440:duration=12 \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -y "$WORK/clip.mp4"
"$PY" manage.py seed_e2e --video "$WORK/clip.mp4" | tail -n 1 > "$WORK/seed.json"
"$PY" -c 'import json,sys;json.load(open(sys.argv[1]))' "$WORK/seed.json" || { echo "seed_e2e printed no JSON line"; exit 1; }
cat "$WORK/seed.json"

say "backend on 127.0.0.1:$API_PORT"
"$PY" manage.py runserver "127.0.0.1:$API_PORT" --noreload > "$WORK/backend.log" 2>&1 & PIDS+=($!)

say "student app ($CLIENT) built against it"
cd "$ROOT/frontend"
VITE_CLIENT="$CLIENT" VITE_API_URL="http://127.0.0.1:$API_PORT" npx vite build --outDir "$WORK/web" --emptyOutDir \
  > "$WORK/build.log" 2>&1 || { tail -n 40 "$WORK/build.log"; exit 1; }
VITE_CLIENT="$CLIENT" npx vite preview --outDir "$WORK/web" --host 127.0.0.1 --port "$WEB_PORT" --strictPort \
  > "$WORK/web.log" 2>&1 & PIDS+=($!)

for url in "http://127.0.0.1:$API_PORT/api/health/" "http://127.0.0.1:$WEB_PORT/"; do
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "$url" && break; sleep 1; done
  curl -fsS -o /dev/null "$url" || { echo "not up: $url"; tail -n 40 "$WORK/backend.log"; exit 1; }
done

say "smoke (Playwright)"
cd "$ROOT/e2e"
E2E_WEB="http://127.0.0.1:$WEB_PORT" E2E_API="http://127.0.0.1:$API_PORT" E2E_SEED="$WORK/seed.json" \
  E2E_ARTIFACTS="${E2E_ARTIFACTS:-$WORK/artifacts}" npx playwright test "$@"
say "done"
