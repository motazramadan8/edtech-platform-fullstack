#!/usr/bin/env bash
# Tests for scripts/server (deploy.sh, edtech-ops-setup.sh, edtech-ops-dispatch, report-token-install.sh,
# features-install.sh, panel-endpoints.sh, purge-demo.sh over SSH; their own cases: tests/panel-endpoints.sh,
# tests/purge-demo.sh, tests/set-stage.sh, tests/video-install.sh, tests/env-seal.sh) in
# throwaway containers.
#
#   scripts/server/tests/run.sh            needs Docker (privileged containers); about 35 minutes
#
# Builds this checkout's release images (backend + one client's frontend/dashboard, the first client folder
# with an apiOrigin in clients/<slug>/build.json) plus derived test versions:
#   v1.0.0, v1.0.1, v1.0.4  good releases (v1.0.4 is loaded with `docker load`, never pushed: fallback path)
#   v1.0.2                  health check fails after the switch  -> automatic rollback expected
#   v1.0.3                  adds an unreviewed migration (RunSQL) -> gate aborts before the switch expected
#   v1.0.5, v1.0.6, v1.0.7  the catalog gates `exams` (from v1.0.5, v1.0.5, v1.0.7): the deploy features guards
#   v1.1.0, v1.1.2          good releases for the signed release.json tests (P10) and the downgrade guard (P5)
#   v1.1.1                  health check fails after the switch (a signed release rolls back as before)
#   v1.1.2r1, v1.1.2r2      frontend/dashboard of v1.1.2 rebuilt (same version label, new digests; r2's frontend fails
#                           its health check): the same-version image update (GAP 8b)
# Signed releases use throwaway Ed25519 keys made in this run's work directory (never the real release key).
# Starts an Ubuntu 24.04 "server" container with its own Docker daemon, sshd (with a `Match User deploy`
# block at the end, like the live server), sudo and syslog; a registry with password auth inside it plays the control plane
# registry. Then: edtech-ops-setup.sh (twice: idempotent), and every deploy goes through SSH as edtech-ops,
# exactly like the control plane: `ssh edtech-ops@server deploy vX.Y.Z` with the registry token on stdin.
# The token is random per run and only ever sent on stdin; the harness checks it never appears in the
# server's process list, process environments, files, image history, container config or deploy output.
# Interruptions: hook-docker.sh stops a deploy at one point (migrate, right after up -d, the health wait, the
# rollback) by dropping the SSH session or sending a signal; stack-state.sh prints and checks the state left.
# Everything is removed at the end (KEEP=1 keeps the server container for inspection).
set -uo pipefail
ROOT=${ROOT:-$(cd "$(dirname "$0")/../../.." && pwd)}   # ROOT=<checkout> lets a copy of this script run
HERE=$ROOT/scripts/server/tests
WORK=$(mktemp -d "${TMPDIR:-/tmp}/edtech-server-tests.XXXXXX")
SRV=edtech-server-test
VOL=edtech-server-test-docker
PORT=${SSH_PORT:-22422}
REG=localhost:5000/edtech
APP=/opt/testapp
LOG=$WORK/run.log
RESULTS=()

say() { printf '\n== %s\n' "$*" | tee -a "$LOG"; }
pass() { RESULTS+=("PASS  $1"); echo "PASS  $1" | tee -a "$LOG"; }
fail() { RESULTS+=("FAIL  $1"); echo "FAIL  $1" | tee -a "$LOG"; }
exec 3>&1   # the console, for diagnostics printed from inside expect (which sends output to $LOG)
expect() { local name=$1; shift; if "$@" >> "$LOG" 2>&1; then pass "$name"; else fail "$name"; fi; }
sx() { docker exec "$SRV" bash -c "$1"; }
SSH_OPTS=(-i "$WORK/cp_key" -p "$PORT" -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null
          -o LogLevel=ERROR -o ConnectTimeout=10)
ops() { ssh "${SSH_OPTS[@]}" edtech-ops@127.0.0.1 "$@"; }
deploy_rc() {  # deploy_rc <name> <ssh command> [token|none] : runs a deploy over SSH, saves output, prints rc
  local name=$1 cmd=$2 tok=${3:-none} rc
  if [ "$tok" = none ]; then ops "$cmd" < /dev/null > "$WORK/$name.jsonl" 2> "$WORK/$name.err"; rc=$?
  else printf '%s\n' "$TOKEN" | ops "$cmd" > "$WORK/$name.jsonl" 2> "$WORK/$name.err"; rc=$?; fi
  { echo "--- $name ($cmd) rc=$rc"; cat "$WORK/$name.jsonl" "$WORK/$name.err"; } >> "$LOG"
  echo "$rc"
}
result_is() {  # result_is <jsonl> <exit code> <dry_run true|false> <previous|-> <fresh true|false> : the last line is the
  python3 - "$@" <<'PY'   # result with these values ("-": previous not checked)
import json, sys
f, code, dry, prev, fresh = sys.argv[1:]
r = [json.loads(l) for l in open(f) if l.strip()][-1]
assert r['step'] == 'result' and r['exit_code'] == int(code) and r['dry_run'] == (dry == 'true'), r
assert prev == '-' or r['previous'] == prev, r
assert r['fresh'] is (fresh == 'true'), r
PY
}
root_rc() {  # root_rc <name> <deploy.sh arguments> [stdin file] : deploy.sh from the ROOT SHELL (no sudo), output saved, prints rc
  local name=$1 args=$2 in=${3:-/dev/null} rc
  docker exec -i "$SRV" bash -c "/usr/local/lib/edtech/deploy.sh $args" < "$in" > "$WORK/$name.jsonl" 2> "$WORK/$name.err"; rc=$?
  { echo "--- $name (root shell: deploy.sh $args) rc=$rc"; cat "$WORK/$name.jsonl" "$WORK/$name.err"; } >> "$LOG"
  echo "$rc"
}
deploy_in() {  # deploy_in <name> <ssh command> <stdin file> : like deploy_rc, stdin from a file (a framed signed release)
  local rc
  ops "$2" < "$3" > "$WORK/$1.jsonl" 2> "$WORK/$1.err"; rc=$?
  { echo "--- $1 ($2 < $(basename "$3")) rc=$rc"; cat "$WORK/$1.jsonl" "$WORK/$1.err"; } >> "$LOG"
  echo "$rc"
}
cleanup() {
  if [ "${KEEP:-0}" != 1 ]; then docker rm -f "$SRV" > /dev/null 2>&1; docker volume rm -f "$VOL" > /dev/null 2>&1; fi
  for v in v1.0.0 v1.0.1 v1.0.2 v1.0.3 v1.0.4 v1.0.5 v1.0.6 v1.0.7 v1.1.0 v1.1.1 v1.1.2; do
    docker rmi -f "$REG/edtech-backend:$v" "$REG/edtech-frontend-$C:$v" "$REG/edtech-dashboard-$C:$v" > /dev/null 2>&1
  done
  docker rmi -f edtech-server-test-image > /dev/null 2>&1
}
trap cleanup EXIT

# ── client from clients/ (this harness names none) ──────────────────────────────────────────────────────────
read -r C API < <(python3 - "$ROOT" <<'PY'
import json, sys
from pathlib import Path
for p in sorted(Path(sys.argv[1], 'clients').glob('*/build.json')):
    o = json.loads(p.read_text()).get('apiOrigin')
    if o and not p.parent.name.startswith('_'):
        print(p.parent.name, o); break
PY
)
[ -n "${C:-}" ] || { echo "no client folder with an apiOrigin"; exit 1; }
TOKEN=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 40)
printf '%s\n' "$TOKEN" > "$WORK/token.in"   # stdin for root-shell runs (never a .jsonl/.err file: those are checked for it)
SHA=$(git -C "$ROOT" rev-parse HEAD)
echo "work dir: $WORK  client: $C  api: $API" | tee "$LOG"

# ── images ───────────────────────────────────────────────────────────────────────────────────────────────────
build_image() {  # build_image <name> <docker build args...> : full build log kept; printed when the build fails
  local name=$1; shift
  if docker build --progress=plain "$@" > "$WORK/build-$name.log" 2>&1; then return 0; fi
  echo "image build failed ($name); last 200 lines of its log ($WORK/build-$name.log):" | tee -a "$LOG"
  tail -n 200 "$WORK/build-$name.log" | tee -a "$LOG"
  return 1
}
# The Dockerfiles' Docker Hub bases, through the mirror (scripts/hub-pull.sh), so the builds below find them locally.
BASES=$(awk 'toupper($1) == "FROM" && $2 ~ /:/ { print $2 }' "$ROOT"/docker/*/Dockerfile.prod "$HERE/Dockerfile.server" | sort -u)
# shellcheck disable=SC2086  # one name:tag per word
"$ROOT/scripts/hub-pull.sh" $BASES >> "$LOG" || exit 1
say "build release images v1.0.0 and derived test versions"
build_image backend -f "$ROOT/docker/backend/Dockerfile.prod" --build-arg PLATFORM_VERSION=v1.0.0 --build-arg GIT_SHA="$SHA" \
  -t "$REG/edtech-backend:v1.0.0" "$ROOT" || exit 1
for app in frontend dashboard; do
  build_image "$app" -f "$ROOT/docker/$app/Dockerfile.prod" --build-arg PLATFORM_VERSION=v1.0.0 --build-arg GIT_SHA="$SHA" \
    --build-arg VITE_CLIENT="$C" --build-arg VITE_API_URL="$API" -t "$REG/edtech-$app-$C:v1.0.0" "$ROOT" || exit 1
done
# The test releases v1.0.x model releases from before any module was gated: the checkout's catalog gates modules
# from v1.3.0 (flags PRs 5-7), which would record features_floor v1.3.0 after the first deploy and refuse every
# later v1.0.x. Clear gated_since in the base image; v1.0.5-v1.0.7 gate exams themselves (gate_exams below).
UNGATE="echo 'import dataclasses as _dc; CATALOG.update({_k: _dc.replace(_f, gated_since=\"\") for _k, _f in CATALOG.items()})' >> /app/core/features.py"
printf 'FROM %s\nUSER root\nRUN %s\nUSER app\n' "$REG/edtech-backend:v1.0.0" "$UNGATE" \
  | build_image backend-v1.0.0-ungated -t "$REG/edtech-backend:v1.0.0" - || exit 1
MIGRATION=$(printf '%s\n' 'from django.db import migrations' '' 'class Migration(migrations.Migration):' \
  "    dependencies = [('core', '0001_demorecord')]" "    operations = [migrations.RunSQL('SELECT 1', migrations.RunSQL.noop)]" | base64 | tr -d '\n')
derive() {  # derive <version> <extra backend RUN, may be empty>
  local v=$1 extra=$2
  printf 'FROM %s\nUSER root\nRUN printf "%%s\\n" %s > /app/RELEASE_VERSION%s\nUSER app\nLABEL org.opencontainers.image.version=%s\n' \
    "$REG/edtech-backend:v1.0.0" "$v" "${extra:+ && $extra}" "$v" | build_image "backend-$v" -t "$REG/edtech-backend:$v" - || exit 1
  for app in frontend dashboard; do
    printf 'FROM %s\nRUN printf "%%s\\n" %s > /etc/edtech/RELEASE_VERSION\nLABEL org.opencontainers.image.version=%s\n' \
      "$REG/edtech-$app-$C:v1.0.0" "$v" "$v" | build_image "$app-$v" -t "$REG/edtech-$app-$C:$v" - || exit 1
  done
}
derive v1.0.1 ""
derive v1.0.2 "echo 'import sys; sys.exit(\"broken release (test)\")' > /app/healthcheck.py"
# v1.0.3 also stands for a release from before settings.contact: its own check of client-config.json does not know the block.
derive v1.0.3 "echo $MIGRATION | base64 -d > /app/core/migrations/0002_gate_test.py && sed -i \"s/{'payment', 'contact'}/{'payment'}/\" /app/core/client_config.py && ! grep -q \"{'payment', 'contact'}\" /app/core/client_config.py"
derive v1.0.4 ""
gate_exams() { echo "echo 'import dataclasses as _dc; CATALOG[\"exams\"] = _dc.replace(CATALOG[\"exams\"], gated_since=\"$1\")' >> /app/core/features.py"; }
derive v1.0.5 "$(gate_exams v1.0.5)"
derive v1.0.6 "$(gate_exams v1.0.5)"
derive v1.0.7 "$(gate_exams v1.0.7)"
derive v1.1.0 ""
derive v1.1.1 "echo 'import sys; sys.exit(\"broken release (test)\")' > /app/healthcheck.py"
derive v1.1.2 ""
rebuild() {  # rebuild <tag> [frontend extra RUN] : v1.1.2's frontend and dashboard rebuilt, version label unchanged
  local app extra
  for app in frontend dashboard; do
    extra="echo $1 > /etc/edtech/REBUILD"; [ "$app" = frontend ] && [ -n "${2:-}" ] && extra="$extra && $2"
    printf 'FROM %s\nRUN %s\n' "$REG/edtech-$app-$C:v1.1.2" "$extra" | build_image "$app-$1" -t "$REG/edtech-$app-$C:$1" - || exit 1
  done
}
rebuild v1.1.2r1
rebuild v1.1.2r2 "rm -rf /usr/share/nginx/html/*"
"$ROOT/scripts/hub-pull.sh" postgres:17.2 redis:7.4-alpine registry:2 httpd:2.4-alpine >> "$LOG" || exit 1

# ── server ───────────────────────────────────────────────────────────────────────────────────────────────────
say "start the throwaway server"
build_image server -t edtech-server-test-image "$HERE" -f "$HERE/Dockerfile.server" || exit 1
docker rm -f "$SRV" > /dev/null 2>&1; docker volume rm -f "$VOL" > /dev/null 2>&1
docker run -d --privileged --name "$SRV" -p "127.0.0.1:$PORT:22" -v "$VOL:/var/lib/docker" edtech-server-test-image > /dev/null
for _ in $(seq 1 90); do docker logs "$SRV" 2>&1 | grep -q "server ready" && break; sleep 1; done
# shellcheck disable=SC2046  # one word per image name, on purpose
docker save postgres:17.2 redis:7.4-alpine registry:2 \
  $(for v in v1.0.0 v1.0.1 v1.0.2 v1.0.3 v1.0.5 v1.0.6 v1.0.7 v1.1.0 v1.1.1 v1.1.2; do echo "$REG/edtech-backend:$v $REG/edtech-frontend-$C:$v $REG/edtech-dashboard-$C:$v"; done) \
  $(for v in v1.1.2r1 v1.1.2r2; do echo "$REG/edtech-frontend-$C:$v $REG/edtech-dashboard-$C:$v"; done) \
  | docker exec -i "$SRV" docker load -q >> "$LOG" || exit 1

say "registry with password auth (the client's pull account; password = this run's token)"
sx "mkdir -p /opt/registry/auth /opt/registry/data && docker run -d --name registry --restart always -p 127.0.0.1:5000:5000 -v /opt/registry/data:/var/lib/registry registry:2" >> "$LOG"
sleep 3
# Each pushed image's registry digest goes to /root/digests ("<repository> <version> sha256:<hex>"): the signed
# release.json files of the P10 tests list them, as release.py lists the digests the release workflow pushed.
sx "for v in v1.0.0 v1.0.1 v1.0.2 v1.0.3 v1.0.5 v1.0.6 v1.0.7 v1.1.0 v1.1.1 v1.1.2; do for i in edtech-backend edtech-frontend-$C edtech-dashboard-$C; do docker push -q $REG/\$i:\$v > /dev/null || exit 1; d=\$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' $REG/\$i:\$v | grep '^$REG/'\$i'@' | head -n 1); echo \$i \$v \${d#*@} >> /root/digests; docker rmi -f $REG/\$i:\$v > /dev/null; done; done" >> "$LOG" || exit 1
sx "for v in v1.1.2r1 v1.1.2r2; do for i in edtech-frontend-$C edtech-dashboard-$C; do docker push -q $REG/\$i:\$v > /dev/null || exit 1; d=\$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' $REG/\$i:\$v | grep '^$REG/'\$i'@' | head -n 1); echo \$i \$v \${d#*@} >> /root/digests; docker rmi -f $REG/\$i:\$v > /dev/null; done; done" >> "$LOG" || exit 1
expect "registry digests recorded for every pushed test image" sx "[ \$(grep -cE ' sha256:[0-9a-f]{64}\$' /root/digests) = 34 ]"
printf '%s' "$TOKEN" | docker run --rm -i httpd:2.4-alpine htpasswd -niB "$C" | docker exec -i "$SRV" sh -c 'cat > /opt/registry/auth/htpasswd'
sx "docker rm -f registry > /dev/null && docker run -d --name registry --restart always -p 127.0.0.1:5000:5000 -v /opt/registry/data:/var/lib/registry -v /opt/registry/auth:/auth:ro -e REGISTRY_AUTH=htpasswd -e REGISTRY_AUTH_HTPASSWD_REALM=test -e REGISTRY_AUTH_HTPASSWD_PATH=/auth/htpasswd registry:2" >> "$LOG"
sleep 3
expect "registry refuses anonymous pulls" sx "! docker pull -q $REG/edtech-backend:v1.0.0"

say "app directory like a client server"
sx "mkdir -p $APP/backend/media/lectures $APP/backend/staticfiles && echo test-media > $APP/backend/media/lectures/a.txt && chown -R 1000:1000 $APP/backend/media $APP/backend/staticfiles"
docker cp "$ROOT/docker-compose.prod.yml" "$SRV:$APP/docker-compose.prod.yml"
sx "chown root:root $APP/docker-compose.prod.yml"   # docker cp keeps the host uid; on a server it is root 0644 (contract §4)
sx "printf '%s\n' DB_NAME=lms DB_USER=lms DB_PASSWORD=test-only-db-password CLIENT_SLUG=$C REGISTRY_HOST=$REG PUBLIC_API_URL=$API > $APP/.env"
sx "printf '%s\n' DEBUG=False SECRET_KEY=test-only-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN ALLOWED_HOSTS=api.test.example CORS_ALLOWED_ORIGINS=https://test.example CSRF_TRUSTED_ORIGINS=https://test.example > $APP/backend/.env.prod && echo '{\"flags\": {}}' > $APP/client-config.json && chmod 600 $APP/.env $APP/backend/.env.prod"

# ── edtech-ops ───────────────────────────────────────────────────────────────────────────────────────────────
say "edtech-ops-setup.sh (run twice: the second run must change nothing)"
ssh-keygen -q -t ed25519 -N '' -C edtech-control-plane-test -f "$WORK/cp_key"
sx "mkdir -p /tmp/setup"
docker cp "$ROOT/scripts/server/." "$SRV:/tmp/setup/"
sx "rm -f /tmp/setup/release-signing.pub"   # the committed release key never enters the suite: it brings its own test key (below)
docker cp "$WORK/cp_key.pub" "$SRV:/tmp/setup/cp_key.pub"
expect "setup: first run succeeds" sx "/tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload"
[ "${RESULTS[${#RESULTS[@]}-1]}" = "PASS  setup: first run succeeds" ] || { echo "setup failed: stopping (later checks would pass vacuously)"; exit 1; }
expect "setup: second run changes nothing (idempotent)" sx "/tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload | grep -q 'changed: 0'"
# The result line (GAP 4: the panel runs setup unattended over SSH): always the LAST stdout line, also on a failure.
setup_result() {  # setup_result <name> <args...>: run setup, keep stdout only, check its last line is JSON
  local name=$1; shift
  sx "/tmp/setup/edtech-ops-setup.sh $* 2>/dev/null; true" > "$WORK/$name.out"
}
check_result() {  # check_result <file> <status> <exit_code> <changed|-> <floor|-> [reason substring]
  python3 - "$@" <<'PY'
import json, sys
path, status, code, changed, floor = sys.argv[1:6]
want = sys.argv[6] if len(sys.argv) > 6 else None
d = json.loads(open(path).read().rstrip('\n').split('\n')[-1])
assert d['step'] == 'result' and d['tool'] == 'edtech-ops-setup', d
assert d['status'] == status and d['exit_code'] == int(code), d
assert changed == '-' or d['changed'] == int(changed), d
assert floor == '-' or d['floor'] == floor, d
assert want is None or want in (d['reason'] or ''), d
assert (d['reason'] is None) == (status == 'ok'), d
for k in ('setup', 'deploy', 'dispatch', 'features_install', 'report_token_install', 'panel_endpoints', 'purge_demo', 'set_stage', 'video_install', 'env_seal', 'client_config', 'server_access'):
    assert d['sha256'][k] is None or len(d['sha256'][k]) == 64, d
PY
}
sx "/tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload" > "$WORK/setup-ok.out"
expect "setup result line: an idempotent re-run is ok, changed 0, floor present, the installed hashes match the files" \
  check_result "$WORK/setup-ok.out" ok 0 0 present
h=$(sx "sha256sum /usr/local/lib/edtech/deploy.sh | cut -d' ' -f1")
expect "setup result line: deploy.sh's hash is the installed file's" python3 -c 'import json,sys; d=json.loads(open(sys.argv[1]).read().rstrip().split("\n")[-1]); assert d["sha256"]["deploy"]==sys.argv[2], d' "$WORK/setup-ok.out" "$h"
# The report-signing key (finance.md §2.3, owner 14:15b): made once, root:edtech-report-key 0640 in a 0750 folder,
# the fingerprint in the result line is sha256 of the raw public key, and a re-run never replaces it.
expect "report key: made once, root:edtech-report-key 0640 in a 0750 folder, group gid 10931 with no members" \
  sx "[ \"\$(stat -c '%U:%G %a' /etc/edtech/report-signing)\" = 'root:edtech-report-key 750' ] && [ \"\$(stat -c '%U:%G %a' /etc/edtech/report-signing/ed25519.key)\" = 'root:edtech-report-key 640' ] && [ \"\$(getent group edtech-report-key)\" = 'edtech-report-key:x:10931:' ] && [ \"\$(ls -A /etc/edtech/report-signing)\" = ed25519.key ]"
pub=$(sx "cat /etc/edtech/report-signing/ed25519.key | ssh-keygen -y -P '' -f /dev/stdin")  # ssh-keygen refuses a 0640 key FILE
expect "report key: the result line's report_key_fingerprint is sha256 of the raw 32-byte public key" \
  python3 -c 'import base64,hashlib,json,sys; d=json.loads(open(sys.argv[1]).read().rstrip().split("\n")[-1]); raw=base64.b64decode(sys.argv[2].split()[1])[-32:]; assert d["report_key_fingerprint"]=="sha256:"+hashlib.sha256(raw).hexdigest(), d' "$WORK/setup-ok.out" "$pub"
expect "report key: a re-run keeps the same key (fingerprint unchanged, changed 0)" \
  sx "a=\$(sha256sum /etc/edtech/report-signing/ed25519.key) && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload | grep -q 'changed: 0' && [ \"\$(sha256sum /etc/edtech/report-signing/ed25519.key)\" = \"\$a\" ]"
expect "report key: a drifted mode is put back (0640) and reported, the key unchanged" \
  sx "a=\$(sha256sum /etc/edtech/report-signing/ed25519.key) && chmod 0644 /etc/edtech/report-signing/ed25519.key && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload | grep -q 'changed: 1' && [ \"\$(stat -c %a /etc/edtech/report-signing/ed25519.key)\" = 640 ] && [ \"\$(sha256sum /etc/edtech/report-signing/ed25519.key)\" = \"\$a\" ]"
expect "report key: no .new.* file is left in the key folder" sx "[ -z \"\$(ls -A /etc/edtech/report-signing | grep -v '^ed25519.key\$')\" ]"
expect "report key: a user whose primary group is 10931 is refused, naming it" \
  sx "useradd -M -N -g 10931 rk-user && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/rk.out 2>&1; rc=\$?; userdel rk-user; [ \$rc = 1 ] && grep -q 'primary group' /tmp/rk.out"
sx "cp -p /etc/edtech/report-signing/ed25519.key /tmp/report-key.bak && echo garbage > /etc/edtech/report-signing/ed25519.key"
setup_result setup-badkey --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload
expect "report key: an unreadable key is never replaced: setup fails naming it, the file is left as it was" \
  sx "grep -qx garbage /etc/edtech/report-signing/ed25519.key"
expect "report key: ... and the result line says failed with the reason, fingerprint \"\"" \
  python3 -c 'import json,sys; d=json.loads(open(sys.argv[1]).read().rstrip().split("\n")[-1]); assert d["status"]=="failed" and "never replaced" in d["reason"] and d["report_key_fingerprint"]=="", d' "$WORK/setup-badkey.out"
sx "cp -p /tmp/report-key.bak /etc/edtech/report-signing/ed25519.key && rm /tmp/report-key.bak"
setup_result setup-badarg --bogus
expect "setup result line: an unknown argument is failed, exit_code 2, still a JSON last line" check_result "$WORK/setup-badarg.out" failed 2 0 not_run "unknown argument"
setup_result setup-nokey --app-dir $APP
expect "setup result line: a refusal (no --pubkey) is failed, exit_code 1, with the reason" check_result "$WORK/setup-nokey.out" failed 1 0 not_run "--pubkey <file> is required"
# a step with no `die` of its own: the final `sudo -l` report (pipefail) fails -> the ERR trap names it
sx "mv /usr/bin/sudo /usr/bin/sudo.off && ln -s /bin/false /usr/bin/sudo"
setup_result setup-errtrap --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload
sx "rm /usr/bin/sudo && mv /usr/bin/sudo.off /usr/bin/sudo"
expect "setup result line: a failing step is failed with a non-null reason" check_result "$WORK/setup-errtrap.out" failed 1 0 present "a setup step failed at line"
setup_result setup-quote "--pubkey /tmp/setup/cp_key.pub --app-dir '/opt/a\"b\\c'"
expect "setup result line: a quote and a backslash in an argument stay valid JSON (app_dir echoed back, refused)" \
  python3 -c 'import json,sys; d=json.loads(open(sys.argv[1]).read().rstrip().split("\n")[-1]); assert d["status"]=="failed" and d["exit_code"]==1 and d["app_dir"]=="/opt/a\"b\\c" and "absolute path" in d["reason"], d' "$WORK/setup-quote.out"
# A rewrite must be counted and listed. deploy.conf and authorized_keys were written through `... | put`, a pipeline
# subshell that lost put's changed+= (reported "changed: 0" after rewriting them).
expect "setup: a drifted deploy.conf is rewritten and reported (changed: 1, listed)" sx "sed -i 's|^BACKUP_DIR=.*|BACKUP_DIR=/drift|' /etc/edtech/deploy.conf && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/setup-conf.out 2>&1 && grep -qx 'BACKUP_DIR=/root/backups' /etc/edtech/deploy.conf && grep -q 'changed: 1\$' /tmp/setup-conf.out && grep -qx '  /etc/edtech/deploy.conf' /tmp/setup-conf.out"
# deploy.conf keys setup does not own survive a re-run (docs/SERVER_CONTRACT.md §4.3). Setup used to rebuild the file
# from scratch: REPORTING_AGENT=on (observability-setup.sh) and a tuned HEALTH_TIMEOUT were lost on every re-run.
conf_run() {  # conf_run <name> <deploy.conf before> <deploy.conf expected after> <check on /tmp/<name>.out> (printf formats)
  sx "printf '$2' > /etc/edtech/deploy.conf && chmod 600 /etc/edtech/deploy.conf && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/$1.out 2>&1" \
    && sx "printf '$3' | cmp -s - /etc/edtech/deploy.conf && [ \"\$(stat -c '%U:%G %a' /etc/edtech/deploy.conf)\" = 'root:root 600' ]" \
    && sx "$4" && return 0
  { echo "--- $1: deploy.conf after:"; sx "cat /etc/edtech/deploy.conf"; echo "--- setup output:"; sx "cat /tmp/$1.out"; } 2>&1 | tee -a "$LOG" >&3
  return 1
}
CONF_OK="APP_DIR=$APP\nBACKUP_DIR=/root/backups\nHEALTH_TIMEOUT=300\n"
expect "setup: re-run keeps REPORTING_AGENT=on (observability-setup.sh's key), changed: 0" \
  conf_run conf-agent "${CONF_OK}REPORTING_AGENT=on\n" "${CONF_OK}REPORTING_AGENT=on\n" "grep -q 'changed: 0\$' /tmp/conf-agent.out"
expect "setup: re-run keeps a tuned HEALTH_TIMEOUT (600) and every other line in its place, changed: 0" \
  conf_run conf-tuned "# tuned by hand\nHEALTH_TIMEOUT=600\nAPP_DIR=$APP\nREPORTING_AGENT=on\n\nBACKUP_DIR=/root/backups\nOTHER_KEY=x\n" \
  "# tuned by hand\nHEALTH_TIMEOUT=600\nAPP_DIR=$APP\nREPORTING_AGENT=on\n\nBACKUP_DIR=/root/backups\nOTHER_KEY=x\n" "grep -q 'changed: 0\$' /tmp/conf-tuned.out"
expect "setup: a missing HEALTH_TIMEOUT is added (300), the other lines kept; changed: 1, listed" \
  conf_run conf-missing "APP_DIR=$APP\nBACKUP_DIR=/root/backups\nREPORTING_AGENT=on\n" "APP_DIR=$APP\nBACKUP_DIR=/root/backups\nREPORTING_AGENT=on\nHEALTH_TIMEOUT=300\n" \
  "grep -q 'changed: 1\$' /tmp/conf-missing.out && grep -qx '  /etc/edtech/deploy.conf' /tmp/conf-missing.out"
for bad in abc 0 5 4000 99999 0300 ''; do
  expect "setup: an invalid HEALTH_TIMEOUT ($bad) is reset to 300 and reported, REPORTING_AGENT kept; changed: 1" \
    conf_run conf-bad "APP_DIR=$APP\nHEALTH_TIMEOUT=$bad\nBACKUP_DIR=/root/backups\nREPORTING_AGENT=on\n" \
    "APP_DIR=$APP\nHEALTH_TIMEOUT=300\nBACKUP_DIR=/root/backups\nREPORTING_AGENT=on\n" \
    "grep -qx 'deploy.conf: HEALTH_TIMEOUT is not a whole number of seconds from 30 to 3600: reset to 300' /tmp/conf-bad.out && grep -q 'changed: 1\$' /tmp/conf-bad.out"
done
expect "setup: two HEALTH_TIMEOUT lines: the last (deploy.sh reads it) is kept at the first one's place, the second dropped and reported" \
  conf_run conf-dup "APP_DIR=$APP\nHEALTH_TIMEOUT=600\nBACKUP_DIR=/root/backups\nHEALTH_TIMEOUT=900\nREPORTING_AGENT=on\n" \
  "APP_DIR=$APP\nHEALTH_TIMEOUT=900\nBACKUP_DIR=/root/backups\nREPORTING_AGENT=on\n" \
  "grep -qx 'deploy.conf: line 4: a second HEALTH_TIMEOUT line, dropped' /tmp/conf-dup.out && grep -q 'changed: 1\$' /tmp/conf-dup.out"
expect "setup: a line that is not KEY=value or a comment is kept and reported; changed: 0" \
  conf_run conf-junk "${CONF_OK}HEALTH_TIMEOUT = 600\nREPORTING_AGENT=on\n" "${CONF_OK}HEALTH_TIMEOUT = 600\nREPORTING_AGENT=on\n" \
  "grep -q '^deploy.conf: line 4 is not KEY=value or a comment: kept as it is' /tmp/conf-junk.out && grep -q 'changed: 0\$' /tmp/conf-junk.out"
sx "printf 'APP_DIR=$APP\nBACKUP_DIR=/root/backups\nHEALTH_TIMEOUT=300\n' > /etc/edtech/deploy.conf && chmod 600 /etc/edtech/deploy.conf"   # the suite's file again
expect "setup: a drifted authorized_keys is rewritten and reported (changed: 1, listed)" sx "echo '# drift' >> /var/lib/edtech-ops/.ssh/authorized_keys && /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/setup-keys.out 2>&1 && ! grep -q drift /var/lib/edtech-ops/.ssh/authorized_keys && grep -q 'changed: 1\$' /tmp/setup-keys.out && grep -qx '  /var/lib/edtech-ops/.ssh/authorized_keys' /tmp/setup-keys.out"
expect "setup: no scripts/server/release-signing.pub in this checkout -> no release key pinned (/etc/edtech/release_signers absent)" sx "[ ! -e /tmp/setup/release-signing.pub ] && [ ! -e /etc/edtech/release_signers ]"
sx "sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=150/' /etc/edtech/deploy.conf && /usr/sbin/sshd"
sleep 1
expect "user: no password (shadow '*'), login shell is the dispatcher" sx "[ \"\$(getent shadow edtech-ops | cut -d: -f2)\" = '*' ] && [ \"\$(getent passwd edtech-ops | cut -d: -f7)\" = /usr/local/lib/edtech/edtech-ops-dispatch ]"
expect "user: in no group but its own (not docker, not sudo)" sx "[ \"\$(id -Gn edtech-ops)\" = edtech-ops ]"
expect "authorized_keys: root-owned, restrict + forced command" sx "stat -c '%U %a' /var/lib/edtech-ops/.ssh/authorized_keys | grep -qx 'root 644' && grep -q '^restrict,command=\"/usr/local/lib/edtech/edtech-ops-dispatch\" ssh-ed25519 ' /var/lib/edtech-ops/.ssh/authorized_keys"
expect "sudo: edtech-ops may run only deploy.sh, report-token-install.sh, features-install.sh (\"\" or rotate), panel-endpoints.sh (show or set), purge-demo.sh (dry-run or apply), set-stage.sh (check or live), video-install.sh (show or set), env-seal.sh (seal), client-config.sh (show or set) and server-access.sh (show, add or remove), each pinned by sha256" sx "sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/deploy.sh' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/report-token-install.sh \"\"' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/features-install.sh \"\"' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/features-install.sh rotate' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/panel-endpoints.sh show' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/panel-endpoints.sh set' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/purge-demo.sh dry-run' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/purge-demo.sh apply' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/set-stage.sh check' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/set-stage.sh live' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/video-install.sh show' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/video-install.sh set' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/env-seal.sh seal' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/client-config.sh show' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/client-config.sh set' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/server-access.sh show' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/server-access.sh add' && sudo -l -U edtech-ops | grep -qx '    (root) NOPASSWD: sha256:[0-9a-f]\{64\} /usr/local/lib/edtech/server-access.sh remove' && [ \$(sudo -l -U edtech-ops | grep -c NOPASSWD) = 18 ]"
expect "P-ROT case 1: break-glass features-trust-reset.sh is root:root 0700 and in no sudoers rule; /etc/edtech/features is root 0755" sx "[ \"\$(stat -c '%U:%G %a' /usr/local/lib/edtech/features-trust-reset.sh)\" = 'root:root 700' ] && ! sudo -l -U edtech-ops | grep -q trust-reset && ! grep -rq trust-reset /etc/sudoers /etc/sudoers.d/ && [ \"\$(stat -c '%U %a' /etc/edtech/features)\" = 'root 755' ]"
expect "sudo: features-install.sh rotate --without-paired-file is refused (root shell only)" sx "! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/features-install.sh rotate --without-paired-file' < /dev/null > /dev/null 2>&1"
expect "sudo: the break-glass is refused for edtech-ops" sx "! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/features-trust-reset.sh --pubkey x --fingerprint y' < /dev/null > /dev/null 2>&1"
expect "video-install.sh, env-seal.sh, client-config.sh and server-access.sh are root:root 0755; sudo allows edtech-ops no other form of them" sx "[ \"\$(stat -c '%U:%G %a' /usr/local/lib/edtech/video-install.sh /usr/local/lib/edtech/env-seal.sh /usr/local/lib/edtech/client-config.sh /usr/local/lib/edtech/server-access.sh | sort -u)\" = 'root:root 755' ] && for a in 'video-install.sh' 'video-install.sh --status' 'video-install.sh set x' 'video-install.sh show set' 'video-install.sh --library x --site y' 'env-seal.sh' 'env-seal.sh seal x' 'env-seal.sh --set-recipient /tmp/x' 'client-config.sh' 'client-config.sh set x' 'client-config.sh show set' 'server-access.sh' 'server-access.sh add x' 'server-access.sh show add' 'server-access.sh Show'; do ! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/\$a\" < /dev/null > /dev/null 2>&1 || exit 1; done"
expect "sudo: features-install.sh with any argument (--init-floor) is refused" sx "! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/features-install.sh --init-floor' < /dev/null > /dev/null 2>&1"
expect "setup: features floor written once at install: version 0, root:root 0600 in a root 0700 folder" sx "[ \"\$(cat /var/lib/edtech/features/floor)\" = 0 ] && [ \"\$(stat -c '%U:%G %a' /var/lib/edtech/features/floor)\" = 'root:root 600' ] && [ \"\$(stat -c '%U %a' /var/lib/edtech/features)\" = 'root 700' ]"
expect "sudo: panel-endpoints.sh with another argument (or none, or two) is refused" sx "for a in '' x 'show x' 'set --force'; do ! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/panel-endpoints.sh \$a\" < /dev/null > /dev/null 2>&1 || exit 1; done"
expect "sudo: purge-demo.sh with another argument (or none, or two) is refused" sx "for a in '' x 'dry-run x' 'apply --force' 'show'; do ! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/purge-demo.sh \$a\" < /dev/null > /dev/null 2>&1 || exit 1; done"
expect "sudo: set-stage.sh with another argument (or none, or two) is refused" sx "for a in '' uat 'live x' 'check live' LIVE; do ! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/set-stage.sh \$a\" < /dev/null > /dev/null 2>&1 || exit 1; done"
expect "sudo: report-token-install.sh with any argument is refused" sx "! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/report-token-install.sh x' < /dev/null > /dev/null 2>&1"
expect "sudo: any other command is refused" sx "! su -s /bin/bash edtech-ops -c 'sudo -n /bin/id' 2>/dev/null"
expect "sudo: a modified deploy.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/deploy.sh /tmp/d.bak && echo '# tampered' >> /usr/local/lib/edtech/deploy.sh && ! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/deploy.sh v1.0.0 --dry-run' > /dev/null 2>&1; rc=\$?; cp -a /tmp/d.bak /usr/local/lib/edtech/deploy.sh; exit \$rc"
expect "sshd: deploy user unaffected (no forced command, password still allowed)" sx "sshd -T -C user=deploy,host=x,addr=192.0.2.1 | grep -qix 'passwordauthentication yes' && sshd -T -C user=deploy,host=x,addr=192.0.2.1 | grep -qix 'forcecommand none'"
expect "su edtech-ops gets the dispatcher, not a shell" sx "su edtech-ops -c id 2>&1 | grep -q rejected"

say "edtech-ops over SSH: only 'deploy vX.Y.Z [--dry-run]'"
for cmd in "" "id" "bash -i" "deploy v1.0.0; id" "deploy v1.0.0 && id" 'deploy $(id)' "deploy 1.0.0" "deploy v1.0" \
           "deploy v01.0.0" "deploy v1.0.0-test.1" "deploy  v1.0.0" "deploy v1.0.0 --force" "deploy v1.0.0 --dry-run x" \
           "deploy v1.0.0 --below-features-floor" "deploy v1.0.0 --dry-run --below-features-floor" \
           "deploy v1.0.0 --allow-downgrade" "deploy v1.0.0 --dry-run --allow-downgrade" \
           "deploy latest" "sudo -n /usr/local/lib/edtech/deploy.sh v1.0.0" "cat /etc/edtech/deploy.conf"; do
  out=$(ops "$cmd" < /dev/null 2>&1); rc=$?
  if [ $rc -eq 126 ] && ! grep -q 'uid=' <<< "$out" && ! grep -q 'APP_DIR' <<< "$out"; then pass "ssh refused: '$cmd'"; else fail "ssh refused: '$cmd' (rc=$rc: $out)"; fi
done
for cmd in "report-token" "report-token install x" "report-token  install" "report-token install; id" \
           "report-token install --force" "report-token uninstall" "sudo -n /usr/local/lib/edtech/report-token-install.sh" \
           "features" "features install x" "features  install" "features install; id" "features install --init-floor" \
           "features rotate x" "features  rotate" "features rotate --without-paired-file" "features rotate; id" "features trust-reset" "features reset" "sudo -n /usr/local/lib/edtech/features-trust-reset.sh" "features uninstall" "features status" "sudo -n /usr/local/lib/edtech/features-install.sh" \
           "panel-endpoints" "panel-endpoints show x" "panel-endpoints  show" "panel-endpoints set; id" "panel-endpoints set --force" \
           "panel-endpoints reset" "panel-endpoints restore" "panel-endpoints show set" "sudo -n /usr/local/lib/edtech/panel-endpoints.sh show" \
           "purge-demo" "purge-demo x" "purge-demo dry-run x" "purge-demo  dry-run" "purge-demo apply; id" "purge-demo apply --force" \
           "purge-demo dry-run apply" "purge-demo Apply" "purge-demo reset" "sudo -n /usr/local/lib/edtech/purge-demo.sh apply" \
           "set-stage" "set-stage uat" "set-stage live x" "set-stage  live" "set-stage live; id" "set-stage Live" "set-stage check live" \
           "set-stage check " " set-stage check" "set-stage unset" "sudo -n /usr/local/lib/edtech/set-stage.sh live" \
           "video-install" "video-install --status" "sudo -n /usr/local/lib/edtech/video-install.sh --status" \
           "video-install x" "video-install set x" "video-install  set" "video-install set; id" "video-install show set" "video-install Set" \
           "video-install --library x --site y" "sudo -n /usr/local/lib/edtech/video-install.sh set" \
           "server-env" "server-env seal x" "server-env  seal" "server-env seal; id" "server-env --seal-to /tmp/x" "server-env Seal" \
           "env-seal" "env-seal seal" "env-seal --set-recipient /tmp/x" "sudo -n /usr/local/lib/edtech/env-seal.sh seal" \
           "client-config" "client-config show x" "client-config  set" "client-config set; id" "client-config Set" "client-config.sh set" \
           "sudo -n /usr/local/lib/edtech/client-config.sh set" \
           "access" "access show x" "access  add" "access add; id" "access Remove" "access set" "server-access show" "server-access.sh add" \
           "sudo -n /usr/local/lib/edtech/server-access.sh add" \
           "ping x" "ping; id" " ping" "ping " "Ping" "ping --sudo" $'ping\n'; do
  out=$(ops "$cmd" < /dev/null 2>&1); rc=$?
  if [ $rc -eq 126 ] && ! grep -q 'uid=' <<< "$out"; then pass "ssh refused: '$cmd'"; else fail "ssh refused: '$cmd' (rc=$rc: $out)"; fi
done

say "report-token install over SSH (observability A4): token on stdin only"
RTOKEN="$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 12).$(LC_ALL=C tr -dc 'A-Za-z0-9_-' < /dev/urandom | head -c 43)"
sx "printf '%s\n' EDTECH_REPORT_URL=https://hooks.test.example/hooks/report/ EDTECH_REPORT_TOKEN=abcdefghijkl.old-old-old-old-old-old-old-old-old-old-old-x EDTECH_SERVER_ID=00000000-0000-4000-8000-000000000001 > /etc/edtech/agent.env && chmod 644 /etc/edtech/agent.env"
out=$(printf '%s\n' "$RTOKEN" | ops "report-token install" 2>&1); rc=$?
if [ $rc -eq 0 ] && grep -q '"status":"installed","agent":"not_enabled"' <<< "$out" && ! grep -qF "$RTOKEN" <<< "$out"; then pass "report-token install: installed, agent not enabled yet, token not echoed"; else fail "report-token install (rc=$rc: $out)"; fi
expect "report-token: env file root 0600, one token line = the new token, other lines kept" sx "[ \"\$(stat -c '%U %a' /etc/edtech/agent.env)\" = 'root 600' ] && [ \$(grep -c '^EDTECH_REPORT_TOKEN=' /etc/edtech/agent.env) = 1 ] && grep -qx 'EDTECH_REPORT_TOKEN=$RTOKEN' /etc/edtech/agent.env && grep -qx 'EDTECH_REPORT_URL=https://hooks.test.example/hooks/report/' /etc/edtech/agent.env && grep -qx 'EDTECH_SERVER_ID=00000000-0000-4000-8000-000000000001' /etc/edtech/agent.env"
sx "cp -a /etc/edtech/agent.env /tmp/agent.env.before"
for bad in "" "short.token" "abcdefghijkl.has space in it xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" "abcdefghijkl.\$(id)xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"; do
  out=$(printf '%s\n' "$bad" | ops "report-token install" 2>&1); rc=$?
  if [ $rc -eq 2 ] && sx "cmp -s /etc/edtech/agent.env /tmp/agent.env.before"; then pass "report-token: bad token refused, file unchanged ('${bad:0:20}')"; else fail "report-token: bad token '${bad:0:20}' (rc=$rc: $out)"; fi
done
out=$(printf '%s\n%s\n' "$RTOKEN" "$RTOKEN" | ops "report-token install" 2>&1); rc=$?
if [ $rc -eq 2 ] && sx "cmp -s /etc/edtech/agent.env /tmp/agent.env.before"; then pass "report-token: two lines refused, file unchanged"; else fail "report-token: two lines (rc=$rc: $out)"; fi
expect "report-token: the token is in no log" sx "! grep -rqF '${RTOKEN#*.}' /var/log/ 2>/dev/null"
expect "sudo: a modified report-token-install.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/report-token-install.sh /tmp/t.bak && echo '# tampered' >> /usr/local/lib/edtech/report-token-install.sh && ! (printf '%s\n' '$RTOKEN' | su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/report-token-install.sh' > /dev/null 2>&1); rc=\$?; cp -a /tmp/t.bak /usr/local/lib/edtech/report-token-install.sh; exit \$rc"
say "ping over SSH (R15: the panel's proof that the edtech-ops login works)"
out=$(ops "ping" < /dev/null 2>/dev/null); rc=$?   # stdout only: the whole of it must be the one result line
if [ $rc -eq 0 ] && python3 -c 'import json,sys; assert sys.argv[1].count("\n")==0, "more than one line"; r=json.loads(sys.argv[1]); assert r=={"step":"result","tool":"edtech-ops-dispatch","status":"ok","exit_code":0,"changed":0,"reason":None,"verb":"ping"}, r' "$out"; then
  pass "ping: exit 0, one result line"; else fail "ping (rc=$rc: $out)"; fi
say "panel-endpoints over SSH (GAP 15): show, set (the suite's own values: nothing it deploys from changes)"
pe_field() { python3 -c 'import json,sys; r=json.loads(open(sys.argv[1]).read().rstrip().split("\n")[-1]); print(r[sys.argv[2]])' "$@"; }
ops "panel-endpoints show" < /dev/null > "$WORK/pe-show.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pe_field "$WORK/pe-show.out" status)" = ok ] && [ "$(pe_field "$WORK/pe-show.out" registry_host)" = "$REG" ] \
  && [ "$(pe_field "$WORK/pe-show.out" hooks_base_url)" = https://hooks.test.example ] && pass "panel-endpoints show: ok, the current values" || fail "panel-endpoints show (rc=$rc: $(cat "$WORK/pe-show.out"))"
sx "cp -a $APP/.env /tmp/pe-env.before"
PE_SAME="{\"registry_host\":\"$REG\",\"hooks_base_url\":\"https://hooks.test.example\"}"
printf '%s\n' "$PE_SAME" | ops "panel-endpoints set" > "$WORK/pe-set.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pe_field "$WORK/pe-set.out" status)" = updated ] && [ "$(pe_field "$WORK/pe-set.out" retagged)" = 0 ] \
  && sx "cmp -s $APP/.env /tmp/pe-env.before && grep -qx 'EDTECH_MONTHLY_URL=https://hooks.test.example/hooks/monthly/' /etc/edtech/agent.env && grep -qx 'EDTECH_REPORT_TOKEN=$RTOKEN' /etc/edtech/agent.env && [ \"\$(stat -c '%U %a' /etc/edtech/agent.env)\" = 'root 600' ]" \
  && pass "panel-endpoints set: the monthly URL added, the token kept, .env identical (same registry)" || fail "panel-endpoints set (rc=$rc: $(cat "$WORK/pe-set.out"))"
printf '%s\n' "$PE_SAME" | ops "panel-endpoints set" > "$WORK/pe-set2.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pe_field "$WORK/pe-set2.out" status)" = unchanged ] && pass "panel-endpoints set again: unchanged" || fail "panel-endpoints set again (rc=$rc)"
printf '%s\n' '{"registry_host":"reg.example;id","hooks_base_url":"https://hooks.test.example"}' | ops "panel-endpoints set" > "$WORK/pe-bad.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pe_field "$WORK/pe-bad.out" status)" = refused ] && sx "cmp -s $APP/.env /tmp/pe-env.before" && pass "panel-endpoints set: bad input over SSH refused (2), nothing changed" || fail "panel-endpoints bad input (rc=$rc)"
expect "sudo: a modified panel-endpoints.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/panel-endpoints.sh /tmp/pe.bak && echo '# tampered' >> /usr/local/lib/edtech/panel-endpoints.sh && ! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/panel-endpoints.sh show' < /dev/null > /dev/null 2>&1; rc=\$?; cp -a /tmp/pe.bak /usr/local/lib/edtech/panel-endpoints.sh; exit \$rc"
say "purge-demo over SSH (demo purge before Go-Live): requests that are refused before the stack is touched"
pd_field() { python3 -c 'import json,sys; r=json.loads([l for l in open(sys.argv[1]) if l.startswith("{")][-1]); print(r[sys.argv[2]])' "$@"; }   # ssh may pass stderr on after the answer
printf '%s\n' '{"schema":"edtech-purge-demo/1","request_id":"00000000-0000-4000-8000-000000000042","client":"not-'"$C"'"}' | ops "purge-demo dry-run" > "$WORK/pd-wrong.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/pd-wrong.out" reason)" = wrong_client ] && [ "$(pd_field "$WORK/pd-wrong.out" step)" = purge_demo ] && pass "purge-demo dry-run: another client's slug refused (2, wrong_client)" || fail "purge-demo wrong client (rc=$rc: $(cat "$WORK/pd-wrong.out"))"
printf '%s\n' '{"schema":"edtech-purge-demo/1","request_id":"x","client":"'"$C"'","extra":1}' | ops "purge-demo apply" > "$WORK/pd-bad.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/pd-bad.out" reason)" = bad_request ] && pass "purge-demo apply: a bad request refused (2, bad_request)" || fail "purge-demo bad request (rc=$rc: $(cat "$WORK/pd-bad.out"))"
expect "sudo: a modified purge-demo.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/purge-demo.sh /tmp/pd.bak && echo '# tampered' >> /usr/local/lib/edtech/purge-demo.sh && ! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/purge-demo.sh dry-run' < /dev/null > /dev/null 2>&1; rc=\$?; cp -a /tmp/pd.bak /usr/local/lib/edtech/purge-demo.sh; exit \$rc"
say "set-stage over SSH (the server's stage at Go-Live): check, live, already; and a bad request"
ss_line() { printf '{"schema":"edtech-set-stage/1","request_id":"00000000-0000-4000-8000-000000000043","client":"%s"}\n' "$1"; }
ss_run() { ss_line "$1" | ops "set-stage $2" > "$WORK/ss.out" 2>&1; rc=$?; ss="$rc $(pd_field "$WORK/ss.out" status) $(pd_field "$WORK/ss.out" stage) $(pd_field "$WORK/ss.out" reason)"; }
sx "cp -a /etc/edtech/deploy.conf /tmp/ss.conf"
ss_run "not-$C" live; [ "$ss" = "2 refused None wrong_client" ] && pass "set-stage live: another client's slug refused (2, wrong_client)" || fail "set-stage wrong client ($ss)"
sx "sed -i '/^EDTECH_STAGE=/d' /etc/edtech/deploy.conf && echo EDTECH_STAGE=uat >> /etc/edtech/deploy.conf"
ss_run "$C" live; [ "$ss" = "4 failed None config_error" ] && sx "[ ! -e $APP/.deploy ]" && pass "set-stage live before the first deploy (no .deploy folder): config_error, nothing created" || fail "set-stage without .deploy ($ss)"
sx "mkdir -m 700 $APP/.deploy"
ss_run "$C" check; [ "$ss" = "0 ready uat None" ] && pass "set-stage check: ready, uat" || fail "set-stage check ($ss)"
ss_run "$C" live; [ "$ss" = "7 failed None demo_check_failed" ] && sx "grep -qx EDTECH_STAGE=uat /etc/edtech/deploy.conf" && pass "set-stage live while the app cannot say whether demo data is left: demo_check_failed, still uat" || fail "set-stage live without the app ($ss)"
# no app runs yet: from here purge-demo.sh's own answer is played, first "planned" (demo data left), then "nothing"
sx "cp -a /usr/local/lib/edtech/purge-demo.sh /tmp/pd.keep"
pd_says() {
  printf '#!/bin/bash\necho '"'"'{"step":"purge_demo","mode":"dry-run","status":"%s",'"'"'\n' "$1" > "$WORK/pd-says"
  docker exec -i "$SRV" sh -c 'cat > /usr/local/lib/edtech/purge-demo.sh' < "$WORK/pd-says"
}
pd_says planned; ss_run "$C" live; [ "$ss" = "6 refused None demo_data" ] && pass "set-stage live with demo data left: demo_data" || fail "set-stage live with demo data ($ss)"
pd_says nothing
ss_run "$C" live; [ "$ss" = "0 set live None" ] && sx "grep -qx EDTECH_STAGE=live /etc/edtech/deploy.conf" && pass "set-stage live: set" || fail "set-stage live ($ss)"
ss_run "$C" live; [ "$ss" = "0 already live None" ] && pass "set-stage live again: already" || fail "set-stage live again ($ss)"
sx "cp -a /tmp/pd.keep /usr/local/lib/edtech/purge-demo.sh && cat /tmp/ss.conf > /etc/edtech/deploy.conf && rm -r /tmp/ss.conf $APP/.deploy"
expect "sudo: a modified set-stage.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/set-stage.sh /tmp/ss.bak && echo '# tampered' >> /usr/local/lib/edtech/set-stage.sh && ! su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/set-stage.sh check' < /dev/null > /dev/null 2>&1; rc=\$?; cp -a /tmp/ss.bak /usr/local/lib/edtech/set-stage.sh; exit \$rc"
say "video-install, server-env seal and client-config over SSH: what is answered before the stack is touched"
vi_head() { printf '{"schema":"edtech-video-install/1","request_id":"00000000-0000-4000-8000-000000000044","client":"%s"' "$1"; }
{ vi_head "$C"; echo '}'; } | ops "video-install show" > "$WORK/vi.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pd_field "$WORK/vi.out" action) $(pd_field "$WORK/vi.out" status) $(pd_field "$WORK/vi.out" ready)" = "show ok False" ] && pass "video-install show: ok, nothing set yet (the script runs under sudo's digest pin)" || fail "video-install show (rc=$rc: $(cat "$WORK/vi.out"))"
{ vi_head "not-$C"; echo '}'; } | ops "video-install show" > "$WORK/vi.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/vi.out" reason)" = wrong_client ] && pass "video-install show: another client's slug refused (2, wrong_client)" || fail "video-install wrong client (rc=$rc: $(cat "$WORK/vi.out"))"
{ vi_head "$C"; echo ',"api_key":"vsk_test_not_a_real_key_1"}'; } | ops "video-install set" > "$WORK/vi.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/vi.out" reason)" = bad_input ] && ! grep -q vsk_test "$WORK/vi.out" && pass "video-install set: a request that is not the whole one refused (2, bad_input), its value not repeated" || fail "video-install bad request (rc=$rc: $(cat "$WORK/vi.out"))"
expect "video-install set: the value is in no log of the server" sx "! grep -rq vsk_test_not_a_real_key /var/log"
es_line() { printf '{"schema":"edtech-env-seal/1","request_id":"00000000-0000-4000-8000-000000000045","client":"%s","recipient_sha256":"%064d"%s}\n' "$1" 0 "${2:-}"; }
es_line "$C" | ops "server-env seal" > "$WORK/es.out" 2>&1; rc=$?
[ $rc -eq 6 ] && [ "$(pd_field "$WORK/es.out" reason)" = no_recipient ] && ! grep -q BEGIN "$WORK/es.out" && pass "server-env seal: no recipient fixed on this server: refused (6), nothing sealed" || fail "server-env seal without a recipient (rc=$rc: $(cat "$WORK/es.out"))"
es_line "$C" ',"recipient":"age1x"' | ops "server-env seal" > "$WORK/es.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/es.out" reason)" = bad_input ] && pass "server-env seal: a recipient in the request refused (2, bad_input)" || fail "server-env seal with a recipient (rc=$rc: $(cat "$WORK/es.out"))"
cc_head() { printf '{"schema":"edtech-client-config/1","request_id":"00000000-0000-4000-8000-000000000046","client":"%s"' "$1"; }
{ cc_head "not-$C"; echo '}'; } | ops "client-config show" > "$WORK/cc.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/cc.out" reason)" = wrong_client ] && pass "client-config show: another client's slug refused (2, wrong_client)" || fail "client-config wrong client (rc=$rc: $(cat "$WORK/cc.out"))"
{ cc_head "$C"; echo ',"payment":{"wallet":"cc_test_not_a_real_number"}}'; } | ops "client-config set" > "$WORK/cc.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/cc.out" reason)" = bad_input ] && ! grep -q cc_test "$WORK/cc.out" && pass "client-config set: a request that is not the whole one refused (2, bad_input), its value not repeated" || fail "client-config bad request (rc=$rc: $(cat "$WORK/cc.out"))"
expect "client-config set: the value is in no log of the server" sx "! grep -rq cc_test_not_a_real_number /var/log"
sx "id deploy > /dev/null 2>&1 || useradd -m -p '*' deploy; install -d -m 700 -o deploy -g deploy /home/deploy/.ssh; cp -a /home/deploy/.ssh/authorized_keys /tmp/ak.keep 2> /dev/null; install -m 600 -o deploy -g deploy /dev/null /home/deploy/.ssh/authorized_keys"
ssh-keygen -q -t ed25519 -N '' -C '' -f "$WORK/person_key"; ssh-keygen -q -t ed25519 -N '' -C '' -f "$WORK/person2_key"
ac_head() { printf '{"schema":"edtech-access/1","request_id":"00000000-0000-4000-8000-000000000047","client":"%s"' "$1"; }
ac_add() { ac_head "$C"; printf ',"key":"%s","label":"%s","added_by":"owner"}\n' "$(cut -d' ' -f1,2 "$1")" "$2"; }
{ ac_head "not-$C"; echo '}'; } | ops "access show" > "$WORK/ac.out" 2>&1; rc=$?
[ $rc -eq 2 ] && [ "$(pd_field "$WORK/ac.out" reason)" = wrong_client ] && pass "access show: another client's slug refused (2, wrong_client)" || fail "access wrong client (rc=$rc: $(cat "$WORK/ac.out"))"
ac_add "$WORK/person_key.pub" laptop | ops "access add" > "$WORK/ac.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pd_field "$WORK/ac.out" status)" = added ] && pass "access add: added over SSH, under sudo's digest pin" || fail "access add (rc=$rc: $(cat "$WORK/ac.out"))"
as_deploy() { ssh -p "$PORT" -i "$WORK/$1" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null deploy@127.0.0.1 id -un 2> /dev/null; }
[ "$(as_deploy person_key)" = deploy ] && pass "access add: the person signs in as deploy with that key" || fail "access add: the key does not open a session"
ac_add "$WORK/person2_key.pub" phone | ops "access add" > "$WORK/ac.out" 2>&1
{ ac_head "$C"; printf ',"fingerprint":"%s"}\n' "$(ssh-keygen -lf "$WORK/person_key.pub" | cut -d' ' -f2)"; } | ops "access remove" > "$WORK/ac.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pd_field "$WORK/ac.out" status)" = removed ] && [ -z "$(as_deploy person_key)" ] && [ "$(as_deploy person2_key)" = deploy ] && pass "access remove: that key opens nothing any more, the other one does" || fail "access remove (rc=$rc: $(cat "$WORK/ac.out"))"
ac_add "$WORK/cp_key.pub" panel | ops "access add" > "$WORK/ac.out" 2>&1; rc=$?
[ $rc -eq 6 ] && [ "$(pd_field "$WORK/ac.out" reason)" = panel_key ] && pass "access add: the panel's own deploy key is refused (6, panel_key)" || fail "access add of the panel's key (rc=$rc: $(cat "$WORK/ac.out"))"
expect "access: what was done is in syslog, with the fingerprint and the label" sx "grep -q 'edtech-ops.*access: added SHA256:.* label laptop by owner' /var/log/auth.log"
sx "rm -f /home/deploy/.ssh/authorized_keys; [ ! -e /tmp/ak.keep ] || mv /tmp/ak.keep /home/deploy/.ssh/authorized_keys"
for s in "video-install.sh show" "env-seal.sh seal" "client-config.sh show" "server-access.sh show"; do
  expect "sudo: a modified ${s% *} is refused (digest pin)" sx "f=/usr/local/lib/edtech/${s% *}; cp -a \$f /tmp/pin.bak && echo '# tampered' >> \$f && ! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/$s\" < /dev/null > /dev/null 2>&1; rc=\$?; cp -a /tmp/pin.bak \$f; exit \$rc"
done
expect "rejected requests are logged to syslog" sx "grep -c 'edtech-ops.*rejected' /var/log/auth.log | grep -qv '^0$'"
out=$(ssh "${SSH_OPTS[@]}" -tt edtech-ops@127.0.0.1 'deploy v1.0.0 --dry-run' < /dev/null 2>&1)
if grep -q 'PTY allocation request failed' <<< "$out"; then pass "pty request refused"; else fail "pty request refused ($out)"; fi
echo test > "$WORK/upload.txt"
expect "scp (sftp protocol) refused" bash -c "! scp -q -P $PORT -i $WORK/cp_key -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $WORK/upload.txt edtech-ops@127.0.0.1:/tmp/up1"
expect "scp (legacy protocol) refused" bash -c "! scp -O -q -P $PORT -i $WORK/cp_key -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $WORK/upload.txt edtech-ops@127.0.0.1:/tmp/up2"
expect "sftp refused" bash -c "! (echo 'ls /' | sftp -q -b - -P $PORT -i $WORK/cp_key -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null edtech-ops@127.0.0.1)"
expect "no file arrived through scp" sx "[ ! -e /tmp/up1 ] && [ ! -e /tmp/up2 ]"
# The session must authenticate and stay up (else the check would pass vacuously); nothing may come through.
ssh "${SSH_OPTS[@]}" -o LogLevel=INFO -N -L 127.0.0.1:15999:127.0.0.1:5000 edtech-ops@127.0.0.1 2> "$WORK/fwd.err" & fwd=$!
sleep 3; fwd_out=$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:15999/v2/ 2>&1); fwd_rc=$?
if kill "$fwd" 2>/dev/null; then alive=yes; else alive=no; fi; wait "$fwd" 2>/dev/null
if [ "$alive" = yes ] && [ "$fwd_rc" -ne 0 ] && [ "$fwd_out" = 000 ]; then pass "local port forwarding refused (session up, nothing forwarded; ssh: $(tr '\n' ' ' < "$WORK/fwd.err"))"
else fail "local port forwarding refused (alive=$alive curl rc=$fwd_rc http=$fwd_out; $(cat "$WORK/fwd.err"))"; fi
expect "remote port forwarding refused" bash -c "! timeout 15 ssh ${SSH_OPTS[*]} -o ExitOnForwardFailure=yes -N -R 127.0.0.1:15998:127.0.0.1:22 edtech-ops@127.0.0.1"

# ── deploy.sh ────────────────────────────────────────────────────────────────────────────────────────────────
say "deploy.sh argument validation (direct, as root: second line of defence)"
for bad in "1.0.0" "v1.0" "v1.0.0;id" "v1.0.0 x" "latest" "" "v1.0.0-test.1" "--dry-run" "--below-features-floor" "--allow-downgrade"; do
  sx "/usr/local/lib/edtech/deploy.sh '$bad' > /dev/null"; rc=$?
  if [ $rc -eq 2 ]; then pass "deploy.sh rejects '$bad' (exit 2)"; else fail "deploy.sh rejects '$bad' (rc=$rc)"; fi
done
sx "/usr/local/lib/edtech/deploy.sh v1.0.0 --dry-run --x > /dev/null"; rc=$?; [ $rc -eq 2 ] && pass "deploy.sh rejects an unknown argument" || fail "deploy.sh rejects an unknown argument (rc=$rc)"
sx "/usr/local/lib/edtech/deploy.sh v1.0.0 --dry-run --allow-downgrade --allow-downgrade > /dev/null"; rc=$?; [ $rc -eq 2 ] && pass "deploy.sh rejects a repeated --allow-downgrade" || fail "deploy.sh rejects a repeated --allow-downgrade (rc=$rc)"

# token sampler: process arguments and environments on the server, several times a second, during deploys
sampler() {
  while [ -f "$WORK/sampling" ]; do
    docker exec "$SRV" sh -c 'ps -eo args; for p in /proc/[0-9]*; do tr "\0" "\n" < $p/environ 2>/dev/null; tr "\0" " " < $p/cmdline 2>/dev/null; echo; done' 2>/dev/null \
      | grep -F -c -- "$TOKEN" >> "$WORK/sampler.hits"
    echo >> "$WORK/sampler.samples"
  done
}
touch "$WORK/sampling"; sampler & SAMPLER=$!

say "dry-run changes nothing"
rc=$(deploy_rc dryrun "deploy v1.0.0 --dry-run")
[ "$rc" = 0 ] && grep -q '"status":"dry-run"' "$WORK/dryrun.jsonl" && pass "dry-run: exit 0, plan printed" || fail "dry-run (rc=$rc)"
expect "dry-run: no state directory, no backup created" sx "[ ! -e $APP/.deploy ] && [ ! -e /root/backups ]"
# Contract (DEPLOY_SCRIPT.md, "fresh on the result line"): the panel reads a fresh server from "fresh":true on a dry-run
# result with exit 0. "previous":"none" is not that signal: states A and B below also print it while a release may run.
expect "fresh server dry-run: exit 0, previous \"none\", fresh true" result_is "$WORK/dryrun.jsonl" 0 true none true
expect "dry-run with images missing: exit 0, gate not run (images not local), result field gate" python3 - "$WORK/dryrun.jsonl" <<'PY2'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
gate = [l for l in lines if l['step'] == 'migration_gate']
assert gate and gate[0]['status'] == 'planned' and 'gate not run: images not local' in gate[0]['output'], gate
assert lines[-1]['step'] == 'result' and lines[-1]['exit_code'] == 0 and lines[-1]['gate'] == 'not run: images not local', lines[-1]
PY2
expect "dry-run with images missing: nothing pulled (no edtech-* image of v1.0.0 on the server)" sx "! docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -q 'edtech-.*:v1.0.0'"

say "fresh: never true when anything was deployed (states A, B, C, D written by hand, then removed)"
# A: a first deploy interrupted after the switch (in_progress, empty previous, no current_version). A dry-run skips
# the recovery and says previous "none"; fresh must be false.
sx "mkdir -m 700 $APP/.deploy && printf 'target=v1.0.0\nprevious=\nbackup=\nphase=switch\nat=x\n' > $APP/.deploy/in_progress"
rc=$(deploy_rc freshA "deploy v1.0.0 --dry-run")
expect "state A (in_progress, target v1.0.0, empty previous, no current_version): exit 0, previous none, fresh false" result_is "$WORK/freshA.jsonl" 0 true none false
# B: a first deploy that failed after the switch (exit 21): only history.jsonl records it.
sx "rm -rf $APP/.deploy && mkdir -m 700 $APP/.deploy && printf '%s\n' '{\"at\":\"x\",\"from\":\"none\",\"to\":\"v1.0.0\",\"result\":\"failed_no_rollback\",\"backup\":\"\"}' > $APP/.deploy/history.jsonl"
rc=$(deploy_rc freshB "deploy v1.0.0 --dry-run")
expect "state B (history.jsonl with failed_no_rollback, no current_version): exit 0, previous none, fresh false" result_is "$WORK/freshB.jsonl" 0 true none false
# C: a current_version with no v, digit or dot (read_state strips it to ""): corrupt, not "no release".
sx "rm -rf $APP/.deploy && mkdir -m 700 $APP/.deploy && printf 'garbage\n' > $APP/.deploy/current_version"
rc=$(deploy_rc freshC "deploy v1.0.0 --dry-run")
[ "$rc" = 4 ] && grep -q 'state file current_version is corrupt' "$WORK/freshC.jsonl" && pass "state C (junk current_version): preflight exit 4, corrupt" || fail "state C junk current_version (rc=$rc)"
expect "state C: result exit 4, fresh false" result_is "$WORK/freshC.jsonl" 4 true none false
# D: a features_floor with no v, digit or dot strips to "" too: corrupt, never "no floor" (which would lift the guard).
sx "rm -rf $APP/.deploy && mkdir -m 700 $APP/.deploy && printf 'garbage\n' > $APP/.deploy/features_floor"
rc=$(deploy_rc freshD "deploy v1.0.0 --dry-run")
[ "$rc" = 4 ] && grep -q 'state file features_floor is corrupt' "$WORK/freshD.jsonl" && pass "state D (junk features_floor): preflight exit 4, corrupt" || fail "state D junk features_floor (rc=$rc)"
expect "state D: result exit 4, fresh false" result_is "$WORK/freshD.jsonl" 4 true none false
sx "rm -rf $APP/.deploy"
expect "states A-D removed: the server is fresh again" sx "[ ! -e $APP/.deploy ]"

# A docker wrapper ahead of /usr/bin/docker in deploy.sh's PATH: fakes the Compose version or a failing `image rm`
# only while its flag file exists; otherwise it is transparent.
sx "printf '%s\n' '#!/bin/sh' \
  'if [ -e /tmp/fake-compose-version ] && [ \"\$1\" = compose ] && [ \"\$2\" = version ]; then cat /tmp/fake-compose-version; exit 0; fi' \
  'if [ -e /tmp/fake-rm-fail ] && [ \"\$1\" = image ] && [ \"\$2\" = rm ]; then echo \"simulated rm failure\" >&2; exit 1; fi' \
  'exec /usr/bin/docker \"\$@\"' > /usr/local/bin/docker && chmod 755 /usr/local/bin/docker"

say "preflight: Docker Compose version compared numerically (minimum 2.17.0)"
# <fake `docker compose version --short` output>:<expected exit of a dry-run>:<expected message (exit 4 only)>
for case in "2.9.0:4:Docker Compose 2.9.0 is older than 2.17.0" "2.16.0:4:Docker Compose 2.16.0 is older than 2.17.0" \
            "2.17.0:0:" "2.100.0:0:" "v2.29.1:0:" "2.29.1-desktop.1:0:" ":4:cannot read the Docker Compose version" \
            "not-a-version:4:cannot read the Docker Compose version"; do
  ver=${case%%:*}; rest=${case#*:}; want=${rest%%:*}; msg=${rest#*:}
  sx "printf '%s' '$ver' > /tmp/fake-compose-version"
  rc=$(deploy_rc composever "deploy v1.0.0 --dry-run")
  if [ "$rc" = "$want" ] && { [ "$want" = 0 ] || grep -q "$msg" "$WORK/composever.jsonl"; }; then pass "Compose '${ver:-<empty>}': exit $rc as expected"
  else fail "Compose '${ver:-<empty>}': exit $rc, expected $want"; fi
done
sx "rm -f /tmp/fake-compose-version"

say "preflight: PLATFORM_VERSION set in .env -> exit 4"
for line in "PLATFORM_VERSION=v1.0.0" "export PLATFORM_VERSION=v1.0.0"; do
  sx "echo '$line' >> $APP/.env"
  rc=$(deploy_rc pvenv "deploy v1.0.0 --dry-run")
  sx "sed -i '/PLATFORM_VERSION/d' $APP/.env"
  [ "$rc" = 4 ] && grep -q 'PLATFORM_VERSION is set in' "$WORK/pvenv.jsonl" && pass "'$line' in .env: preflight exit 4" || fail "'$line' in .env (rc=$rc)"
done
expect ".env restored (no PLATFORM_VERSION line left)" sx "! grep -q PLATFORM_VERSION $APP/.env"

say "preflight: deploy_sh_sha256 and compose_sha256 (P4) are the installed files' sha256"
rc=$(deploy_rc hashes "deploy v1.0.0 --dry-run")
[ "$rc" = 0 ] && pass "dry-run for the hashes: exit 0" || fail "dry-run for the hashes (rc=$rc)"
sx "sha256sum /usr/local/lib/edtech/deploy.sh $APP/docker-compose.prod.yml" > "$WORK/hashes.want" 2>> "$LOG"
expect "preflight line: deploy_sh_sha256 = sha256sum of the installed deploy.sh (= this checkout's), compose_sha256 = sha256sum of $APP/docker-compose.prod.yml; every line still JSON; no other line has them" \
  python3 - "$WORK/hashes.jsonl" "$WORK/hashes.want" "$ROOT/scripts/server/deploy.sh" "$APP" <<'PY2'
import hashlib, json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
want = dict((p, h) for h, p in (l.split() for l in open(sys.argv[2]) if l.strip()))
pre = lines[0]
assert pre['step'] == 'preflight' and pre['status'] == 'ok', pre
assert pre['deploy_sh_sha256'] == want['/usr/local/lib/edtech/deploy.sh'], (pre, want)
assert pre['deploy_sh_sha256'] == hashlib.sha256(open(sys.argv[3], 'rb').read()).hexdigest(), pre
assert pre['compose_sha256'] == want[sys.argv[4] + '/docker-compose.prod.yml'], (pre, want)
assert all(len(pre[k]) == 64 for k in ('deploy_sh_sha256', 'compose_sha256')), pre
assert pre['release_signature'] == 'not_pinned' and 'WARNING: unsigned release (no release key pinned' in pre['output'], pre
assert not any('deploy_sh_sha256' in l or 'compose_sha256' in l for l in lines[1:]), lines[1:]
PY2
expect "a failed preflight (PLATFORM_VERSION in .env) still carries both hashes, and release_signature not_checked" python3 - "$WORK/pvenv.jsonl" "$WORK/hashes.jsonl" <<'PY2'
import json, sys
fail = json.loads(open(sys.argv[1]).readline()); ok = json.loads(open(sys.argv[2]).readline())
assert fail['step'] == 'preflight' and fail['exit_code'] == 4, fail
assert (fail['deploy_sh_sha256'], fail['compose_sha256']) == (ok['deploy_sh_sha256'], ok['compose_sha256']), (fail, ok)
assert fail['release_signature'] == 'not_checked', fail
PY2

say "first deploy v1.0.0 (registry pull with the token on stdin)"
rc=$(deploy_rc first "deploy v1.0.0" token)
[ "$rc" = 0 ] && pass "deploy v1.0.0: success (exit 0)" || fail "deploy v1.0.0 (rc=$rc)"
expect "first real deploy: result dry_run false, exit 0, previous none, fresh true (audit: computed before any state)" result_is "$WORK/first.jsonl" 0 false none true
expect "one JSON line per step, each with step/status/start/end/duration_ms/exit_code/output" python3 - "$WORK/first.jsonl" <<'PY'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
keys = {'step', 'status', 'start', 'end', 'duration_ms', 'exit_code', 'output'}
steps = [l for l in lines if l['step'] != 'result']
assert steps and all(keys <= set(l) for l in steps), steps
assert [l['step'] for l in steps][:5] == ['preflight', 'images', 'verify_images', 'features_trust', 'backup'], [l['step'] for l in steps]
assert lines[-1]['step'] == 'result' and lines[-1]['exit_code'] == 0
PY
expect "images step logged in, pulled and logged out" grep -q 'logged out; credential directory removed' "$WORK/first.jsonl"
expect "detailed health reports v1.0.0" sx "cd $APP && PLATFORM_VERSION=v1.0.0 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.0\"'"
expect "state: current_version v1.0.0" sx "[ \"\$(cat $APP/.deploy/current_version)\" = v1.0.0 ]"

say "signed features: no file (every server today) -> the stack runs, every feature OFF"
FEATURES_GET='import urllib.request as u; print(u.urlopen(u.Request("http://127.0.0.1:8000/api/features/", headers={"Host": "api.test.example", "X-Forwarded-Proto": "https"})).read().decode())'
expect "no flags file: /etc/edtech/features exists and is empty (setup created it); django and worker mount it read-only" sx "[ -d /etc/edtech/features ] && [ -z \"\$(ls -A /etc/edtech/features)\" ] && cd $APP && for s in django worker; do PLATFORM_VERSION=v1.0.0 docker compose -f docker-compose.prod.yml exec -T \$s sh -c 'test -d /run/edtech/features && ! touch /run/edtech/features/probe 2>/dev/null' || exit 1; done"
expect "no flags file: /api/features/ answers []" sx "cd $APP && PLATFORM_VERSION=v1.0.0 docker compose -f docker-compose.prod.yml exec -T django python -c '$FEATURES_GET' | grep -qx '\[\]'"
expect "no flags file: features_status exits 0, every feature OFF" sx "cd $APP && PLATFORM_VERSION=v1.0.0 docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status | grep -q 'no flags file: every feature is OFF'"
# A bad file stays in place through the next deploy: it must never stop the stack or switch anything on.
sx "echo not-a-signed-file > /etc/edtech/features/features.json && chmod 644 /etc/edtech/features/features.json" >> "$LOG"

say "deploy v1.0.1 (normal upgrade)"
rc=$(deploy_rc up101 "deploy v1.0.1" token)
[ "$rc" = 0 ] && pass "deploy v1.0.1: success" || fail "deploy v1.0.1 (rc=$rc)"
expect "bad flags file: v1.0.1 started anyway and /api/features/ answers []" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python -c '$FEATURES_GET' | grep -qx '\[\]'"
expect "bad flags file: features_status exits 1 (INVALID)" sx "cd $APP && out=\$(PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status); rc=\$?; [ \$rc = 1 ] && printf '%s' \"\$out\" | grep -q INVALID"
sx "rm -f /etc/edtech/features/features.json" >> "$LOG"
expect "flags file removed: features_status exits 0 again" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status > /dev/null"
expect "backup verified with pg_restore --list, media archived, env/config/compose copied" bash -c "grep -q 'db.dump verified: pg_restore --list' $WORK/up101.jsonl && docker exec $SRV bash -c 'b=\$(cat /root/backups/LATEST); for f in db.dump media.tgz .env .env.prod client-config.json docker-compose.prod.yml previous_version; do [ -s \$b/\$f ] || exit 1; done; [ \$(stat -c %a \$b) = 700 ] && [ \$(stat -c %a \$b/.env.prod) = 600 ] && [ \"\$(cat \$b/previous_version)\" = v1.0.0 ]'"
expect "state: current v1.0.1, previous v1.0.0" sx "[ \"\$(cat $APP/.deploy/current_version)\" = v1.0.1 ] && [ \"\$(cat $APP/.deploy/previous_version)\" = v1.0.0 ]"

say "re-run v1.0.1: idempotent"
rc=$(deploy_rc rerun "deploy v1.0.1")
[ "$rc" = 0 ] && grep -q '"status":"unchanged"' "$WORK/rerun.jsonl" && ! grep -q '"step":"backup"' "$WORK/rerun.jsonl" \
  && pass "re-run of the running version: exit 0, unchanged, no backup, no token needed" || fail "re-run (rc=$rc)"

say "set-stage live over SSH against the running app: its real purge command answers (no demo data here)"
sx "cp -a /etc/edtech/deploy.conf /tmp/ss.conf && sed -i '/^EDTECH_STAGE=/d' /etc/edtech/deploy.conf && echo EDTECH_STAGE=uat >> /etc/edtech/deploy.conf"
ss_run "$C" live; [ "$ss" = "0 set live None" ] && sx "grep -qx EDTECH_STAGE=live /etc/edtech/deploy.conf" && pass "set-stage live with the running app: set" || fail "set-stage live with the running app ($ss)"
sx "cp -a /tmp/ss.conf /etc/edtech/deploy.conf && rm /tmp/ss.conf"

say "deploy v1.0.2: health fails after the switch -> automatic rollback to v1.0.1"
rc=$(deploy_rc broken "deploy v1.0.2" token)
[ "$rc" = 20 ] && grep -q '"status":"rolled_back"' "$WORK/broken.jsonl" && pass "failed health: exit 20, rolled back" || fail "failed health (rc=$rc)"
expect "after rollback: v1.0.1 healthy, state unchanged" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.1\"' && [ \"\$(cat .deploy/current_version)\" = v1.0.1 ]"
expect "no automatic database restore (no restore step, rows untouched)" bash -c "! grep -qi 'pg_restore -d\|restore_db\|\"step\":\"restore' $WORK/broken.jsonl"

say "client-config show and set over SSH on the running stack: the real app checks, the real containers restart"
cc_field() { python3 -c 'import json, sys; v = json.loads(open(sys.argv[1]).read().splitlines()[-1])
for k in sys.argv[2].split("."): v = v[k]
print(v)' "$WORK/$1.out" "$2"; }
cc_run() {  # cc_run <name> <show|set> <request line> : sets rc
  printf '%s\n' "$3" | ops "client-config $2" > "$WORK/$1.out" 2> "$WORK/$1.err"; rc=$?
  { echo "--- $1 rc=$rc"; cat "$WORK/$1.out" "$WORK/$1.err"; } >> "$LOG"
}
cc_set() { printf '%s,"expect_sha256":"%s","payment":{"instapay":null,"wallet":%s,"instructions":null},"contact":{"phone":%s,"whatsapp":null,"email":null,"address":null,"address_en":null}}' "$(cc_head "$C")" "$1" "$2" "$3"; }
cc_env() { docker exec -i "$SRV" bash -c "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml $1"; }
sx "cp -p $APP/client-config.json /tmp/cc.first"
cc_run ccshow show "$(cc_head "$C")}"
[ $rc -eq 0 ] && [ "$(cc_field ccshow status) $(cc_field ccshow open_timed_exams) $(cc_field ccshow contact.phone)" = "ok 0 None" ] && pass "client-config show: ok, no exam open, nothing set" || fail "client-config show on the stack (rc=$rc)"
old_ids=$(cc_env "ps -q frontend dashboard pgdb redis" < /dev/null | sort)
cc_run ccset set "$(cc_set "$(cc_field ccshow sha256)" '"01000000009"' '"0100 000 0009"')"
[ $rc -eq 0 ] && [ "$(cc_field ccset status) $(cc_field ccset restarted) $(cc_field ccset contact.phone)" = "updated True 0100 000 0009" ] && pass "client-config set: updated, the backend restarted and healthy" || fail "client-config set on the stack (rc=$rc)"
cc_env "exec -T django python -" > "$WORK/ccsite.out" 2>&1 <<'PY'
import json, urllib.request
q = urllib.request.Request('http://127.0.0.1:8000/api/client-config/', headers={'Host': 'api.test.example', 'X-Forwarded-Proto': 'https'})
print(json.load(urllib.request.urlopen(q, timeout=10)).get('contact'))
PY
cc_env "exec -T django python manage.py shell -c 'from django.conf import settings; print(settings.CLIENT[\"PAYMENT\"][\"WALLET\"])'" < /dev/null >> "$WORK/ccsite.out" 2>&1
grep -q "'phone': '0100 000 0009'" "$WORK/ccsite.out" && grep -qx 01000000009 "$WORK/ccsite.out" && pass "client-config set: the site's own endpoint gives the new phone, the app has the new wallet" || fail "client-config set: the site does not show it ($(cat "$WORK/ccsite.out"))"
[ "$(cc_env "ps -q frontend dashboard pgdb redis" < /dev/null | sort)" = "$old_ids" ] && [ -n "$old_ids" ] && pass "client-config set: the sites, the database and redis were not touched" || fail "client-config set touched another container"
cc_run ccsame set "$(cc_set "$(cc_field ccset sha256)" '"01000000009"' '"0100 000 0009"')"
[ $rc -eq 0 ] && [ "$(cc_field ccsame status) $(cc_field ccsame restarted)" = "unchanged False" ] && pass "client-config set, the same values: unchanged, no restart" || fail "client-config set, the same (rc=$rc)"
cc_run ccbad set "$(cc_set "$(cc_field ccset sha256)" null '"٠١٠٠٠٠٠٠٠٠٩"')"
[ $rc -eq 2 ] && [ "$(cc_field ccbad reason) $(cc_field ccbad field)" = "arabic_digits contact.phone" ] && pass "client-config set, Arabic digits: refused by the app, the field named" || fail "client-config set, Arabic digits (rc=$rc)"
cc_run ccnull set "$(cc_set "$(cc_field ccset sha256)" null null)"
[ $rc -eq 0 ] && [ "$(cc_field ccnull status) $(cc_field ccnull contact.phone)" = "updated None" ] && pass "client-config set, all empty: updated, both blocks gone" || fail "client-config set, all null (rc=$rc)"
expect "client-config: nothing left over; owner and mode kept" sx "! ls -A $APP $APP/.deploy | grep -qE 'client-config\\.(json\\.|pending)' && [ \"\$(stat -c '%u:%g %a' $APP/client-config.json)\" = \"\$(stat -c '%u:%g %a' /tmp/cc.first)\" ]"
sx "cat /tmp/cc.first > $APP/client-config.json && rm /tmp/cc.first"

say "CLIENT_SLUG in backend/.env.prod differs from .env -> check_deploy aborts BEFORE the switch"
sx "echo CLIENT_SLUG=not-$C >> $APP/backend/.env.prod"
rc=$(deploy_rc slug "deploy v1.0.3" token)
sx "sed -i '/^CLIENT_SLUG=/d' $APP/backend/.env.prod"
[ "$rc" = 12 ] && grep -q '"step":"check_deploy","status":"failed"' "$WORK/slug.jsonl" && ! grep -q '"step":"migration_gate"' "$WORK/slug.jsonl" && ! grep -q '"step":"switch"' "$WORK/slug.jsonl" \
  && pass "slug mismatch: exit 12 at check_deploy, no gate, no switch" || fail "slug mismatch (rc=$rc)"
expect "check_deploy output names the mismatch (the one-off container got DEPLOY_CLIENT_SLUG)" grep -q "CLIENT_SLUG mismatch: backend env says 'not-$C', compose .env says '$C'" "$WORK/slug.jsonl"
expect "after the slug abort: v1.0.1 still serving, state unchanged" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.1\"' && [ \"\$(cat .deploy/current_version)\" = v1.0.1 ]"

say "contact details in client-config.json and a release that does not know them -> check_deploy aborts BEFORE the switch"
sx "cp -p $APP/client-config.json /tmp/cc.keep && echo '{\"flags\": {}, \"settings\": {\"contact\": {\"phone\": \"0100\"}}}' > $APP/client-config.json"
rc=$(deploy_rc contact "deploy v1.0.3" token)
sx "cat /tmp/cc.keep > $APP/client-config.json && rm /tmp/cc.keep"
[ "$rc" = 12 ] && grep -q '"step":"check_deploy","status":"failed"' "$WORK/contact.jsonl" && grep -q 'unknown setting(s): contact' "$WORK/contact.jsonl" && ! grep -q '"step":"switch"' "$WORK/contact.jsonl" \
  && pass "contact details unknown to the release: exit 12 at check_deploy, named, no switch" || fail "contact details unknown to the release (rc=$rc)"

say "deploy v1.0.3: unreviewed migration -> gate aborts BEFORE the switch"
rc=$(deploy_rc gate "deploy v1.0.3" token)
[ "$rc" = 13 ] && grep -q '"step":"migration_gate","status":"failed"' "$WORK/gate.jsonl" && ! grep -q '"step":"switch"' "$WORK/gate.jsonl" && ! grep -q '"step":"migrate"' "$WORK/gate.jsonl" \
  && pass "incompatible migration: exit 13, no migrate, no switch" || fail "gate (rc=$rc)"
expect "gate output names the blocked migration" grep -q 'core.0002_gate_test' "$WORK/gate.jsonl"
say "dry-run of v1.0.3 (images now local): the dry-run runs the gate and reports the blocking migration"
expect "v1.0.3 images are local after the aborted deploy" sx "docker image inspect $REG/edtech-backend:v1.0.3 $REG/edtech-frontend-$C:v1.0.3 $REG/edtech-dashboard-$C:v1.0.3 > /dev/null"
snapshot() { sx "docker ps -aq --no-trunc | sort; echo images:; docker image ls -q --no-trunc | sort -u; echo state:; cd $APP/.deploy && for f in *; do [ \"\$f\" = deploy.lock ] || sha256sum \"\$f\"; done; echo backups:; ls /root/backups"; }
snapshot > "$WORK/snap-gate-before.txt"
rc=$(deploy_rc gatedry "deploy v1.0.3 --dry-run")
snapshot > "$WORK/snap-gate-after.txt"
[ "$rc" = 13 ] && pass "dry-run v1.0.3: exit 13 (the gate would block)" || fail "dry-run v1.0.3: exit $rc, expected 13"
expect "dry-run v1.0.3: the gate step ran, names core.0002_gate_test; result gate=blocked; no backup/switch/migrate steps" python3 - "$WORK/gatedry.jsonl" <<'PY2'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
gate = [l for l in lines if l['step'] == 'migration_gate']
assert gate and gate[0]['status'] == 'failed' and gate[0]['exit_code'] == 13 and 'core.0002_gate_test' in gate[0]['output'], gate
steps = {l['step']: l['status'] for l in lines}
assert all(steps.get(s) in (None, 'planned') for s in ('backup', 'migrate', 'switch')), steps
order = [l['step'] for l in lines]
assert order.index('backup') > order.index('verify_images') and order.index('backup') > order.index('features_trust') and order.index('backup') < order.index('dependencies'), order
assert lines[-1]['step'] == 'result' and lines[-1]['status'] == 'dry-run' and lines[-1]['exit_code'] == 13 and lines[-1]['gate'] == 'blocked', lines[-1]
PY2
expect "dry-run v1.0.3: no container, image, state file or backup changed (the one-off gate container was removed)" diff "$WORK/snap-gate-before.txt" "$WORK/snap-gate-after.txt"
expect "migration not applied; v1.0.1 still serving" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T pgdb psql -U lms -d lms -tAc \"select count(*) from django_migrations where app='core' and name='0002_gate_test'\" | grep -qx 0 && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.1\"'"

say "dry-run of the running v1.0.1 (images local): the gate runs and passes, nothing is kept"
snapshot > "$WORK/snap-dry-before.txt"
rc=$(deploy_rc normaldry "deploy v1.0.1 --dry-run")
snapshot > "$WORK/snap-dry-after.txt"
[ "$rc" = 0 ] && grep -q '"step":"migration_gate","status":"ok"' "$WORK/normaldry.jsonl" && grep -q '"gate":"passed"' "$WORK/normaldry.jsonl" \
  && pass "dry-run v1.0.1: exit 0, gate ran and passed (result gate=passed)" || fail "dry-run v1.0.1 (rc=$rc)"
expect "dry-run v1.0.1: no container, image, state file or backup changed" diff "$WORK/snap-dry-before.txt" "$WORK/snap-dry-after.txt"
expect "dry-run with a recorded release: exit 0, previous = current_version (v1.0.1), fresh false" result_is "$WORK/normaldry.jsonl" 0 true v1.0.1 false
expect "dry-run v1.0.1: no new deploy-log line (a dry-run writes no log)" bash -c "! grep -q '\"dry_run\":true' <(docker exec $SRV cat $APP/.deploy/deploy-log.jsonl)"

say "logout always runs: failed pull, wrong token"
predeploys() {  # the predeploy-* folders and LATEST in deploy.sh's BACKUP_DIR (deploy.conf, else /root/backups)
  sx "d=\$(sed -n 's/^BACKUP_DIR=//p' /etc/edtech/deploy.conf); d=\${d:-/root/backups}; ls -d \$d/predeploy-* 2>/dev/null | sort; echo \"LATEST: \$(cat \$d/LATEST 2>/dev/null)\""
}
predeploys > "$WORK/bk-before-11.txt"
rc=$(deploy_rc missing "deploy v1.0.9" token)
[ "$rc" = 11 ] && grep -q 'logged out; credential directory removed' "$WORK/missing.jsonl" && pass "pull failure: exit 11, logged out" || fail "pull failure (rc=$rc)"
saved=$TOKEN; TOKEN=wrong-token-value-123456; rc=$(deploy_rc wrongtoken "deploy v1.0.9" token); TOKEN=$saved
[ "$rc" = 11 ] && grep -q 'logged out' "$WORK/wrongtoken.jsonl" && pass "wrong token: exit 11, logged out" || fail "wrong token (rc=$rc)"
rc=$(deploy_rc notoken "deploy v1.0.9")
[ "$rc" = 11 ] && pass "missing images and no token: exit 11" || fail "no token (rc=$rc)"
predeploys > "$WORK/bk-after-11.txt"
expect "the three exit-11 runs took no predeploy backup (no backup step line, no new predeploy-*, LATEST unchanged)" bash -c "! grep -q '\"step\":\"backup\"' '$WORK/missing.jsonl' '$WORK/wrongtoken.jsonl' '$WORK/notoken.jsonl' && diff '$WORK/bk-before-11.txt' '$WORK/bk-after-11.txt'"
expect "no credential directory left in /dev/shm or /run; root has no registry login" sx "! ls -d /dev/shm/edtech-deploy.* /run/edtech-deploy.* 2>/dev/null | grep -q . && ! grep -q localhost:5000 /root/.docker/config.json 2>/dev/null"

say "docker load fallback: v1.0.4 loaded locally, deployed without any token"
docker save "$REG/edtech-backend:v1.0.4" "$REG/edtech-frontend-$C:v1.0.4" "$REG/edtech-dashboard-$C:v1.0.4" | docker exec -i "$SRV" docker load -q >> "$LOG"
rc=$(deploy_rc loaded "deploy v1.0.4")
[ "$rc" = 0 ] && grep -q 'present locally (loaded): no registry login' "$WORK/loaded.jsonl" && pass "loaded images: no login, deployed v1.0.4" || fail "loaded images (rc=$rc)"

say "image prune: after a healthy deploy only the current and previous tags remain"
expect "prune is the last step before the result, status ok, removed the 9 old tags (v1.0.0, v1.0.2, v1.0.3 x 3 repositories)" python3 - "$WORK/loaded.jsonl" <<'PY'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
assert lines[-2]['step'] == 'prune' and lines[-2]['status'] == 'ok', lines[-2]
assert 'removed 9 tag(s)' in lines[-2]['output'], lines[-2]['output']
assert lines[-1]['step'] == 'result' and lines[-1]['status'] == 'deployed' and lines[-1]['exit_code'] == 0
PY
expect "each of the 3 repositories keeps exactly v1.0.1 (previous) and v1.0.4 (current)" sx "for r in $REG/edtech-backend $REG/edtech-frontend-$C $REG/edtech-dashboard-$C; do [ \"\$(docker image ls --format '{{.Tag}}' \$r | sort | tr '\n' ' ')\" = 'v1.0.1 v1.0.4 ' ] || exit 1; done"
expect "postgres, redis and other images untouched" sx "docker image inspect postgres:17.2 redis:7.4-alpine registry:2 > /dev/null"

say "downgrade guard (P5): a requested target older than the running version is refused"
rc=$(deploy_rc down "deploy v1.0.1")
[ "$rc" = 4 ] && grep -q 'v1.0.1 is older than the running version v1.0.4' "$WORK/down.jsonl" && ! grep -q '"step":"backup"' "$WORK/down.jsonl" \
  && pass "deploy v1.0.1 while v1.0.4 runs: preflight exit 4, the reason named, no backup" || fail "downgrade refused (rc=$rc)"
rc=$(deploy_rc downdry "deploy v1.0.1 --dry-run")
[ "$rc" = 4 ] && grep -q 'older than the running version v1.0.4' "$WORK/downdry.jsonl" && pass "dry-run of the downgrade: exit 4 too" || fail "dry-run downgrade (rc=$rc)"
# Pinned, NOT a signal: preflight refuses before PREVIOUS is set, so a non-zero dry-run says "none" while v1.0.4 runs.
expect "dry-run of the downgrade: exit 4, previous \"none\" although v1.0.4 runs, fresh false" result_is "$WORK/downdry.jsonl" 4 true none false
expect "edtech-ops' sudo rule with --allow-downgrade: deploy.sh exit 2 (root shell only)" sx "su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/deploy.sh v1.0.1 --allow-downgrade' > /tmp/dg.out 2>&1; rc=\$?; [ \$rc = 2 ] && grep -q 'root shell only' /tmp/dg.out"
expect "after the refusals: v1.0.4 still recorded" sx "[ \"\$(cat $APP/.deploy/current_version)\" = v1.0.4 ]"
rc=$(deploy_rc same104 "deploy v1.0.4")
[ "$rc" = 0 ] && grep -q '"status":"unchanged"' "$WORK/same104.jsonl" && pass "the same version again: allowed (exit 0, unchanged)" || fail "same version (rc=$rc)"

say "image prune failure: a warning, exit code 0, no rollback (the root-shell downgrade override back to v1.0.1)"
sx "docker tag $REG/edtech-backend:v1.0.4 $REG/edtech-backend:v0.9.9 && touch /tmp/fake-rm-fail"
rc=$(root_rc prunefail "v1.0.1 --allow-downgrade")
sx "rm -f /tmp/fake-rm-fail"
expect "root shell --allow-downgrade: a warning in preflight and one override line, also in deploy-log.jsonl" bash -c "grep -q 'v1.0.1 is older than the running version v1.0.4 (--allow-downgrade given from the root shell)' $WORK/prunefail.jsonl && grep -q '\"step\":\"override\",\"status\":\"warning\".*--allow-downgrade: v1.0.1 is older than the running version v1.0.4' $WORK/prunefail.jsonl && docker exec $SRV grep -q '\"step\":\"override\".*--allow-downgrade' $APP/.deploy/deploy-log.jsonl && docker exec $SRV grep -q 'edtech-deploy.*root-shell override for v1.0.1' /var/log/auth.log"
[ "$rc" = 0 ] && grep -q '"step":"prune","status":"warning"' "$WORK/prunefail.jsonl" && grep -q '"step":"result","status":"deployed"' "$WORK/prunefail.jsonl" \
  && grep -q 'warning: image prune failed' "$WORK/prunefail.jsonl" && ! grep -q '"step":"rollback' "$WORK/prunefail.jsonl" \
  && pass "prune failure: exit 0, status deployed, prune step 'warning', no rollback" || fail "prune failure (rc=$rc)"
expect "after the prune failure: v1.0.1 serving and recorded" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.1\"' && [ \"\$(cat .deploy/current_version)\" = v1.0.1 ]"
sx "docker image rm $REG/edtech-backend:v0.9.9 > /dev/null; rm -f /usr/local/bin/docker"

say "deploy/backup.sh on an image-based server: PLATFORM_VERSION from .deploy/current_version"
sx "mkdir -p $APP/deploy"
docker cp "$ROOT/deploy/backup.sh" "$SRV:$APP/deploy/backup.sh"
expect "nightly backup: exit 0 ('backup ok')" sx "BACKUP_DIR=/root/nightly-image $APP/deploy/backup.sh > /tmp/nb-image.log 2>&1 && grep -q 'backup ok' /tmp/nb-image.log"
expect "its dump restores as a list (pg_restore --list, table data present) and media.tgz holds the media file" sx "d=\$(ls -d /root/nightly-image/nightly-* | tail -n 1) && cd $APP && PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < \$d/db.dump | grep -q 'TABLE DATA' && tar -tzf \$d/media.tgz | grep -qx 'media/lectures/a.txt'"

say "deploy/restore.sh on an image-based server: the backup restores after a NEWER schema (rehearsal 16 Dec)"
docker cp "$ROOT/deploy/restore.sh" "$SRV:$APP/deploy/restore.sh"
RDUMP=$(sx "ls -d /root/nightly-image/nightly-* | tail -n 1")
PGQ="cd $APP && PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T pgdb psql -U lms -d lms -tAc"
m0=$(sx "$PGQ 'SELECT count(*) FROM django_migrations'")
# what a newer release leaves behind: a table with a foreign key on an old table (the old --clean could not drop
# accounts_user then, and stopped half-way) and a migration row
sx "$PGQ \"CREATE TABLE restore_newer (id int PRIMARY KEY, user_id bigint REFERENCES accounts_user(id)); INSERT INTO django_migrations (app, name, applied) VALUES ('restore', '0001_newer', now())\"" >> "$LOG" 2>&1
sx "echo junk > /tmp/junk.dump"
out=$(sx "echo lms | BACKUP_DIR=/root/restore-test $APP/deploy/restore.sh /tmp/junk.dump 2>&1"); rc=$?
if [ "$rc" -ne 0 ] && grep -q 'not a readable pg_dump archive; nothing changed' <<< "$out"; then pass "junk dump: refused before anything (rc $rc)"; else fail "junk dump: rc=$rc ($out)"; fi
out=$(sx "echo nope | BACKUP_DIR=/root/restore-test $APP/deploy/restore.sh $RDUMP/db.dump 2>&1"); rc=$?
if [ "$rc" = 1 ] && grep -q '^aborted' <<< "$out"; then pass "wrong confirmation: aborted (rc 1)"; else fail "wrong confirmation: rc=$rc ($out)"; fi
sx "cp -a $APP/.deploy/current_version /tmp/rcv.bak && : > $APP/.deploy/current_version"
out=$(sx "echo lms | BACKUP_DIR=/root/restore-test $APP/deploy/restore.sh $RDUMP/db.dump 2>&1"); rc=$?
sx "cp -a /tmp/rcv.bak $APP/.deploy/current_version"
if [ "$rc" = 2 ] && grep -q '^restore.sh: .*current_version' <<< "$out"; then pass "empty current_version: exit 2"; else fail "empty current_version: rc=$rc ($out)"; fi
expect "the refused runs changed nothing (newer table there, no safety dump, django running)" sx "[ \"\$($PGQ \"SELECT to_regclass('restore_newer') IS NOT NULL\")\" = t ] && ! ls -d /root/restore-test/prerestore-* > /dev/null 2>&1 && cd $APP && PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml ps --status running --services | grep -qx django"
out=$(sx "echo lms | BACKUP_DIR=/root/restore-test $APP/deploy/restore.sh $RDUMP/db.dump $RDUMP/media.tgz 2>&1"); rc=$?
echo "$out" >> "$LOG"
if [ "$rc" = 0 ] && grep -q '^restore complete' <<< "$out"; then pass "restore over the newer schema: exit 0"; else fail "restore over the newer schema: rc=$rc ($out)"; fi
expect "the newer table and its migration row are gone; django_migrations is the backup's ($m0)" sx "[ \"\$($PGQ \"SELECT to_regclass('restore_newer') IS NULL\")\" = t ] && [ \"\$($PGQ 'SELECT count(*) FROM django_migrations')\" = '$m0' ]"
expect "the safety dump holds the state before the restore (restore_newer) and is private" sx "d=\$(ls -d /root/restore-test/prerestore-*) && [ \"\$(stat -c %a \$d)\" = 700 ] && cd $APP && PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < \$d/db.dump | grep -q 'TABLE public restore_newer'"
expect "media restored (the old folder moved aside)" sx "[ \"\$(cat $APP/backend/media/lectures/a.txt)\" = test-media ] && ls -d $APP/backend/media.before-restore.* > /dev/null"
expect "django healthy again after the restore" sx "cd $APP && for i in \$(seq 1 60); do PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py > /dev/null 2>&1 && exit 0; sleep 2; done; exit 1"
out=$(sx "flock $APP/.deploy/deploy.lock bash -c 'echo lms | BACKUP_DIR=/root/restore-lock $APP/deploy/restore.sh $RDUMP/db.dump' 2>&1"); rc=$?
if [ "$rc" = 3 ] && grep -q 'a deploy is running' <<< "$out" && sx "[ ! -e /root/restore-lock/prerestore-* ]"; then pass "a running deploy (deploy.lock held): refused, exit 3, nothing changed"; else fail "deploy lock: rc=$rc ($out)"; fi
# an earlier run that died between DROP and the restore: the database is gone; the script must still bring it back
sx "cd $APP && export PLATFORM_VERSION=\$(cat .deploy/current_version) && docker compose -f docker-compose.prod.yml stop django worker && docker compose -f docker-compose.prod.yml exec -T pgdb psql -U lms -d postgres -c 'DROP DATABASE lms WITH (FORCE)'" >> "$LOG" 2>&1
out=$(sx "echo lms | BACKUP_DIR=/root/restore-test $APP/deploy/restore.sh $RDUMP/db.dump 2>&1"); rc=$?
echo "$out" >> "$LOG"
if [ "$rc" = 0 ] && grep -q "^no safety dump: database 'lms' does not exist" <<< "$out" && sx "[ \"\$($PGQ 'SELECT count(*) FROM django_migrations')\" = '$m0' ]"; then pass "database already dropped: restored without a safety dump (exit 0)"; else fail "database already dropped: rc=$rc ($out)"; fi
expect "django healthy again after the second restore" sx "cd $APP && for i in \$(seq 1 60); do PLATFORM_VERSION=\$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py > /dev/null 2>&1 && exit 0; sleep 2; done; exit 1"
sx "rm -rf $APP/backend/media.before-restore.* /root/restore-test /root/restore-lock /tmp/junk.dump /tmp/rcv.bak"

say "deploy/backup.sh with a broken state file: loud failure, no backup"
sx "cp -a $APP/.deploy/current_version /tmp/current_version.bak"
for bad in "<empty>" "v1.0" "not-a-version" "<missing>"; do
  case $bad in
    "<empty>") sx ": > $APP/.deploy/current_version" ;;
    "<missing>") sx "rm -f $APP/.deploy/current_version" ;;
    *) sx "printf '%s\n' '$bad' > $APP/.deploy/current_version" ;;
  esac
  out=$(sx "BACKUP_DIR=/root/nightly-broken $APP/deploy/backup.sh 2>&1"); rc=$?
  sx "cp -a /tmp/current_version.bak $APP/.deploy/current_version"
  if [ "$rc" -ne 0 ] && grep -q '^backup.sh: .*current_version' <<< "$out"; then pass "state file $bad: exit $rc with an error ($out)"
  else fail "state file $bad: rc=$rc ($out)"; fi
done
expect "the failed runs wrote nothing (no backup directory)" sx "[ ! -e /root/nightly-broken ]"
expect "state file restored" sx "[ \"\$(cat $APP/.deploy/current_version)\" = v1.0.1 ]"

say "deploy/backup.sh on a build-based server (no .deploy/): unchanged"
printf '%s\n' 'services:' '  pgdb:' '    image: postgres:17.2' '    environment:' '      POSTGRES_DB: ${DB_NAME}' \
  '      POSTGRES_USER: ${DB_USER}' '      POSTGRES_PASSWORD: ${DB_PASSWORD}' '    healthcheck:' \
  '      test: ["CMD-SHELL", "pg_isready -U ${DB_USER} -d ${DB_NAME}"]' '      interval: 2s' '      retries: 30' \
  '  django:' '    image: postgres:17.2' '    entrypoint: ["sleep", "infinity"]' \
  '  worker:' '    image: postgres:17.2' '    entrypoint: ["sleep", "infinity"]' > "$WORK/build-compose.yml"
sx "mkdir -p /opt/buildapp/deploy /opt/buildapp/backend/media/x && echo build-media > /opt/buildapp/backend/media/x/b.txt && printf '%s\n' DB_NAME=lms2 DB_USER=lms2 DB_PASSWORD=test-only-build-pw > /opt/buildapp/.env && cp $APP/deploy/backup.sh /opt/buildapp/deploy/backup.sh"
docker cp "$WORK/build-compose.yml" "$SRV:/opt/buildapp/docker-compose.prod.yml"
sx "cd /opt/buildapp && docker compose -f docker-compose.prod.yml up -d --wait pgdb" >> "$LOG" 2>&1
BPGQ="cd /opt/buildapp && docker compose -f docker-compose.prod.yml exec -T pgdb psql -U lms2 -d lms2 -tAc"
sx "$BPGQ \"CREATE TABLE old_t (id int PRIMARY KEY); INSERT INTO old_t VALUES (1)\"" >> "$LOG" 2>&1
expect "build-based layout: no .deploy/, compose file without PLATFORM_VERSION" sx "[ ! -e /opt/buildapp/.deploy ] && ! grep -q PLATFORM_VERSION /opt/buildapp/docker-compose.prod.yml"
expect "nightly backup: exit 0 ('backup ok')" sx "BACKUP_DIR=/root/nightly-build /opt/buildapp/deploy/backup.sh > /tmp/nb-build.log 2>&1 && grep -q 'backup ok' /tmp/nb-build.log"
expect "its dump restores as a list and media.tgz holds the media file" sx "d=\$(ls -d /root/nightly-build/nightly-* | tail -n 1) && cd /opt/buildapp && docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < \$d/db.dump > /dev/null && tar -tzf \$d/media.tgz | grep -qx 'media/x/b.txt'"

say "deploy/restore.sh on a build-based server (no .deploy/): no version check, no deploy lock, same restore"
sx "cp $APP/deploy/restore.sh /opt/buildapp/deploy/restore.sh && cd /opt/buildapp && docker compose -f docker-compose.prod.yml up -d django worker" >> "$LOG" 2>&1
BDUMP=$(sx "ls -d /root/nightly-build/nightly-* | tail -n 1")
# after the backup: a newer table with a foreign key on an old one, a new row, a changed media file
sx "$BPGQ \"CREATE TABLE restore_newer (id int PRIMARY KEY, old_id int REFERENCES old_t(id)); INSERT INTO old_t VALUES (2); INSERT INTO restore_newer VALUES (1, 2)\" && echo changed > /opt/buildapp/backend/media/x/b.txt" >> "$LOG" 2>&1
out=$(sx "echo nope | BACKUP_DIR=/root/restore-build /opt/buildapp/deploy/restore.sh $BDUMP/db.dump 2>&1"); rc=$?
if [ "$rc" = 1 ] && grep -q '^aborted' <<< "$out"; then pass "wrong confirmation: aborted (rc 1)"; else fail "wrong confirmation: rc=$rc ($out)"; fi
expect "the aborted run changed nothing (newer table there, no safety dump, media unchanged)" sx "[ \"\$($BPGQ \"SELECT to_regclass('restore_newer') IS NOT NULL\")\" = t ] && ! ls -d /root/restore-build/prerestore-* > /dev/null 2>&1 && [ \"\$(cat /opt/buildapp/backend/media/x/b.txt)\" = changed ]"
out=$(sx "echo lms2 | BACKUP_DIR=/root/restore-build /opt/buildapp/deploy/restore.sh $BDUMP/db.dump $BDUMP/media.tgz 2>&1"); rc=$?
echo "$out" >> "$LOG"
if [ "$rc" = 0 ] && grep -q '^restore complete' <<< "$out"; then pass "restore over the newer schema: exit 0"; else fail "restore over the newer schema: rc=$rc ($out)"; fi
expect "no .deploy/ created (no version check, no deploy lock on a build-based server)" sx "[ ! -e /opt/buildapp/.deploy ]"
expect "the newer table is gone and the old table holds the backup's row only" sx "[ \"\$($BPGQ \"SELECT to_regclass('restore_newer') IS NULL\")\" = t ] && [ \"\$($BPGQ 'SELECT count(*), max(id) FROM old_t')\" = '1|1' ]"
expect "the safety dump holds the state before the restore (restore_newer) and is private" sx "d=\$(ls -d /root/restore-build/prerestore-*) && [ \"\$(stat -c %a \$d)\" = 700 ] && cd /opt/buildapp && docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < \$d/db.dump | grep -q 'TABLE public restore_newer'"
expect "media restored (the old folder moved aside)" sx "[ \"\$(cat /opt/buildapp/backend/media/x/b.txt)\" = build-media ] && [ \"\$(cat /opt/buildapp/backend/media.before-restore.*/x/b.txt)\" = changed ]"
expect "django and worker running again" sx "cd /opt/buildapp && [ \"\$(docker compose -f docker-compose.prod.yml ps --status running --services | grep -cx 'django\\|worker')\" = 2 ]"
sx "rm -rf /root/restore-build /opt/buildapp/backend/media.before-restore.*"
sx "cd /opt/buildapp && docker compose -f docker-compose.prod.yml down -v" >> "$LOG" 2>&1

# ── interruptions: a lost SSH session or a signal at each point of a deploy ──────────────────────────────────
# hook-docker.sh fires once at the chosen point; stack-state.sh prints (and checks) what is left on the server.
# The cases switch from v1.0.1 to v1.0.4 (an upgrade: the downgrade guard, P5, refuses an older target over SSH).
say "interruptions: setup (HEALTH_TIMEOUT=60 for this part)"
sx "sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=60/' /etc/edtech/deploy.conf"
docker cp "$HERE/hook-docker.sh" "$SRV:/usr/local/bin/docker"
docker cp "$HERE/stack-state.sh" "$SRV:/usr/local/bin/stack-state"
sx "chmod 755 /usr/local/bin/docker /usr/local/bin/stack-state"
hook() { sx "rm -f /tmp/hook-reached /tmp/hook-fired; echo '$1' > /tmp/hook"; }
deploy_gone() { for _ in $(seq 1 200); do sx "! pgrep -f '^bash (/dev/fd/[0-9]+|/usr/local/lib/edtech/deploy[.]sh) v' > /dev/null" && return 0; sleep 3; done; return 1; }
show_state() {  # show_state <title> : the state left on the server, on the console and in the log
  printf '   state after %s:\n' "$1" | tee -a "$LOG"
  sx "cat /tmp/hook-fired 2>/dev/null | sed 's/^/  hook fired: /'; stack-state $APP" | tee -a "$LOG"
}
drop_session() {  # drop_session <name> <ssh command> : deploy over SSH; when the hook fires, the session is lost:
  # the SSH client dies and so does the server's sshd session process (what a ClientAlive timeout or a reset
  # connection does), so deploy.sh's stdout and stderr are closed under it.
  local name=$1 cmd=$2 pid
  printf '%s\n' "$TOKEN" | ops "$cmd" > "$WORK/$name.jsonl" 2> "$WORK/$name.err" & pid=$!
  for _ in $(seq 1 300); do sx "test -e /tmp/hook-reached" && break; sleep 1; done
  kill -9 "$pid" 2> /dev/null; wait "$pid" 2> /dev/null
  sx "pkill -KILL -f '^sshd: edtech-ops'" || true
  { echo "--- $name ($cmd): SSH client and sshd session killed when the hook fired; output it got:"; cat "$WORK/$name.jsonl" "$WORK/$name.err"; } >> "$LOG"
  deploy_gone || fail "$name: deploy.sh still running after 10 minutes"
}
last_result() { sx "tail -n 1 $APP/.deploy/deploy-log.jsonl | grep -q '\"step\":\"result\",\"status\":\"$1\"'"; }
reset_to_101() {  # a known start for the next case: v1.0.1 serving and recorded (a normal deploy; also repairs a half
  # switch). From the root shell with --allow-downgrade: after a case that ended on v1.0.4 this is a downgrade (P5).
  sx "rm -f /tmp/hook"
  local rc; rc=$(root_rc reset "v1.0.1 --allow-downgrade" "$WORK/token.in")
  sx "stack-state $APP v1.0.1" >> "$LOG" 2>&1 || fail "reset to v1.0.1 before the next case (rc=$rc)"
}
reset_to_101

say "lost session BEFORE the switch (during migrate of v1.0.4)"
hook "migrate v1.0.4 drop"; drop_session int-migrate "deploy v1.0.4"; show_state "a lost session during migrate"
expect "lost session before the switch: nothing switched, v1.0.1 serving and recorded, no marker" sx "stack-state $APP v1.0.1"
expect "lost session before the switch: no switch step in the log" sx "! tail -n 3 $APP/.deploy/deploy-log.jsonl | grep -q '\"step\":\"switch\"'"
reset_to_101

say "lost session right AFTER up -d (switch to v1.0.4)"
hook "switch v1.0.4 drop"; drop_session int-switch "deploy v1.0.4"; show_state "a lost session right after up -d"
expect "lost session after up -d: the deploy finishes (v1.0.4 verified, recorded, no marker)" sx "stack-state $APP v1.0.4"
expect "lost session after up -d: the result is in the log file (deployed)" last_result deployed
reset_to_101

say "lost session DURING the health wait (broken v1.0.2)"
hook "health v1.0.2 drop"; drop_session int-health "deploy v1.0.2"; show_state "a lost session during the health wait"
expect "lost session during the health wait: rolled back to v1.0.1, healthy and recorded, no marker" sx "stack-state $APP v1.0.1"
expect "lost session during the health wait: the result is in the log file (rolled_back)" last_result rolled_back
reset_to_101

say "lost session DURING the rollback (v1.0.2 broken, right after the rollback's up -d to v1.0.1)"
hook "switch v1.0.1 drop"; drop_session int-rollback "deploy v1.0.2"; show_state "a lost session during the rollback"
expect "lost session during the rollback: the rollback finishes (v1.0.1 verified), no marker" sx "stack-state $APP v1.0.1"
expect "lost session during the rollback: the result is in the log file (rolled_back)" last_result rolled_back
reset_to_101

say "SIGHUP right after up -d (switch to v1.0.4; what a terminal hangup sends)"
hook "switch v1.0.4 HUP"; rc=$(deploy_rc int-hup "deploy v1.0.4" token); show_state "SIGHUP right after up -d"
[ "$rc" = 0 ] && pass "SIGHUP after up -d: ignored, exit 0" || fail "SIGHUP after up -d: exit $rc, expected 0"
expect "SIGHUP after up -d: v1.0.4 verified and recorded, no marker" sx "stack-state $APP v1.0.4"
reset_to_101

say "SIGTERM during the health wait (broken v1.0.2), then a re-run"
hook "health v1.0.2 TERM"; rc=$(deploy_rc int-term "deploy v1.0.2" token); show_state "SIGTERM during the health wait"
[ "$rc" = 130 ] && pass "SIGTERM during the health wait: exit 130 (interrupted)" || fail "SIGTERM during the health wait: exit $rc, expected 130"
expect "SIGTERM during the health wait: unfinished-deploy marker left (target v1.0.2, phase switch)" sx "grep -qx target=v1.0.2 $APP/.deploy/in_progress && grep -qx phase=switch $APP/.deploy/in_progress"
rc=$(deploy_rc int-term-rerun "deploy v1.0.2" token); show_state "the re-run after SIGTERM"
[ "$rc" = 20 ] && pass "re-run after SIGTERM: recovers first (v1.0.2 unhealthy -> rolled back), exit 20" || fail "re-run after SIGTERM: exit $rc, expected 20"
expect "re-run after SIGTERM: recovery steps, no second switch, no new backup" bash -c "grep -q '\"step\":\"recover\"' $WORK/int-term-rerun.jsonl && ! grep -q '\"step\":\"switch\"' $WORK/int-term-rerun.jsonl && ! grep -q '\"step\":\"backup\"' $WORK/int-term-rerun.jsonl"
expect "re-run after SIGTERM: v1.0.1 serving and recorded, marker removed" sx "stack-state $APP v1.0.1"
reset_to_101

say "SIGKILL right after up -d (switch to v1.0.4: cannot be caught), then a re-run"
hook "switch v1.0.4 KILL"; rc=$(deploy_rc int-kill "deploy v1.0.4" token); show_state "SIGKILL right after up -d"
expect "SIGKILL after up -d: marker left (target v1.0.4, previous v1.0.1, phase switch)" sx "grep -qx target=v1.0.4 $APP/.deploy/in_progress && grep -qx previous=v1.0.1 $APP/.deploy/in_progress && grep -qx phase=switch $APP/.deploy/in_progress"
rc=$(deploy_rc int-kill-rerun "deploy v1.0.4" token); show_state "the re-run after SIGKILL"
[ "$rc" = 0 ] && pass "re-run after SIGKILL: verifies the unfinished switch to v1.0.4 and records it, exit 0" || fail "re-run after SIGKILL: exit $rc, expected 0"
expect "re-run after SIGKILL: recovery verify, no second switch, no new backup" bash -c "grep -q '\"step\":\"recover\"' $WORK/int-kill-rerun.jsonl && ! grep -q '\"step\":\"switch\"' $WORK/int-kill-rerun.jsonl && ! grep -q '\"step\":\"backup\"' $WORK/int-kill-rerun.jsonl"
expect "re-run after SIGKILL: v1.0.4 recorded (previous v1.0.1), marker removed" sx "stack-state $APP v1.0.4 && [ \"\$(cat $APP/.deploy/previous_version)\" = v1.0.1 ]"
reset_to_101

say "SIGKILL right after up -d (switch to v1.0.4), then a re-run asking for an OLDER v1.0.2: the recovery records v1.0.4, then P5 refuses"
hook "switch v1.0.4 KILL"; rc=$(deploy_rc int-kill2 "deploy v1.0.4" token); show_state "SIGKILL right after up -d (second time)"
expect "SIGKILL after up -d: marker left (target v1.0.4, phase switch)" sx "grep -qx target=v1.0.4 $APP/.deploy/in_progress && grep -qx phase=switch $APP/.deploy/in_progress"
rc=$(deploy_rc int-kill2-older "deploy v1.0.2" token); show_state "the re-run of the older v1.0.2"
[ "$rc" = 4 ] && grep -q '"step":"recover"' "$WORK/int-kill2-older.jsonl" && grep -q 'v1.0.2 is older than the running version v1.0.4' "$WORK/int-kill2-older.jsonl" \
  && ! grep -q '"step":"backup"' "$WORK/int-kill2-older.jsonl" && ! grep -q '"step":"switch"' "$WORK/int-kill2-older.jsonl" \
  && pass "re-run of an older target after a recovery: the recovery records v1.0.4, then exit 4 (downgrade guard), no backup, no switch" || fail "older target after a recovery: exit $rc, expected 4"
expect "after that refusal: v1.0.4 serving and recorded, marker removed" sx "stack-state $APP v1.0.4"
reset_to_101

say "SIGKILL during the rollback (v1.0.2 broken, right after the rollback's up -d to v1.0.1), then a re-run of v1.0.1"
hook "switch v1.0.1 KILL"; rc=$(deploy_rc int-kill-rb "deploy v1.0.2" token); show_state "SIGKILL during the rollback"
expect "SIGKILL during the rollback: marker left (target v1.0.2, phase rollback)" sx "grep -qx target=v1.0.2 $APP/.deploy/in_progress && grep -qx phase=rollback $APP/.deploy/in_progress"
rc=$(deploy_rc int-kill-rb-rerun "deploy v1.0.1" token); show_state "the re-run after SIGKILL during the rollback"
[ "$rc" = 0 ] && pass "re-run after SIGKILL in the rollback: finishes the rollback, then v1.0.1 is already deployed: exit 0" || fail "re-run after SIGKILL in the rollback: exit $rc, expected 0"
expect "re-run after SIGKILL in the rollback: recovery rollback, no switch to v1.0.2" bash -c "grep -q '\"step\":\"recover\"' $WORK/int-kill-rb-rerun.jsonl && grep -q '\"step\":\"rollback\"' $WORK/int-kill-rb-rerun.jsonl && ! grep -q '\"step\":\"switch\"' $WORK/int-kill-rb-rerun.jsonl"
expect "re-run after SIGKILL in the rollback: v1.0.1 serving and recorded, marker removed" sx "stack-state $APP v1.0.1"

sx "rm -f /tmp/hook /usr/local/bin/docker /usr/local/bin/stack-state; sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=150/' /etc/edtech/deploy.conf"

say "lock: a second deploy while one runs"
docker exec -d "$SRV" flock "$APP/.deploy/deploy.lock" sleep 20; sleep 1
rc=$(deploy_rc locked "deploy v1.0.1")
[ "$rc" = 3 ] && pass "overlapping deploy refused (exit 3)" || fail "lock (rc=$rc)"

# ── features gate and floor (docs/design/all-modules-behind-flags.md §5.2) ──────────────────────────────────
# v1.0.5 gates exams from v1.0.5 (its own version: the image's deploy system check guards it, at check_deploy);
# v1.0.6 gates exams from v1.0.5 (newly gated since the running v1.0.1: the features_gate step guards it);
# v1.0.7 gates exams from v1.0.7 and the server has no exam data: it passes both guards and records the floor.
# No flags file is signed here: every case runs with no file or a bad one.
say "features gate: a release that gates nothing passes; a newly gated module with data and no file is refused"
sx "flock $APP/.deploy/deploy.lock true"   # the lock test above may still hold the lock
expect "the backend image carries io.edtech.features-gate=1" sx "[ \"\$(docker image inspect -f '{{ index .Config.Labels \"io.edtech.features-gate\" }}' $REG/edtech-backend:v1.0.1)\" = 1 ]"
rc=$(deploy_rc fgdry "deploy v1.0.1 --dry-run")
[ "$rc" = 0 ] && grep -q '"step":"features_gate","status":"ok"' "$WORK/fgdry.jsonl" && grep -q '"features_gate":"passed"' "$WORK/fgdry.jsonl" \
  && pass "dry-run v1.0.1: the features gate ran and passed (result features_gate=passed)" || fail "dry-run v1.0.1 features gate (rc=$rc)"
expect "dry-run v1.0.1: the gate says this release gates nothing newly" grep -q 'gates no key newly' "$WORK/fgdry.jsonl"
expect "exam data on the server (one assessment row)" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python manage.py shell -c \"from courses.models import Assessment; Assessment.objects.create(title='gate test', assessment_type='QUIZ'); print(Assessment.objects.count())\" | grep -qx 1"

rc=$(deploy_rc fg105 "deploy v1.0.5" token)
[ "$rc" = 12 ] && grep -q '"step":"check_deploy","status":"failed"' "$WORK/fg105.jsonl" && ! grep -q '"step":"switch"' "$WORK/fg105.jsonl" \
  && pass "v1.0.5 (gates exams itself, data, no file): check_deploy refuses, exit 12, no switch" || fail "v1.0.5 system check (rc=$rc)"
expect "v1.0.5: the check names the key and the missing file" grep -q 'no flags file: this release newly gates exams' "$WORK/fg105.jsonl"

rc=$(deploy_rc fg106 "deploy v1.0.6" token)
[ "$rc" = 15 ] && grep -q '"step":"features_gate","status":"failed"' "$WORK/fg106.jsonl" && ! grep -q '"step":"migrate"' "$WORK/fg106.jsonl" && ! grep -q '"step":"switch"' "$WORK/fg106.jsonl" \
  && pass "v1.0.6 (exams newly gated since v1.0.1, data, no file): exit 15 at features_gate, no migrate, no switch" || fail "v1.0.6 (rc=$rc)"
expect "v1.0.6: the gate names the key and the missing file" grep -q 'no flags file: this release newly gates exams, and this server has data for them' "$WORK/fg106.jsonl"
rc=$(deploy_rc fg106dry "deploy v1.0.6 --dry-run")
[ "$rc" = 15 ] && grep -q '"features_gate":"refused"' "$WORK/fg106dry.jsonl" && pass "dry-run v1.0.6 (images now local): exit 15, the features gate would refuse" || fail "dry-run v1.0.6 (rc=$rc)"
sx "echo not-a-signed-file > /etc/edtech/features/features.json && chmod 644 /etc/edtech/features/features.json"
rc=$(deploy_rc fg106bad "deploy v1.0.6")
sx "rm -f /etc/edtech/features/features.json"
[ "$rc" = 15 ] && grep -q 'the flags file is invalid' "$WORK/fg106bad.jsonl" && pass "v1.0.6 with an invalid file: exit 15, the reason printed" || fail "v1.0.6 invalid file (rc=$rc)"
expect "after the refused deploys: v1.0.1 still serving and recorded, no features floor" sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.0.1\"' && [ \"\$(cat .deploy/current_version)\" = v1.0.1 ] && [ ! -e .deploy/features_floor ]"

say "features floor: recorded after a healthy deploy of a gating release; a lower requested target is refused"
sx "cd $APP && PLATFORM_VERSION=v1.0.1 docker compose -f docker-compose.prod.yml exec -T django python manage.py shell -c \"from courses.models import Assessment; Assessment.objects.all().delete()\"" >> "$LOG" 2>&1
rc=$(deploy_rc fg107 "deploy v1.0.7" token)
[ "$rc" = 0 ] && grep -q '"step":"features_gate","status":"ok"' "$WORK/fg107.jsonl" && pass "v1.0.7 (gates exams, no exam data, no file): deployed, exit 0" || fail "v1.0.7 (rc=$rc)"
expect "features floor recorded: v1.0.7" sx "[ \"\$(cat $APP/.deploy/features_floor)\" = v1.0.7 ]"
rc=$(deploy_rc fgbelow "deploy v1.0.1")
[ "$rc" = 4 ] && grep -q 'below the features floor v1.0.7' "$WORK/fgbelow.jsonl" && pass "deploy v1.0.1 below the floor through edtech-ops: preflight exit 4" || fail "below floor (rc=$rc)"
rc=$(deploy_rc fgbelowdry "deploy v1.0.1 --dry-run")
[ "$rc" = 4 ] && pass "dry-run below the floor: exit 4 too" || fail "dry-run below floor (rc=$rc)"
out=$(ops "deploy v1.0.1 --below-features-floor" < /dev/null 2>&1); rc=$?
[ $rc -eq 126 ] && pass "ssh refused: 'deploy v1.0.1 --below-features-floor' (the dispatcher never passes it)" || fail "dispatcher and the floor flag (rc=$rc: $out)"
expect "edtech-ops' sudo rule with --below-features-floor: deploy.sh exit 2 (root shell only)" sx "su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/deploy.sh v1.0.1 --below-features-floor' > /tmp/fl.out 2>&1; rc=\$?; [ \$rc = 2 ] && grep -q 'root shell only' /tmp/fl.out"
expect "after the refusals: v1.0.7 still serving and recorded" sx "[ \"\$(cat $APP/.deploy/current_version)\" = v1.0.7 ]"
expect "root shell: deploy.sh v1.0.1 --below-features-floor alone is still refused by the downgrade guard (exit 4)" sx "/usr/local/lib/edtech/deploy.sh v1.0.1 --below-features-floor < /dev/null > /tmp/fl-root.out 2>&1; rc=\$?; [ \$rc = 4 ] && grep -q 'v1.0.1 is older than the running version v1.0.7' /tmp/fl-root.out && [ \"\$(cat $APP/.deploy/current_version)\" = v1.0.7 ]"
expect "root shell: deploy.sh v1.0.1 --below-features-floor --allow-downgrade deploys it (exit 0, both warnings, one override line naming both)" sx "/usr/local/lib/edtech/deploy.sh v1.0.1 --below-features-floor --allow-downgrade < /dev/null > /tmp/fl-root.out 2>&1; rc=\$?; grep -q 'below the features floor v1.0.7 (--below-features-floor' /tmp/fl-root.out && grep -q '\"step\":\"override\".*--below-features-floor: .*; --allow-downgrade: ' /tmp/fl-root.out && [ \$rc = 0 ] && [ \"\$(cat $APP/.deploy/current_version)\" = v1.0.1 ]"
expect "the floor stays v1.0.7 after the override (it only ever rises)" sx "[ \"\$(cat $APP/.deploy/features_floor)\" = v1.0.7 ]"

# ── features install (control-plane phase-3 §3.6; docs/FEATURES_INSTALL.md) ─────────────────────────────────
# A throwaway Ed25519 key made here, inside the server, for this run only; files signed by the running backend
# image's own core/feature_file.py. Every install goes through SSH as edtech-ops, the file on stdin.
say "features install: the verifying installer (verification inside the deployed backend image)"
FT=/root/ftest
CUR=$(docker exec "$SRV" cat "$APP/.deploy/current_version")
docker exec -i "$SRV" bash -c "mkdir -p $FT && chmod 700 $FT && cat > $FT/sign.py" <<'PY'
import json, sys, time
sys.path.insert(0, '/app')
from cryptography.hazmat.primitives import serialization as s
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from core import feature_file
cmd = sys.argv[1]
if cmd == 'keygen':                     # keygen <name> [dash]: a private key file, prints the public key text
    while True:   # "dash": a key whose base64url text starts with "-" (about 1 in 64), so that case always runs
        k = Ed25519PrivateKey.generate()
        if len(sys.argv) < 4 or feature_file.public_key_text(k.public_key()).startswith('-'):
            break
    open(f'/t/{sys.argv[2]}.pem', 'wb').write(k.private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()))
    print(feature_file.public_key_text(k.public_key()))
elif cmd in ('pub', 'fp'):              # pub|fp <name>: the key's text or fingerprint (public material only)
    k = s.load_pem_private_key(open(f'/t/{sys.argv[2]}.pem', 'rb').read(), None).public_key()
    print(feature_file.public_key_text(k) if cmd == 'pub' else feature_file.fingerprint(k))
elif cmd == 'rot':                      # rot <out> <signer> <new> <client> <issued offset s> <lifetime s> [stale old]
    out, signer, new, client, iss, life = sys.argv[2:8]
    load = lambda n: s.load_pem_private_key(open(f'/t/{n}.pem', 'rb').read(), None)   # noqa: E731
    sk, nk = load(signer), load(new).public_key()
    issued = int(time.time()) + int(iss)
    if len(sys.argv) > 8:   # signed by <signer>, but naming another key as the old one (stale_rotation)
        payload = feature_file.rotation_payload_bytes(
            client=client, old_fingerprint=feature_file.fingerprint(load(sys.argv[8]).public_key()),
            new_public_key=feature_file.public_key_text(nk), new_fingerprint=feature_file.fingerprint(nk),
            issued_at=issued, not_before=issued, expires_at=issued + int(life))
        env = {'format': feature_file.ROTATION_FORMAT, 'payload': feature_file.b64url_encode(payload),
               'signature': feature_file.b64url_encode(sk.sign(feature_file.rotation_signed_bytes(payload)))}
        data = (json.dumps(env, indent=2) + '\n').encode()
    else:
        data = feature_file.sign_rotation(sk, client=client, new_public_key=nk, issued_at=issued,
                                          expires_at=issued + int(life))
    open(f'/t/{out}', 'wb').write(data)
else:                                   # sign <out> <version> <client> <issued offset s> <expires offset s> <keys,...> [key]
    out, version, client, iss, exp, keys = sys.argv[2:8]
    key = s.load_pem_private_key(open(f'/t/{sys.argv[8] if len(sys.argv) > 8 else "key"}.pem', 'rb').read(), None)
    now = int(time.time())
    open(f'/t/{out}', 'wb').write(feature_file.sign(key, client=client, version=int(version), issued_at=now + int(iss),
                                                    expires_at=now + int(exp), enabled=[k for k in keys.split(',') if k]))
PY
fpy() { sx "docker run --rm --user 0 --network none -v $FT:/t --entrypoint python $REG/edtech-backend:$CUR /t/sign.py $*"; }
fsign() { fpy sign "$@" > /dev/null || fail "test signing failed: $*"; }
finstall() {  # finstall <file in $FT or - for empty> : prints "<rc> <json line>"
  local rc out
  if [ "$1" = - ]; then out=$(ops "features install" < /dev/null 2>&1); rc=$?
  else out=$(docker exec "$SRV" cat "$FT/$1" | ops "features install" 2>&1); rc=$?; fi
  echo "--- features install $1 rc=$rc: $out" >> "$LOG"
  printf '%s %s' "$rc" "$out"
}
frefused() {  # frefused <label> <file> <reason> <exit code> : refused, features.json and the floor unchanged
  local res before after
  before=$(sx "sha256sum /etc/edtech/features/features.json 2>/dev/null; cat /var/lib/edtech/features/floor 2>/dev/null")
  res=$(finstall "$2")
  after=$(sx "sha256sum /etc/edtech/features/features.json 2>/dev/null; cat /var/lib/edtech/features/floor 2>/dev/null")
  if [ "${res%% *}" = "$4" ] && grep -q "\"status\":\"refused\".*\"reason\":\"$3\"" <<< "$res" && [ "$before" = "$after" ]; then
    pass "features install refused: $1 ($3, exit $4, nothing changed)"
  else fail "features install refused: $1 (want $3/exit $4; got: $res)"; fi
}
PUB=$(fpy keygen key dash)
fpy keygen other > /dev/null
sx "sed -i '/^FEATURES_PUBLIC_KEY=/d' $APP/backend/.env.prod && echo FEATURES_PUBLIC_KEY=$PUB >> $APP/backend/.env.prod && rm -f /etc/edtech/features/features.json"
expect "features: the deployed backend image carries io.edtech.features-verify=1" sx "[ \"\$(docker image inspect -f '{{ index .Config.Labels \"io.edtech.features-verify\" }}' $REG/edtech-backend:$CUR)\" = 1 ]"
expect "features: the test key's text starts with '-' (passed as --public-key=...)" bash -c "[ '${PUB:0:1}' = - ]"
expect "features: the floor is still 0 from setup (fresh bootstrap)" sx "[ \"\$(cat /var/lib/edtech/features/floor)\" = 0 ]"

sx "printf 'not a signed file' > $FT/junk.json && head -c 70000 /dev/zero | tr '\\0' ' ' > $FT/big.json"
fsign wrongslug.json 100 "not-$C" -60 2592000 exams
fsign expired.json 100 "$C" -9000 -60 exams
fsign future.json 100 "$C" 600 2592000 exams
fsign otherkey.json 100 "$C" -60 2592000 exams other
fsign v100.json 100 "$C" -60 2592000 exams
fsign v100b.json 100 "$C" -60 2592000 exams,online_sales
fsign v50.json 50 "$C" -60 2592000 exams
fsign v101.json 101 "$C" -60 2592000 exams
fsign v150.json 150 "$C" -60 2592000 exams
fsign v102.json 102 "$C" -60 2592000 exams
fsign s103.json 103 "$C" -60 2592000 exams,suspended_mode
fsign v103.json 103 "$C" -60 2592000 exams
fsign v104.json 104 "$C" -60 2592000 exams
frefused "junk" junk.json bad_json 11
frefused "70 000 bytes" big.json too_large 10
frefused "empty stdin" - no_input 8
frefused "another client's slug" wrongslug.json wrong_client 17
frefused "expired" expired.json expired 19
frefused "issued 600 s in the future" future.json not_yet_valid 18
frefused "signed by another key" otherkey.json bad_signature 15

res=$(finstall v100.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":100,' <<< "$res"; then pass "features install: first install after a fresh bootstrap accepted (version 100)"; else fail "features install: first install ($res)"; fi
expect "features install: features.json is the file sent, root:root 0644, no temp file left" sx "cmp -s $FT/v100.json /etc/edtech/features/features.json && [ \"\$(stat -c '%U:%G %a' /etc/edtech/features/features.json)\" = 'root:root 644' ] && [ -z \"\$(ls -A /etc/edtech/features | grep -v '^features.json$')\" ]"
expect "features install: the floor rose 0 -> 100 (root:root 0600)" sx "[ \"\$(cat /var/lib/edtech/features/floor)\" = 100 ] && [ \"\$(stat -c '%U:%G %a' /var/lib/edtech/features/floor)\" = 'root:root 600' ]"
expect "features install: django sees the file through its read-only mount" sx "cd $APP && [ \"\$(PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django sha256sum /run/edtech/features/features.json | cut -c1-64)\" = \"\$(sha256sum < $FT/v100.json | cut -c1-64)\" ]"
res=$(finstall v100.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"unchanged","version":100,' <<< "$res"; then pass "features install: the same file again is unchanged (exit 0)"; else fail "features install: unchanged ($res)"; fi
frefused "equal version with other bytes" v100b.json equal_version_differs 21
frefused "older version" v50.json older_version 20

sx "echo victim > /root/victim && cp -a /etc/edtech/features/features.json /root/features.keep && ln -sf /root/victim /etc/edtech/features/features.json"
frefused "features.json is a symlink" v101.json unsafe_path 33
expect "features install: the symlink target was not touched" sx "[ \"\$(cat /root/victim)\" = victim ] && [ -L /etc/edtech/features/features.json ]"
sx "rm -f /etc/edtech/features/features.json && cp -a /root/features.keep /etc/edtech/features/features.json"

sx "echo 200 > /etc/edtech/features/suspended"
frefused "below the suspended marker's version" v150.json older_version 20
sx "echo yes > /etc/edtech/features/suspended"
frefused "an unreadable suspended marker" v150.json marker_unreadable 32
sx "rm -f /etc/edtech/features/suspended"

sx "mv /var/lib/edtech/features/floor /root/floor.keep"
res=$(finstall v101.json)
if [ "${res%% *}" = 30 ] && grep -q '"reason":"floor_missing"' <<< "$res" && grep -q 'at least 100' <<< "$res" && sx "cmp -s $FT/v100.json /etc/edtech/features/features.json"; then
  pass "features install: floor file removed -> refused (floor_missing, exit 30, names 100), even with a valid installed file"
else fail "features install: floor removed ($res)"; fi
expect "features install: --init-floor never recreates a removed floor (exit 30)" sx "/usr/local/lib/edtech/features-install.sh --init-floor > /tmp/if.out; rc=\$?; [ \$rc = 30 ] && [ ! -e /var/lib/edtech/features/floor ]"
expect "setup re-run with the floor removed: fails loudly naming the restore value (100), the floor stays absent" sx "! /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/setup-floor.out 2>&1 && grep -q 'FAILED: the features floor' /tmp/setup-floor.out && grep -q 'to at least 100' /tmp/setup-floor.out && [ ! -e /var/lib/edtech/features/floor ]"
sx "echo not-a-number > /var/lib/edtech/features/floor && chmod 600 /var/lib/edtech/features/floor"
frefused "floor file junk" v101.json floor_unreadable 31
sx "rm -f /var/lib/edtech/features/floor && mkdir /var/lib/edtech/features/floor"
frefused "floor file replaced by a folder" v101.json floor_unreadable 31
sx "rmdir /var/lib/edtech/features/floor && mv /root/floor.keep /var/lib/edtech/features/floor"
res=$(finstall v101.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":101,' <<< "$res" && sx "[ \"\$(cat /var/lib/edtech/features/floor)\" = 101 ]"; then pass "features install: floor restored by hand -> version 101 installed, floor 101"; else fail "features install: after restore ($res)"; fi

# Unsafe paths, a busy lock, a bad key and the verifier image (each refused, nothing changed).
sx "mv /var/lib/edtech/features /var/lib/edtech/features.real && ln -s /var/lib/edtech/features.real /var/lib/edtech/features"
frefused "the floor folder is a symlink" v102.json floor_unreadable 31
sx "rm /var/lib/edtech/features && mv /var/lib/edtech/features.real /var/lib/edtech/features"
sx "cd /var/lib/edtech/features && mv floor floor.real && ln -s floor.real floor"
frefused "the floor file is a symlink" v102.json floor_unreadable 31
sx "cd /var/lib/edtech/features && rm floor && mv floor.real floor"
sx "echo 1 > /root/marker.real && ln -s /root/marker.real /etc/edtech/features/suspended"
frefused "the suspended marker is a symlink" v102.json marker_unreadable 32
sx "rm -f /etc/edtech/features/suspended /root/marker.real"
sx "sed -i 's/^FEATURES_PUBLIC_KEY=.*/FEATURES_PUBLIC_KEY=not-a-key/' $APP/backend/.env.prod"
frefused "a malformed FEATURES_PUBLIC_KEY" v102.json bad_public_key 5
sx "sed -i '/^FEATURES_PUBLIC_KEY=/d' $APP/backend/.env.prod && echo FEATURES_PUBLIC_KEY=$PUB >> $APP/backend/.env.prod"
sx "touch $APP/.deploy/in_progress"
frefused "a deploy switch is unfinished (.deploy/in_progress)" v102.json no_verifier_image 40
sx "rm -f $APP/.deploy/in_progress"
ORIG_ID=$(docker exec "$SRV" docker image inspect -f '{{.Id}}' "$REG/edtech-backend:$CUR")
PREV=$(docker exec "$SRV" cat "$APP/.deploy/previous_version")
sx "docker tag $REG/edtech-backend:$PREV $REG/edtech-backend:$CUR"
frefused "the running django is on another image than current_version's" v102.json no_verifier_image 40
sx "docker tag $ORIG_ID $REG/edtech-backend:$CUR"
sx "cid=\$(docker create $REG/edtech-backend:$CUR) && docker commit --change 'LABEL io.edtech.features-verify=0' \$cid $REG/edtech-backend:$CUR > /dev/null && docker rm \$cid > /dev/null"
frefused "the deployed image has no verifier label" v102.json verifier_unavailable 41
sx "docker tag $ORIG_ID $REG/edtech-backend:$CUR"
expect "features: the current_version tag points at the running image again" sx "[ \"\$(docker image inspect -f '{{.Id}}' $REG/edtech-backend:$CUR)\" = $ORIG_ID ]"
sx "setsid nohup flock $APP/.deploy/deploy.lock sleep 170 > /dev/null 2>&1 < /dev/null &"
sleep 2
frefused "the deploy lock is held (120 s wait)" v102.json busy 3
sx "pkill -f 'sleep 170' || true"
sx "cp -a /etc/edtech/features/features.json /root/features.keep && echo junk > /etc/edtech/features/features.json"
res=$(finstall v102.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":102,' <<< "$res" && sx "[ \"\$(cat /var/lib/edtech/features/floor)\" = 102 ]"; then
  pass "features install: a junk installed file with the floor in place -> the next higher valid file is installed (floor 102)"
else fail "features install: over a junk installed file ($res)"; fi
sx "rm -f /root/features.keep"

# The suspended marker (phase-3 §4.3 item 2): written with a suspended file, before it is renamed into place.
res=$(finstall s103.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":103,' <<< "$res" \
   && sx "[ \"\$(cat /etc/edtech/features/suspended)\" = 103 ] && [ \"\$(stat -c '%U:%G %a' /etc/edtech/features/suspended)\" = 'root:root 644' ]"; then
  pass "features install: a suspended file (103) writes the marker /etc/edtech/features/suspended = 103 (root 0644)"
else fail "features install: suspended file ($res)"; fi
expect "features install: the marker was in place no later than the suspended file (crash ordering, by mtime)" sx "[ \$(date -r /etc/edtech/features/suspended +%s%N) -le \$(date -r /etc/edtech/features/features.json +%s%N) ]"
expect "features install: django sees the marker through its read-only mount" sx "cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django cat /run/edtech/features/suspended | grep -qx 103"
frefused "an unsuspension file at the marker's version (103)" v103.json equal_version_differs 21
expect "features install: the marker is still 103 after the refusal" sx "[ \"\$(cat /etc/edtech/features/suspended)\" = 103 ]"
frefused "a lower version after the suspension (102)" v102.json older_version 20
sx "rm -f /etc/edtech/features/suspended && ln -s /root/nowhere /etc/edtech/features/suspended"
frefused "the suspended marker is a symlink (after a suspension)" v104.json marker_unreadable 32
sx "rm -f /etc/edtech/features/suspended && echo 103 > /etc/edtech/features/suspended"
res=$(finstall v104.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":104,' <<< "$res" && sx "[ ! -e /etc/edtech/features/suspended ] && [ \"\$(cat /var/lib/edtech/features/floor)\" = 104 ]"; then
  pass "features install: a higher unsuspension file (104) removes the marker, floor 104"
else fail "features install: unsuspension ($res)"; fi

sx "rm -rf /var/lib/edtech/features"
expect "a server set up before the installer: --init-floor sets the floor from the verified installed file (104)" sx "/usr/local/lib/edtech/features-install.sh --init-floor | grep -q '\"status\":\"created\",\"floor\":104' && [ \"\$(cat /var/lib/edtech/features/floor)\" = 104 ] && [ \"\$(stat -c '%U %a' /var/lib/edtech/features)\" = 'root 700' ]"
expect "setup re-run with the floor in place: changes nothing" sx "/tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload | grep -q 'changed: 0'"
expect "sudo: a modified features-install.sh is refused (digest pin)" sx "cp -a /usr/local/lib/edtech/features-install.sh /tmp/fi.bak && echo '# tampered' >> /usr/local/lib/edtech/features-install.sh && ! (cat $FT/v101.json | su -s /bin/bash edtech-ops -c 'sudo -n /usr/local/lib/edtech/features-install.sh' > /dev/null 2>&1); rc=\$?; cp -a /tmp/fi.bak /usr/local/lib/edtech/features-install.sh; exit \$rc"
# The installer stopped while a verifier container runs: its EXIT trap must remove that container. verifier() runs
# inside $(...), so a name it set in a variable never reached the trap (the container stayed). The hook stands in for
# a slow verifier whose docker client is stopped by the same signal as the installer (a Ctrl-C or a dropped session
# reaches the whole process group): it starts a sleeping container under the name the installer chose, then, after
# 5 s, the "client" dies of SIGTERM while that container keeps running.
sx "mv /usr/bin/docker /usr/bin/docker.real"
docker exec -i "$SRV" sh -c 'cat > /usr/bin/docker && chmod 755 /usr/bin/docker' <<'HOOK'
#!/bin/sh
# test hook (run.sh): the first core.feature_verify run after /tmp/vhook appears becomes a container that keeps running
case "$*" in
  *core.feature_verify*)
    if [ -e /tmp/vhook ]; then
      rm -f /tmp/vhook
      name=; img=; prev=
      for a in "$@"; do [ "$prev" = --name ] && name=$a; [ "$a" = -m ] && img=$prev; prev=$a; done
      /usr/bin/docker.real run -d --name "$name" --network none --entrypoint python "$img" -c 'import time; time.sleep(300)' > /dev/null
      touch /tmp/vhook-reached; sleep 5; kill -TERM $$
    fi ;;
esac
exec /usr/bin/docker.real "$@"
HOOK
sx "touch /tmp/vhook; /usr/local/lib/edtech/features-install.sh < $FT/v104.json > /tmp/vkill.out 2>&1 & p=\$!; for _ in \$(seq 1 60); do [ -e /tmp/vhook-reached ] && break; sleep 1; done; kill -TERM \$p; wait \$p; echo \$? > /tmp/vkill.rc"
sx "mv -f /usr/bin/docker.real /usr/bin/docker"
expect "features install stopped (TERM) while its verifier runs: exits non-zero, its EXIT trap removes the verifier container" sx "[ -e /tmp/vhook-reached ] && [ \"\$(cat /tmp/vkill.rc)\" != 0 ] && [ -z \"\$(docker ps -aq --filter name=edtech-features-verify-)\" ]"
[ "${RESULTS[${#RESULTS[@]}-1]:0:4}" = PASS ] \
  || sx "echo \"--- stopped installer: rc \$(cat /tmp/vkill.rc); hook reached: \$(ls /tmp/vhook-reached 2>&1); output:\"; cat /tmp/vkill.out; docker ps -a --filter name=edtech-features-verify-" 2>&1 | tee -a "$LOG" >&3
sx "docker ps -aq --filter name=edtech-features-verify- | xargs -r docker rm -f > /dev/null; rm -f /tmp/vhook /tmp/vhook-reached"
expect "features install: no temp folder left behind" sx "! ls -d /run/edtech-features.* > /dev/null 2>&1"
expect "features install: accepted and refused installs are logged to syslog" sx "grep -q 'features install: installed' /var/log/auth.log && grep -q 'features install: refused (floor_missing)' /var/log/auth.log"
# ── features rotate: signed key rotation (P-ROT-b; control-plane signer.md §6; P-ROT.md §6, the 14 cases) ────────
# Throwaway keys made here, inside the server, for this run only (A = the env key above, then B, C, D, E). Rotations
# and their paired files are signed by the running image's own core/feature_file.py; every delivery goes through
# SSH as edtech-ops: `features rotate` with the rotation file, then its paired file, on stdin.
say "features rotate: a signed key rotation and its paired new-key file (P-ROT-b)"
DAY=86400
for k in kb kc kd ke; do fpy keygen "$k" > /dev/null || fail "test keygen $k"; done
KA=$PUB; KB=$(fpy pub kb); KD=$(fpy pub kd); KE=$(fpy pub ke)
FA=$(fpy fp key); FB=$(fpy fp kb); FD=$(fpy fp kd); FE=$(fpy fp ke)
frot_sign() { fpy rot "$@" > /dev/null || fail "test rotation signing failed: $*"; }
frot_sign r_ab.json key kb "$C" -300 604800
frot_sign r_bc_by_a.json key kc "$C" -250 604800          # S-V7: signed by A after A->B
frot_sign r_bc_stale.json kb kc "$C" -240 604800 key      # signed by B, naming A as the old key
frot_sign r_bc_client.json kb kc "not-$C" -230 604800
frot_sign r_bc_expired.json kb kc "$C" -$((8 * DAY)) 604800
frot_sign r_bc_long.json kb kc "$C" -220 $((8 * DAY))
frot_sign r_bc.json kb kc "$C" -210 604800
frot_sign r_ba.json kb key "$C" -200 604800
frot_sign r_ab2.json key kb "$C" -100 604800
fsign p105b.json 105 "$C" -60 2592000 exams kb
fsign p106b.json 106 "$C" -60 2592000 exams,online_sales kb
fsign p107c.json 107 "$C" -60 2592000 exams kc
fsign p107a.json 107 "$C" -60 2592000 exams key
fsign p108a.json 108 "$C" -60 2592000 exams key
fsign p109a.json 109 "$C" -60 2592000 exams key
fsign p110b.json 110 "$C" -60 2592000 exams kb
fsign p111d.json 111 "$C" -60 2592000 exams kd
fsign p112a.json 112 "$C" -60 2592000 exams key
sx "printf 'not a rotation\n}\n' > $FT/junk.rot && head -c 70000 /dev/zero | tr '\\0' ' ' > $FT/big.rot"
frotate() {  # frotate <files in $FT, concatenated on stdin> : prints "<rc> <json line>"
  local rc out
  out=$(docker exec "$SRV" sh -c "cd $FT && cat $*" | ops "features rotate" 2>&1); rc=$?
  echo "--- features rotate $* rc=$rc: $out" >> "$LOG"
  printf '%s %s' "$rc" "$out"
}
# Every trust file, the env file, the flags file and the floor (owner, mode, sha256), and the number of temp files left.
TSNAP="for f in /var/lib/edtech/features/trusted_key /var/lib/edtech/features/rotated /var/lib/edtech/features/rotation_state /etc/edtech/features/trusted_key.pub /etc/edtech/features/rotated /etc/edtech/features/features.json /etc/edtech/features/suspended /var/lib/edtech/features/floor $APP/backend/.env.prod; do printf '%s ' \$f; stat -c '%U:%G %a' \$f 2>/dev/null || echo absent; sha256sum \$f 2>/dev/null; done; ls -A /etc/edtech/features /var/lib/edtech/features $APP/backend | grep -c '^[.]'"
rrefused() {  # rrefused <label> <reason> <exit> <files...> : refused, and nothing at all changed
  local label=$1 reason=$2 code=$3 res before after; shift 3
  before=$(sx "$TSNAP"); res=$(frotate "$@"); after=$(sx "$TSNAP")
  if [ "${res%% *}" = "$code" ] && grep -q "\"kind\":\"rotation\",\"status\":\"refused\".*\"reason\":\"$reason\"" <<< "$res" && [ "$before" = "$after" ]; then
    pass "features rotate refused: $label ($reason, exit $code, nothing changed)"
  else fail "features rotate refused: $label (want $reason/exit $code; got: $res)"; fi
}
fstatus() { sx "cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status"; }
# The trust is consistent: /var/lib and /etc agree, with the right owners and modes.
TRUST_OK="[ \"\$(cat /var/lib/edtech/features/trusted_key)\" = \"\$(cat /etc/edtech/features/trusted_key.pub)\" ] && [ \"\$(cat /var/lib/edtech/features/rotated)\" = \"\$(cat /etc/edtech/features/rotated)\" ] && [ \"\$(stat -c '%U:%G %a' /var/lib/edtech/features/trusted_key /var/lib/edtech/features/rotated /var/lib/edtech/features/rotation_state | sort -u)\" = 'root:root 600' ] && [ \"\$(stat -c '%U:%G %a' /etc/edtech/features/trusted_key.pub /etc/edtech/features/rotated | sort -u)\" = 'root:root 644' ] && [ ! -L /etc/edtech/features/trusted_key.pub ] && [ ! -L /etc/edtech/features/rotated ]"
trusts() {  # trusts <key> <fp> : consistent, that key everywhere (both key files, both markers, the env line)
  sx "$TRUST_OK && grep -qxF -- '$1' /etc/edtech/features/trusted_key.pub && grep -qxF -- '$2' /etc/edtech/features/rotated && [ \$(grep -c '^FEATURES_PUBLIC_KEY=' $APP/backend/.env.prod) = 1 ] && grep -qxF -- 'FEATURES_PUBLIC_KEY=$1' $APP/backend/.env.prod"
}
envrest() { sx "grep -v '^FEATURES_PUBLIC_KEY=' $APP/backend/.env.prod | sha256sum; wc -l < $APP/backend/.env.prod; stat -c '%U:%G %a' $APP/backend/.env.prod"; }

# (The running containers were created before the test set FEATURES_PUBLIC_KEY, so only the source is checked here.)
expect "P-ROT case 2: no rotation yet: the runtime trusts the env key (features_status 'trust: env')" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +env '"
expect "P-ROT: no trust file on a server that never rotated" sx "[ ! -e /etc/edtech/features/rotated ] && [ ! -e /var/lib/edtech/features/rotated ] && [ ! -e /var/lib/edtech/features/trusted_key ]"
rrefused "a rotation without its paired file through the dispatcher" rotation_unpaired 52 r_ab.json
res=$(ops "features rotate" < /dev/null 2>&1); rc=$?
[ $rc = 8 ] && grep -q '"reason":"no_input"' <<< "$res" && pass "features rotate: empty stdin refused (no_input, exit 8)" || fail "features rotate: empty stdin (rc=$rc: $res)"
rrefused "a rotation with a 70 000-byte rotation file" too_large 10 big.rot
sx "tr -d '\\n' < $FT/r_ab.json > $FT/r_compact.rot"
rrefused "a rotation with no line that is exactly } (not the signer's indent-2 output)" bad_format 12 r_compact.rot
res=$(frotate r_compact.rot)
grep -q '"detail":"no_envelope_end' <<< "$res" && pass "the missing envelope end is named (detail no_envelope_end)" || fail "no_envelope_end detail ($res)"

say "path safety: every folder above APP_DIR and /etc/edtech must be root-owned without group/other write"
sx "chmod o+w /opt"
frefused "a world-writable parent of APP_DIR (/opt)" v104.json config 4
rrefused "a rotation with a world-writable parent of APP_DIR" config 4 r_ab.json p105b.json
expect "break-glass with a world-writable parent of APP_DIR: refused (exit 4), nothing written" sx "/usr/local/lib/edtech/features-trust-reset.sh --pubkey '$KD' --fingerprint '$FD' > /dev/null 2>&1; rc=\$?; [ \$rc = 4 ] && [ ! -e /etc/edtech/features/rotated ]"
sx "chmod o-w /opt && chmod g+w /etc/edtech"
frefused "a group-writable /etc/edtech" v104.json config 4
sx "chmod g-w /etc/edtech"
rrefused "junk with a paired file" bad_json 11 junk.rot p105b.json
rrefused "A->B whose paired file is signed by the old key A (not the new one)" paired_refused 59 r_ab.json v104.json

say "P-ROT case 3: A->B with its paired file signed by B"
ENV_BEFORE=$(envrest)
res=$(frotate r_ab.json p105b.json)
if [ "${res%% *}" = 0 ] && grep -q "\"kind\":\"rotation\",\"status\":\"rotated\",\"old_fingerprint\":\"$FA\",\"new_fingerprint\":\"$FB\",\"sha256\":\"[0-9a-f]\{64\}\",\"version\":105,\"paired_sha256\":\"[0-9a-f]\{64\}\",\"paired_status\":\"installed\",\"reason\":null,\"trust_repaired\":false,\"exit_code\":0" <<< "$res"; then
  pass "features rotate A->B with its paired file: rotated, paired file 105 installed (exit 0)"
else fail "features rotate A->B ($res)"; fi
expect "rotation: the five trust places hold B (root 0600 in /var/lib, 0644 in /etc), the env line too" trusts "$KB" "$FB"
expect "rotation: rotation_state is '<issued_at> <sha256 of the rotation file>', root 0600" sx "grep -qE '^[0-9]{1,19} [0-9a-f]{64}\$' /var/lib/edtech/features/rotation_state && [ \"\$(cut -d' ' -f2 /var/lib/edtech/features/rotation_state)\" = \"\$(sha256sum < $FT/r_ab.json | cut -c1-64)\" ]"
expect "rotation: the paired file is installed byte for byte, floor 105, no temp file left" sx "cmp -s $FT/p105b.json /etc/edtech/features/features.json && [ \"\$(cat /var/lib/edtech/features/floor)\" = 105 ] && [ -z \"\$(ls -A /etc/edtech/features /var/lib/edtech/features | grep '^[.]')\" ] && ! ls -A $APP/backend | grep -q '^[.]env[.]prod[.]'"
[ "$(envrest)" = "$ENV_BEFORE" ] && pass "rotation: .env.prod's other lines byte-identical, same line count, owner and mode" || fail "rotation: .env.prod changed beyond FEATURES_PUBLIC_KEY"
expect "rotation: django and worker see trusted_key.pub and rotated through the read-only mount" sx "cd $APP && for s in django worker; do PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T \$s sh -c 'grep -qxF -- \"$KB\" /run/edtech/features/trusted_key.pub && grep -qxF \"$FB\" /run/edtech/features/rotated && ! touch /run/edtech/features/probe 2>/dev/null' || exit 1; done"
expect "rotation: features_status 'trust: rotated <fp B>', the paired file valid, with no restart" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +rotated $FB\$'"
sx "cp $FT/v104.json /etc/edtech/features/features.json"
expect "rotation: an A-signed flags file is INVALID at once (exit 1), with no restart" sx "cd $APP && out=\$(PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status); rc=\$?; [ \$rc = 1 ] && printf '%s' \"\$out\" | grep -q INVALID"
sx "cp $FT/p105b.json /etc/edtech/features/features.json && chmod 644 /etc/edtech/features/features.json"
expect "rotation: the result is in syslog, with the fingerprints" sx "grep -q \"features rotate: rotated old=$FA new=$FB\" /var/log/auth.log"

say "P-ROT case 5: the same rotation again (a lost result) is unchanged"
before=$(sx "$TSNAP"); res=$(frotate r_ab.json p105b.json); after=$(sx "$TSNAP")
if [ "${res%% *}" = 0 ] && grep -q '"status":"unchanged",.*"paired_status":"unchanged"' <<< "$res" && [ "$before" = "$after" ]; then pass "features rotate: the identical pair again is unchanged (exit 0), nothing written"
else fail "features rotate: unchanged retry ($res)"; fi

say "P-ROT case 4: a B-signed features file through features install"
res=$(finstall p106b.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":106,' <<< "$res"; then pass "features install after the rotation: a B-signed file (106) is installed"; else fail "features install B-signed ($res)"; fi
sleep 3
expect "features install after the rotation: /api/features/ lists its keys" sx "cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python -c '$FEATURES_GET' | grep -q exams"
frefused "an A-signed features file after the rotation (S-V7)" v104.json bad_signature 15
sx "sed -i 's/^FEATURES_PUBLIC_KEY=.*/FEATURES_PUBLIC_KEY=$KA/' $APP/backend/.env.prod"
ENV_BEFORE=$(envrest)
res=$(finstall p106b.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"unchanged","version":106,.*"trust_repaired":true' <<< "$res"; then pass "features install after a rotation repairs a stale FEATURES_PUBLIC_KEY line (trust_repaired: true)"; else fail "env repair on features install ($res)"; fi
expect "the env line is the trusted key B again (one line)" sx "[ \$(grep -c '^FEATURES_PUBLIC_KEY=' $APP/backend/.env.prod) = 1 ] && grep -qxF -- 'FEATURES_PUBLIC_KEY=$KB' $APP/backend/.env.prod"
[ "$(envrest)" = "$ENV_BEFORE" ] && pass "env repair: .env.prod's other lines, line count, owner and mode unchanged" || fail "env repair changed other lines"
expect "the env repair is logged at auth.crit" sx "grep -q 'features install: unchanged version=106 sha256=[0-9a-f]* trust_repaired' /var/log/auth.log"

say "P-ROT cases 5-6: stale, foreign, expired, long-lived and replayed rotations are refused"
rrefused "an A-signed rotation after A->B (S-V7)" bad_signature 15 r_bc_by_a.json p107c.json
rrefused "a B-signed rotation naming A as the old key" stale_rotation 53 r_bc_stale.json p107c.json
rrefused "another client's rotation" wrong_client 17 r_bc_client.json p107c.json
rrefused "an expired rotation" expired 19 r_bc_expired.json p107c.json
rrefused "a rotation living 8 days" lifetime_too_long 56 r_bc_long.json p107c.json
rrefused "B->C with a paired file signed by B" paired_refused 59 r_bc.json p106b.json
res=$(frotate r_bc.json p105b.json)
grep -q '"paired_reason":"bad_signature"' <<< "$res" && pass "paired_refused names the paired file's reason (paired_reason)" || fail "paired_reason ($res)"

say "P-ROT case 7: B->A, then a replay of A->B"
res=$(frotate r_ba.json p107a.json)
if [ "${res%% *}" = 0 ] && grep -q "\"status\":\"rotated\",\"old_fingerprint\":\"$FB\",\"new_fingerprint\":\"$FA\"" <<< "$res"; then pass "features rotate B->A: rotated"; else fail "features rotate B->A ($res)"; fi
expect "B->A: A is trusted in all five places" trusts "$KA" "$FA"
rrefused "a replay of the older A->B after B->A" rotation_rollback 57 r_ab.json p105b.json
sx "mv /var/lib/edtech/features/rotation_state /root/rotation_state.keep"
rrefused "rotation_state missing while the rotated marker exists" state_unreadable 58 r_ab2.json p110b.json
sx "echo 'junk' > /var/lib/edtech/features/rotation_state && chmod 600 /var/lib/edtech/features/rotation_state"
rrefused "rotation_state junk" state_unreadable 58 r_ab2.json p110b.json
sx "mv -f /root/rotation_state.keep /var/lib/edtech/features/rotation_state"

say "P-ROT case 8: the /etc key file removed -> runtime INVALID; the next install repairs it"
sx "rm -f /etc/edtech/features/trusted_key.pub"
expect "trusted_key.pub removed: features_status exits 1 (trust INCONSISTENT), the env key is not used" sx "cd $APP && out=\$(PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status); rc=\$?; [ \$rc = 1 ] && printf '%s' \"\$out\" | grep -q 'INCONSISTENT'"
res=$(finstall p108a.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":108,.*"trust_repaired":true' <<< "$res"; then pass "features install repairs the /etc pair from /var/lib (trust_repaired: true)"; else fail "trust repair ($res)"; fi
expect "after the repair: A trusted and consistent in all five places" trusts "$KA" "$FA"
expect "after the repair: features_status 'trust: rotated <fp A>', valid (exit 0)" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +rotated $FA\$'"

say "P-ROT case 9: /var/lib/edtech/features/rotated removed -> every install refused; no fallback to the env key"
sx "mv /var/lib/edtech/features/rotated /root/rotated.keep"
frefused "the installer's rotated marker removed" p109a.json trust_inconsistent 50
rrefused "a rotation with the installer's rotated marker removed" trust_inconsistent 50 r_ab2.json p110b.json
expect "the runtime still follows /etc (trust: rotated <fp A>), never the env key" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +rotated $FA\$'"
sx "mv /root/rotated.keep /var/lib/edtech/features/rotated"

say "P-ROT case 10: a symlink planted as /etc/edtech/features/trusted_key.pub"
sx "echo victim2 > /root/victim2 && rm -f /etc/edtech/features/trusted_key.pub && ln -s /root/victim2 /etc/edtech/features/trusted_key.pub"
res=$(finstall p109a.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":109,.*"trust_repaired":true' <<< "$res"; then pass "a symlinked trusted_key.pub is replaced (repaired), not followed"; else fail "symlinked trusted_key.pub ($res)"; fi
expect "the symlink's target is untouched; trusted_key.pub is a regular file again" sx "[ \"\$(cat /root/victim2)\" = victim2 ] && [ -f /etc/edtech/features/trusted_key.pub ] && [ ! -L /etc/edtech/features/trusted_key.pub ] && $TRUST_OK"

say "P-ROT case 12: a rotation while the running image lacks io.edtech.features-trust"
sx "cid=\$(docker create $REG/edtech-backend:$CUR) && docker commit --change 'LABEL io.edtech.features-trust=0' \$cid $REG/edtech-backend:$CUR > /dev/null && docker rm \$cid > /dev/null"
rrefused "the deployed image cannot read a rotated key" runtime_too_old 51 r_ab2.json p110b.json
sx "docker tag $ORIG_ID $REG/edtech-backend:$CUR"

say "P-ROT case 11: deploy.sh refuses a backend image without io.edtech.features-trust once a rotation happened"
sx "cid=\$(docker create $REG/edtech-backend:$CUR) && docker commit --change 'LABEL io.edtech.features-trust=0' --change 'LABEL org.opencontainers.image.version=v1.0.8' \$cid $REG/edtech-backend:v1.0.8 > /dev/null && docker rm \$cid > /dev/null"
for app in frontend dashboard; do
  sx "cid=\$(docker create $REG/edtech-$app-$C:$CUR) && docker commit --change 'LABEL org.opencontainers.image.version=v1.0.8' \$cid $REG/edtech-$app-$C:v1.0.8 > /dev/null && docker rm \$cid > /dev/null"
done
rc=$(deploy_rc trust108 "deploy v1.0.8")
[ "$rc" = 15 ] && grep -q '"step":"features_trust","status":"failed"' "$WORK/trust108.jsonl" && grep -q 'no io.edtech.features-trust=1 label' "$WORK/trust108.jsonl" \
  && ! grep -qE '"step":"(backup|migrate|switch)"' "$WORK/trust108.jsonl" \
  && pass "deploy v1.0.8 (no trust label) after a rotation: exit 15 at features_trust, no backup, no migrate, no switch" || fail "deploy trust guard (rc=$rc)"
rc=$(deploy_rc trust108dry "deploy v1.0.8 --dry-run")
[ "$rc" = 15 ] && grep -q '"step":"features_trust","status":"failed"' "$WORK/trust108dry.jsonl" && pass "dry-run v1.0.8: exit 15 too" || fail "dry-run trust guard (rc=$rc)"
expect "after the refusal: $CUR still serving and recorded" sx "[ \"\$(cat $APP/.deploy/current_version)\" = $CUR ]"
rc=$(deploy_rc trustprev "deploy $PREV --dry-run")   # the previous release (at the features floor), images local
grep -q '"step":"features_trust","status":"ok"' "$WORK/trustprev.jsonl" && pass "dry-run $PREV (labelled) after a rotation: the trust guard passes" || fail "dry-run labelled (rc=$rc)"
sx "docker image rm $REG/edtech-backend:v1.0.8 $REG/edtech-frontend-$C:v1.0.8 $REG/edtech-dashboard-$C:v1.0.8 > /dev/null"

say "P-ROT case 13: break-glass from the root shell to key D (the trusted key A 'leaked')"
sx "cp -a $APP/backend/.env.prod /root/env.before"
expect "break-glass: a fingerprint that is not the key's is refused (exit 2), nothing changed" sx "before=\$($TSNAP); /usr/local/lib/edtech/features-trust-reset.sh --pubkey '$KD' --fingerprint '$FE' > /tmp/tr.out 2>&1; rc=\$?; after=\$($TSNAP); [ \$rc = 2 ] && [ \"\$before\" = \"\$after\" ]"
expect "break-glass: through sudo as edtech-ops it is refused" sx "! su -s /bin/bash edtech-ops -c \"sudo -n /usr/local/lib/edtech/features-trust-reset.sh --pubkey '$KD' --fingerprint '$FD'\" < /dev/null > /dev/null 2>&1 && grep -qxF -- '$FA' /etc/edtech/features/rotated"
expect "break-glass: one root command, exit 0, status reset" sx "/usr/local/lib/edtech/features-trust-reset.sh --pubkey '$KD' --fingerprint '$FD' 2>/dev/null | grep -q '\"status\":\"reset\",\"fingerprint\":\"$FD\"'"
expect "break-glass: D in all five places, consistent, the env line too" trusts "$KD" "$FD"
expect "break-glass: rotation_state reset to now with no file hash; .env.prod's other lines unchanged" sx "grep -qE '^[0-9]+ 0{64}\$' /var/lib/edtech/features/rotation_state && cmp -s <(grep -v '^FEATURES_PUBLIC_KEY=' /root/env.before) <(grep -v '^FEATURES_PUBLIC_KEY=' $APP/backend/.env.prod) && [ \"\$(stat -c '%U:%G %a' /root/env.before)\" = \"\$(stat -c '%U:%G %a' $APP/backend/.env.prod)\" ]"
res=$(finstall p111d.json)
if [ "${res%% *}" = 0 ] && grep -q '"status":"installed","version":111,' <<< "$res"; then pass "break-glass: a D-signed file is accepted, with no restart"; else fail "break-glass: D-signed file ($res)"; fi
expect "break-glass: features_status 'trust: rotated <fp D>', valid" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +rotated $FD\$'"
rrefused "a rotation signed by the leaked key A after the break-glass" bad_signature 15 r_ab2.json p110b.json
frefused "a features file signed by the leaked key A after the break-glass" p112a.json bad_signature 15
sx "rm -f /root/env.before"

say "P-ROT case 14: the SSH session dropped in the middle of a rotation D->E"
sleep 2
frot_sign r_de.json kd ke "$C" 0 604800
fsign p113e.json 113 "$C" -60 2592000 exams ke
docker exec "$SRV" sh -c "cd $FT && cat r_de.json p113e.json" > "$WORK/r_de.in"
sx "mv /usr/bin/docker /usr/bin/docker.real && printf '%s\n' '#!/bin/sh' '# test hook: the rotation verifier answers, then the session is dropped before the installer writes' 'case \"\$*\" in *core.feature_rotation_verify*) /usr/bin/docker.real \"\$@\"; rc=\$?; touch /tmp/rot-hook-reached; sleep 8; exit \$rc ;; esac' 'exec /usr/bin/docker.real \"\$@\"' > /usr/bin/docker && chmod 755 /usr/bin/docker"
ops "features rotate" < "$WORK/r_de.in" > "$WORK/rotdrop.out" 2>&1 & pid=$!
for _ in $(seq 1 120); do sx "test -e /tmp/rot-hook-reached" && break; sleep 1; done
kill -9 "$pid" 2> /dev/null; wait "$pid" 2> /dev/null
sx "pkill -KILL -f '^sshd: edtech-ops'" || true
for _ in $(seq 1 60); do sx "! pgrep -f '(features-install[.]sh|/dev/fd/[0-9]+) rotate' > /dev/null" && break; sleep 1; done
sx "mv -f /usr/bin/docker.real /usr/bin/docker && rm -f /tmp/rot-hook-reached"
{ echo "--- dropped rotation: output the client got:"; cat "$WORK/rotdrop.out"; } >> "$LOG"
expect "dropped session: the trust is entirely D or entirely E, consistent (never a mix)" sx "$TRUST_OK && { { grep -qxF -- '$KD' /var/lib/edtech/features/trusted_key && grep -qxF '$FD' /var/lib/edtech/features/rotated; } || { grep -qxF -- '$KE' /var/lib/edtech/features/trusted_key && grep -qxF '$FE' /var/lib/edtech/features/rotated; }; }"
res=$(frotate r_de.json p113e.json)
if [ "${res%% *}" = 0 ] && grep -qE '"status":"(rotated|unchanged)"' <<< "$res"; then pass "dropped session: the same pair again completes (exit 0)"; else fail "dropped session: re-send ($res)"; fi
expect "dropped session: E trusted everywhere, the paired file 113 installed" trusts "$KE" "$FE"
expect "dropped session: the paired file 113 is installed" sx "cmp -s $FT/p113e.json /etc/edtech/features/features.json"
expect "dropped session: features_status 'trust: rotated <fp E>', valid" bash -c "docker exec $SRV bash -c 'cd $APP && PLATFORM_VERSION=$CUR docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status' | grep -qE '^trust: +rotated $FE\$'"

expect "features rotate: no temp file left in /etc/edtech/features, /var/lib/edtech/features or backend/" sx "[ -z \"\$(ls -A /etc/edtech/features /var/lib/edtech/features | grep '^[.]')\" ] && ! ls -A $APP/backend | grep -q '^[.]env[.]prod[.]' && ! ls -d /run/edtech-features.* > /dev/null 2>&1"
expect "features rotate: no other .env.prod value (SECRET_KEY) in any log" sx "! grep -rqF 'test-only-0123456789' /var/log/ 2>/dev/null"
sx "rm -f /root/victim2"
sx "rm -rf $FT /root/victim /root/features.keep"

# ── signed release.json (P10) with the downgrade guard (P5) ─────────────────────────────────────────────────
# Throwaway Ed25519 keys made here for this run only (the real release key is never involved). release.json files
# like scripts/release.py's, listing the registry digests recorded at push time; good ones signed by
# scripts/release_sign.py exactly as the release workflow's `sign` job does, bad ones with ssh-keygen directly.
say "signed releases: throwaway release keys, release.json files"
sx "sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=60/' /etc/edtech/deploy.conf"
ssh-keygen -q -t ed25519 -N '' -C edtech-release -f "$WORK/rel_key"
ssh-keygen -q -t ed25519 -N '' -C edtech-release -f "$WORK/other_key"
docker exec "$SRV" cat /root/digests > "$WORK/digests"
mkrel() {  # mkrel <name> <version> [backend digest of version] [web digests of version] [slug listed] -> $WORK/<name>.json
  python3 - "$WORK/digests" "$WORK/$1.json" "$2" "${3:-$2}" "${4:-$2}" "${5:-$C}" "$C" <<'PY'
import json, sys
digests = {(r, v): d for r, v, d in (line.split() for line in open(sys.argv[1]) if line.strip())}
out, version, bver, wver, slug, c = sys.argv[2:]
ns, sha = 'ghcr.io/example', '0' * 40
def image(app, client, repo, ver):
    d = digests[(repo, ver)]
    name = f'{ns}/edtech-{app}' + (f'-{client}' if client else '')
    return {'app': app, 'client': client, 'image': name, 'tags': [version, sha], 'digest': d, 'ref': f'{name}@{d}', 'size_bytes': 1}
doc = {'schema': 1, 'version': version, 'stable': True, 'git_sha': sha, 'previous_version': None,
       'date': '2026-12-09T00:00:00+00:00',
       'images': {'backend': image('backend', None, 'edtech-backend', bver),
                  'clients': {slug: {app: image(app, slug, f'edtech-{app}-{c}', wver) for app in ('dashboard', 'frontend')}}},
       'skipped_clients': [], 'migrations': [], 'migration_inventory': [], 'changes': [],
       'changelog_markdown': f'## {version} (test)\n\n- "quoted" text, a backslash \\ and non-ASCII: ✓\n'}
with open(out, 'w') as f:
    f.write(json.dumps(doc, indent=2, ensure_ascii=False) + '\n')
PY
}
rsign() {  # rsign <name> <version> : signed by the release workflow's script with the throwaway key -> <name>.json.sig
  RELEASE_SIGNING_KEY=$(cat "$WORK/rel_key") python3 "$ROOT/scripts/release_sign.py" sign --manifest "$WORK/$1.json" \
    --public-key "$WORK/rel_key.pub" --version "$2" --out "$WORK/$1.json.sig" >> "$LOG" 2>&1
}
ksign() {  # ksign <name> <key file> <namespace> : signed directly with any key and namespace
  ssh-keygen -Y sign -f "$2" -n "$3" < "$WORK/$1.json" > "$WORK/$1.json.sig" 2>> "$LOG"
}
frame() {  # frame <out> <release.json> [signature] : deploy's stdin: the token line, then the length-prefixed parts
  { printf '%s\n' "$TOKEN"; printf '%s\n' "$(wc -c < "$2" | tr -d ' ')"; cat "$2"
    if [ -n "${3:-}" ]; then printf '%s\n' "$(wc -c < "$3" | tr -d ' ')"; cat "$3"; fi; } > "$WORK/$1.in"
}
sigfield() { python3 -c 'import json,sys; print(json.loads(open(sys.argv[1]).readline())["release_signature"])' "$WORK/$1.jsonl" 2>/dev/null; }
recorded() { sx "[ \"\$(cat $APP/.deploy/current_version)\" = $1 ]"; }
mkrel r110 v1.1.0; rsign r110 v1.1.0; frame r110 "$WORK/r110.json" "$WORK/r110.json.sig"
mkrel r111 v1.1.1; rsign r111 v1.1.1; frame r111 "$WORK/r111.json" "$WORK/r111.json.sig"
mkrel r112 v1.1.2; rsign r112 v1.1.2; frame r112 "$WORK/r112.json" "$WORK/r112.json.sig"
expect "release_sign.py produced the three signatures" bash -c "for n in r110 r111 r112; do head -n 1 $WORK/\$n.json.sig | grep -qx -- '-----BEGIN SSH SIGNATURE-----' || exit 1; done"

say "the shared deploy-frame vector (backend/core/test_vectors/deploy_frame/: the control plane's writer must produce frame.bin)"
expect "frame vector, on the runner: deploy.sh's read_frame returns release.json and .sig byte for byte; the signature verifies" \
  bash "$HERE/frame-vector.sh" "$ROOT/scripts/server/deploy.sh" "$ROOT/backend/core/test_vectors/deploy_frame"
docker cp "$ROOT/backend/core/test_vectors/deploy_frame/." "$SRV:/tmp/frame-vector/"
expect "frame vector, on the server as root: the installed deploy.sh's release_check verifies it (pinned: real run and dry-run), refuses it broken, and reads nothing of it unpinned" \
  sx "bash /tmp/setup/tests/frame-vector.sh --full /usr/local/lib/edtech/deploy.sh /tmp/frame-vector"

say "signed releases: no release key pinned yet (the transition) -> unsigned allowed, with a WARNING"
rc=$(deploy_rc p10dry "deploy v1.1.0 --dry-run")
[ "$rc" = 0 ] && [ "$(sigfield p10dry)" = not_pinned ] && grep -q 'WARNING: unsigned release (no release key pinned' "$WORK/p10dry.jsonl" \
  && pass "no key pinned, dry-run: exit 0, release_signature not_pinned, WARNING" || fail "no key pinned, dry-run (rc=$rc)"
rc=$(deploy_rc p10unsigned "deploy v1.1.0" token)
[ "$rc" = 0 ] && [ "$(sigfield p10unsigned)" = not_pinned ] && grep -q 'WARNING: unsigned release' "$WORK/p10unsigned.jsonl" && recorded v1.1.0 \
  && pass "no key pinned, old single-line stdin (token only): deployed v1.1.0 unsigned, exit 0, WARNING" || fail "no key pinned, unsigned deploy (rc=$rc)"
expect "no key pinned: the WARNING is in syslog too" sx "grep -q 'edtech-deploy.*WARNING: unsigned release v1.1.0 (no release key pinned)' /var/log/auth.log"
# The panel sends the full frame on every run, also before a key is pinned: deploy.sh then reads at most line 1 and
# the rest is never read (no hang, no error), over SSH + sudo exactly as the control plane runs it.
rc=$(deploy_in p10framedry "deploy v1.1.0 --dry-run" "$WORK/r110.in")
[ "$rc" = 0 ] && [ "$(sigfield p10framedry)" = not_pinned ] \
  && pass "no key pinned, dry-run with the full signed frame on stdin: exit 0, not_pinned (frame ignored)" || fail "no key pinned, dry-run with a frame (rc=$rc)"
rc=$(deploy_in p10framerun "deploy v1.1.0" "$WORK/r110.in")
[ "$rc" = 0 ] && [ "$(sigfield p10framerun)" = not_pinned ] && grep -q '"step":"result","status":"unchanged"' "$WORK/p10framerun.jsonl" \
  && pass "no key pinned, real re-run with the full signed frame on stdin: exit 0 unchanged, not_pinned (frame ignored)" || fail "no key pinned, real run with a frame (rc=$rc)"

say "signed releases: edtech-ops-setup.sh pins the key from scripts/server/release-signing.pub"
docker cp "$WORK/rel_key.pub" "$SRV:/tmp/setup/release-signing.pub"
sx "chown root:root /tmp/setup/release-signing.pub"
setup_rel() {  # setup_rel <name> <check on its output> : edtech-ops-setup.sh must exit 0 and the check pass; else its output is shown
  local rc
  sx "/tmp/setup/edtech-ops-setup.sh --pubkey /tmp/setup/cp_key.pub --app-dir $APP --no-reload > /tmp/$1.out 2>&1"; rc=$?
  if [ $rc -eq 0 ] && sx "$2"; then return 0; fi
  { echo "--- edtech-ops-setup.sh exit $rc; its output:"; docker exec "$SRV" cat "/tmp/$1.out"; echo "--- floor:"; sx "ls -la /var/lib/edtech /var/lib/edtech/features; cat /var/lib/edtech/features/floor; /usr/local/lib/edtech/features-install.sh --init-floor < /dev/null; echo init-floor rc=\$?"; } 2>&1 | tee -a "$LOG" >&3
  return 1
}
expect "setup with release-signing.pub: exit 0, reports the key pinned (with its fingerprint), something changed" setup_rel setup-rel "grep -q '^release key pinned: /etc/edtech/release_signers (SHA256:' /tmp/setup-rel.out && grep -qE 'changed: [1-9]' /tmp/setup-rel.out && ! grep -q REPLACED /tmp/setup-rel.out"
expect "release_signers: root 0644, one allowed_signers line (identity edtech-release, namespace edtech-release-v1, the key)" sx "[ \"\$(stat -c '%U:%G %a' /etc/edtech/release_signers)\" = 'root:root 644' ] && [ \"\$(cat /etc/edtech/release_signers)\" = \"edtech-release namespaces=\\\"edtech-release-v1\\\" \$(cut -d' ' -f1,2 /tmp/setup/release-signing.pub)\" ]"
expect "setup with release-signing.pub again: exit 0, changes nothing" setup_rel setup-rel2 "grep -q 'changed: 0' /tmp/setup-rel2.out"
ssh-keygen -q -t ed25519 -N '' -C throwaway-other -f "$WORK/rel_key_swap" && docker cp "$WORK/rel_key_swap.pub" "$SRV:/tmp/release-signing.pub.swap"
sx "cp /tmp/setup/release-signing.pub /tmp/release-signing.pub.orig && cp /tmp/release-signing.pub.swap /tmp/setup/release-signing.pub && chown root:root /tmp/setup/release-signing.pub"
expect "setup with a DIFFERENT release-signing.pub: exit 0, a loud REPLACED line old fp -> new fp, telling the owner to compare with Bitwarden" setup_rel setup-relswap "grep -qE '^!!! REPLACED pinned release key SHA256:[A-Za-z0-9+/]+ -> SHA256:[A-Za-z0-9+/]+\$' /tmp/setup-relswap.out && grep -q Bitwarden /tmp/setup-relswap.out"
sx "cp /tmp/release-signing.pub.orig /tmp/setup/release-signing.pub && chown root:root /tmp/setup/release-signing.pub"
expect "setup with the original release-signing.pub back: exit 0, REPLACED again, the original key pinned" setup_rel setup-relback "grep -q '^!!! REPLACED pinned release key' /tmp/setup-relback.out && grep -qF \"\$(cut -d' ' -f2 /tmp/release-signing.pub.orig)\" /etc/edtech/release_signers"
sx "printf 'edtech-release not-a-key\\n' > /etc/edtech/release_signers"
expect "setup over an unreadable pinned release key: exit 0, REPLACED unreadable -> new fp, the rewrite counted and listed" setup_rel setup-relbad "grep -qE '^!!! REPLACED pinned release key unreadable -> SHA256:[A-Za-z0-9+/]+\$' /tmp/setup-relbad.out && grep -q 'changed: 1\$' /tmp/setup-relbad.out && grep -qx '  /etc/edtech/release_signers' /tmp/setup-relbad.out && grep -qF \"\$(cut -d' ' -f2 /tmp/release-signing.pub.orig)\" /etc/edtech/release_signers"
sx "mv /tmp/setup/release-signing.pub /tmp/release-signing.pub.keep"
expect "setup without release-signing.pub: exit 0, the pinned key is kept (never removed)" setup_rel setup-rel3 "grep -q 'changed: 0' /tmp/setup-rel3.out && grep -q '^edtech-release ' /etc/edtech/release_signers"
sx "sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=60/' /etc/edtech/deploy.conf"

say "signed releases: refused while the key is pinned (exit 4 in preflight, nothing changed)"
p10_refused() {  # p10_refused <name> <title> <expected text> : the run exited 4, release_signature refused, text in the output, v1.1.0 still recorded
  if [ "$rc" = 4 ] && [ "$(sigfield "$1")" = refused ] && grep -qF -- "$3" "$WORK/$1.jsonl" && ! grep -q '"step":"backup"' "$WORK/$1.jsonl" && recorded v1.1.0; then
    pass "key pinned, $2: exit 4, release_signature refused, nothing changed"
  else fail "key pinned, $2 (rc=$rc, release_signature=$(sigfield "$1"))"; fi
}
rc=$(deploy_rc p10old "deploy v1.1.2" token); p10_refused p10old "old single-line stdin (token only)" "no signed release.json on stdin"
rc=$(deploy_rc p10none "deploy v1.1.2"); p10_refused p10none "nothing on stdin" "no signed release.json on stdin"
frame nosig "$WORK/r112.json"
rc=$(deploy_in p10nosig "deploy v1.1.2" "$WORK/nosig.in"); p10_refused p10nosig "release.json with no signature" "no signature: stdin ended after release.json"
n=0
for len in abc 0 012 -5 ' 12' '12 ' 99999999 1048577; do
  n=$((n + 1)); { printf '%s\n' "$TOKEN"; printf '%s\n' "$len"; cat "$WORK/r112.json"; } > "$WORK/badlen$n.in"
  rc=$(deploy_in "p10len$n" "deploy v1.1.2" "$WORK/badlen$n.in"); p10_refused "p10len$n" "malformed length line '$len'" "malformed stdin: the release.json length line"
done
{ printf '%s\n' "$TOKEN"; printf '%s\n' "$(( $(wc -c < "$WORK/r112.json") + 50 ))"; cat "$WORK/r112.json"; } > "$WORK/longlen.in"
rc=$(deploy_in p10long "deploy v1.1.2" "$WORK/longlen.in"); p10_refused p10long "a length longer than what follows" "stdin ended after"
{ printf '%s\n' "$TOKEN"; printf '%s\n' "$(wc -c < "$WORK/r112.json" | tr -d ' ')"; cat "$WORK/r112.json"; printf 'x\n'; cat "$WORK/r112.json.sig"; } > "$WORK/badsiglen.in"
rc=$(deploy_in p10siglen "deploy v1.1.2" "$WORK/badsiglen.in"); p10_refused p10siglen "a malformed signature length line" "malformed stdin: the release.json.sig length line"
sed 's/"changes": \[\]/"changes": [ ]/' "$WORK/r112.json" > "$WORK/r112t.json"
frame tampered "$WORK/r112t.json" "$WORK/r112.json.sig"
rc=$(deploy_in p10bad "deploy v1.1.2" "$WORK/tampered.in"); p10_refused p10bad "bad signature (release.json changed after signing)" "signature NOT valid"
cp "$WORK/r112.json" "$WORK/rother.json"; ksign rother "$WORK/other_key" edtech-release-v1; frame other "$WORK/rother.json" "$WORK/rother.json.sig"
rc=$(deploy_in p10other "deploy v1.1.2" "$WORK/other.in"); p10_refused p10other "signed by a different key" "signature NOT valid"
cp "$WORK/r112.json" "$WORK/rns.json"; ksign rns "$WORK/rel_key" file; frame ns "$WORK/rns.json" "$WORK/rns.json.sig"
rc=$(deploy_in p10ns "deploy v1.1.2" "$WORK/ns.in"); p10_refused p10ns "the right key, wrong namespace (file)" "signature NOT valid"
mkrel r113 v1.1.3 v1.1.2 v1.1.2; rsign r113 v1.1.3; frame r113 "$WORK/r113.json" "$WORK/r113.json.sig"
rc=$(deploy_in p10ver "deploy v1.1.2" "$WORK/r113.in"); p10_refused p10ver "a validly signed release.json for another version" 'release.json is for version \"v1.1.3\", not the requested v1.1.2'
mkrel rslug v1.1.2 v1.1.2 v1.1.2 other-client; rsign rslug v1.1.2; frame slug "$WORK/rslug.json" "$WORK/rslug.json.sig"
rc=$(deploy_in p10slug "deploy v1.1.2" "$WORK/slug.in"); p10_refused p10slug "this server's client not listed" "does not list this server's client '$C'"
mutrel() {  # mutrel <name> <python statement on d> : a copy of r112.json changed, signed with the release key -> $WORK/<name>.in
  python3 - "$WORK/r112.json" "$WORK/$1.json" "$2" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
exec(sys.argv[3])
open(sys.argv[2], 'w').write(json.dumps(d, indent=2, ensure_ascii=False) + '\n')
PY
  ksign "$1" "$WORK/rel_key" edtech-release-v1; frame "$1" "$WORK/$1.json" "$WORK/$1.json.sig"
}
mutrel unstable "d['stable'] = False"
rc=$(deploy_in p10unstable "deploy v1.1.2" "$WORK/unstable.in"); p10_refused p10unstable "a signed release.json with stable false" "is not a stable release"
mutrel schema2 "d['schema'] = 2"
rc=$(deploy_in p10schema "deploy v1.1.2" "$WORK/schema2.in"); p10_refused p10schema "a signed release.json with schema 2" "schema is '2', not 1"
mutrel repo "d['images']['backend']['image'] = 'ghcr.io/example/edtech-other'"
rc=$(deploy_in p10repo "deploy v1.1.2" "$WORK/repo.in"); p10_refused p10repo "a signed release.json naming another repository" "is not a edtech-backend repository"
mutrel baddig "d['images']['backend']['digest'] = 'sha256:abc'"
rc=$(deploy_in p10baddig "deploy v1.1.2" "$WORK/baddig.in"); p10_refused p10baddig "a signed release.json with a malformed digest" "images.backend.digest is not sha256:<64 hex>"
{ printf '%s\n' "$TOKEN"; printf '%s\r\n' "$(wc -c < "$WORK/r112.json" | tr -d ' ')"; cat "$WORK/r112.json"; } > "$WORK/crlen.in"
rc=$(deploy_in p10cr "deploy v1.1.2" "$WORK/crlen.in"); p10_refused p10cr "a CR at the end of the length line" "malformed stdin: the release.json length line"
expect "a malformed length line is never echoed: only its length is reported" bash -c "grep -q 'got a line of 3 characters' $WORK/p10len1.jsonl && ! grep -q 'got abc' $WORK/p10len1.jsonl"
expect "the refused runs pulled nothing: no v1.1.2 image on the server" sx "! docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -q ':v1.1.2\$'"

say "signed releases: dry-run"
rc=$(deploy_rc p10drynone "deploy v1.1.2 --dry-run")
[ "$rc" = 0 ] && [ "$(sigfield p10drynone)" = not_provided ] && grep -q '"step":"release_signature","status":"planned"' "$WORK/p10drynone.jsonl" \
  && pass "key pinned, dry-run with stdin closed: exit 0, release_signature not_provided, the refusal of the real run planned" || fail "dry-run not_provided (rc=$rc)"
rc=$(deploy_in p10dryok "deploy v1.1.2 --dry-run" "$WORK/r112.in")
[ "$rc" = 0 ] && [ "$(sigfield p10dryok)" = verified ] && grep -q 'pull by digest' "$WORK/p10dryok.jsonl" \
  && pass "key pinned, dry-run with the signed release: exit 0, release_signature verified, a pull by digest planned" || fail "dry-run verified (rc=$rc)"
rc=$(deploy_in p10drybad "deploy v1.1.2 --dry-run" "$WORK/other.in")
[ "$rc" = 4 ] && [ "$(sigfield p10drybad)" = refused ] && pass "key pinned, dry-run with a bad signature: exit 4" || fail "dry-run bad signature (rc=$rc)"

say "signed releases: images pulled and checked BY THE SIGNED DIGESTS"
mkrel rdig v1.1.2 v1.1.0 v1.1.2; rsign rdig v1.1.2; frame dig "$WORK/rdig.json" "$WORK/rdig.json.sig"
rc=$(deploy_in p10dig "deploy v1.1.2" "$WORK/dig.in")
[ "$rc" = 11 ] && [ "$(sigfield p10dig)" = verified ] && grep -q "edtech-backend@sha256:[0-9a-f]*: label version 'v1.1.0' is not v1.1.2" "$WORK/p10dig.jsonl" \
  && ! grep -q '"step":"switch"' "$WORK/p10dig.jsonl" && recorded v1.1.0 \
  && pass "digest mismatch (signed backend digest is another release's image): exit 11 at verify_images, no switch" || fail "digest mismatch (rc=$rc)"
expect "digest mismatch: no v1.1.2 tag was pointed at the wrong image" sx "! docker image inspect $REG/edtech-backend:v1.1.2 > /dev/null 2>&1"
rc=$(deploy_in p10ok "deploy v1.1.2" "$WORK/r112.in")
[ "$rc" = 0 ] && [ "$(sigfield p10ok)" = verified ] && grep -q '"step":"result","status":"deployed"' "$WORK/p10ok.jsonl" && recorded v1.1.2 \
  && pass "signed v1.1.2: verified, deployed, exit 0" || fail "signed deploy (rc=$rc)"
expect "signed v1.1.2: pulled by digest (@sha256 refs in the images step), tags pointed at the signed digests" python3 - "$WORK/p10ok.jsonl" "$WORK/r112.json" <<'PY2'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
rel = json.load(open(sys.argv[2]))
steps = {l['step']: l for l in lines}
want = [rel['images']['backend']['digest']] + [i['digest'] for i in next(iter(rel['images']['clients'].values())).values()]
assert all(d in steps['preflight']['output'] for d in want), steps['preflight']['output']
assert steps['verify_images']['output'].count('(signed digest)') == 3, steps['verify_images']['output']
PY2
expect "signed v1.1.2: django, worker, frontend and dashboard run exactly the images of the signed digests" sx "cd $APP && for s in django worker frontend dashboard; do id=\$(PLATFORM_VERSION=v1.1.2 docker compose -f docker-compose.prod.yml ps -q \$s) && img=\$(docker inspect -f '{{.Image}}' \$id) || exit 1; case \$s in django|worker) r=edtech-backend ;; *) r=edtech-\$s-$C ;; esac; d=\$(grep \"^\$r v1.1.2 \" /root/digests | cut -d' ' -f3); [ \"\$img\" = \"\$(docker image inspect -f '{{.Id}}' $REG/\$r@\$d)\" ] || exit 1; done"
rc=$(deploy_in p10same "deploy v1.1.2" "$WORK/r112.in")
[ "$rc" = 0 ] && [ "$(sigfield p10same)" = verified ] && grep -q '"status":"unchanged"' "$WORK/p10same.jsonl" \
  && pass "same-version re-deploy with the signed release: exit 0, unchanged" || fail "same-version re-deploy (rc=$rc)"

say "signed releases: same version, new signed frontend/dashboard digests (a verified client rebuild, GAP 8b)"
svcimg() { sx "cd $APP && docker inspect -f '{{.Image}}' \$(PLATFORM_VERSION=v1.1.2 docker compose -f docker-compose.prod.yml ps -q $1)"; }
digimg() { sx "d=\$(grep '^$1 $2 ' /root/digests | cut -d' ' -f3) && docker image inspect -f '{{.Id}}' $REG/$1@\$d"; }
same_result() {  # same_result <name> <status> <exit> <dry true|false> <changed services, comma-separated, or ->
  python3 - "$WORK/$1.jsonl" "$2" "$3" "$4" "$5" <<'PY3'
import json, sys
f, status, code, dry, changed = sys.argv[1:]
r = [json.loads(l) for l in open(f) if l.strip()][-1]
assert r['step'] == 'result' and r['status'] == status and r['exit_code'] == int(code) and r['dry_run'] == (dry == 'true'), r
assert r['version'] == 'v1.1.2' and r['fresh'] is False, r
if changed == '-':
    assert 'changed_services' not in r, r
else:
    assert r['changed_services'] == changed.split(','), r
PY3
}
mkrel rreb1 v1.1.2 v1.1.2 v1.1.2r1; rsign rreb1 v1.1.2; frame reb1 "$WORK/rreb1.json" "$WORK/rreb1.json.sig"
mkrel rreb2 v1.1.2 v1.1.2 v1.1.2r2; rsign rreb2 v1.1.2; frame reb2 "$WORK/rreb2.json" "$WORK/rreb2.json.sig"
B0=$(svcimg django); W0=$(svcimg worker); F0=$(svcimg frontend); D0=$(svcimg dashboard); DJ0=$(sx "cd $APP && PLATFORM_VERSION=v1.1.2 docker compose -f docker-compose.prod.yml ps -q django")
H0=$(sx "wc -l < $APP/.deploy/history.jsonl"); BK0=$(sx "ls /root/backups | wc -l")
rc=$(deploy_in sameverdry "deploy v1.1.2 --dry-run" "$WORK/reb1.in")
[ "$rc" = 0 ] && same_result sameverdry dry-run 0 true frontend,dashboard && grep -q '"step":"update_images","status":"planned"' "$WORK/sameverdry.jsonl" \
  && ! grep -q '"step":"unchanged"' "$WORK/sameverdry.jsonl" && sx "! docker image inspect $REG/edtech-frontend-$C@\$(grep '^edtech-frontend-$C v1.1.2r1 ' /root/digests | cut -d' ' -f3) > /dev/null 2>&1" \
  && pass "same version, new signed web digests, dry-run: exit 0, changed_services [frontend, dashboard], update_images planned, nothing pulled" || fail "same-version dry-run (rc=$rc)"
rc=$(deploy_in samever "deploy v1.1.2" "$WORK/reb1.in")
[ "$rc" = 0 ] && [ "$(sigfield samever)" = verified ] && same_result samever updated_images 0 false frontend,dashboard \
  && ! grep -qE '"step":"(backup|migrate|migration_gate|switch|prune)"' "$WORK/samever.jsonl" && grep -q '"step":"update_images","status":"ok"' "$WORK/samever.jsonl" && recorded v1.1.2 \
  && pass "same version, new signed web digests: exit 0 updated_images, changed_services [frontend, dashboard]; no backup, migrate, switch or prune" || fail "same-version update (rc=$rc)"
[ "$(svcimg frontend)" = "$(digimg edtech-frontend-$C v1.1.2r1)" ] && [ "$(svcimg dashboard)" = "$(digimg edtech-dashboard-$C v1.1.2r1)" ] && [ "$(svcimg frontend)" != "$F0" ] && [ "$(svcimg dashboard)" != "$D0" ] \
  && [ "$(svcimg django)" = "$B0" ] && [ "$(svcimg worker)" = "$W0" ] && [ "$(sx "cd $APP && PLATFORM_VERSION=v1.1.2 docker compose -f docker-compose.prod.yml ps -q django")" = "$DJ0" ] \
  && pass "after the update: frontend and dashboard run the new signed digests; django and worker untouched (same container)" || fail "same-version update: images"
expect "after the update: the v1.1.2 tags point at the new signed digests; one history line updated_images; no backup" \
  sx "[ \"\$(docker image inspect -f '{{.Id}}' $REG/edtech-frontend-$C:v1.1.2)\" = '$(digimg edtech-frontend-$C v1.1.2r1)' ] && [ \$(wc -l < $APP/.deploy/history.jsonl) = $((H0 + 1)) ] && tail -n 1 $APP/.deploy/history.jsonl | grep -q '\"result\":\"updated_images\",\"services\":\[\"frontend\",\"dashboard\"\]' && [ \$(ls /root/backups | wc -l) = $BK0 ]"
rc=$(deploy_in samever2 "deploy v1.1.2" "$WORK/reb1.in")
[ "$rc" = 0 ] && same_result samever2 unchanged 0 false - && pass "the same rebuild again: exit 0, unchanged" || fail "same rebuild again (rc=$rc)"
rc=$(deploy_in samever2dry "deploy v1.1.2 --dry-run" "$WORK/reb1.in")
[ "$rc" = 0 ] && same_result samever2dry dry-run 0 true - && grep -q '"step":"unchanged","status":"planned"' "$WORK/samever2dry.jsonl" \
  && pass "the same rebuild again, dry-run: exit 0, unchanged planned, no changed_services" || fail "same rebuild again, dry-run (rc=$rc)"
# A signed release.json of the same version with another backend (here v1.1.0's): refused, nothing changed.
F1=$(svcimg frontend)
rc=$(deploy_in samebedry "deploy v1.1.2 --dry-run" "$WORK/dig.in")
[ "$rc" = 11 ] && grep -q '"step":"same_version_check","status":"failed"' "$WORK/samebedry.jsonl" \
  && pass "same version, another signed backend, dry-run: exit 11 (the real run would refuse)" || fail "same version, other backend, dry-run (rc=$rc)"
rc=$(deploy_in samebe "deploy v1.1.2" "$WORK/dig.in")
[ "$rc" = 11 ] && grep -q '"step":"same_version_check","status":"failed"' "$WORK/samebe.jsonl" && ! grep -qE '"step":"(verify_images|update_images|backup)"' "$WORK/samebe.jsonl" \
  && [ "$(svcimg django)" = "$B0" ] && [ "$(svcimg frontend)" = "$F1" ] && sx "[ \"\$(docker image inspect -f '{{.Id}}' $REG/edtech-frontend-$C:v1.1.2)\" = '$F1' ]" && recorded v1.1.2 \
  && pass "same version, another signed backend: exit 11 at same_version_check, no tag moved, nothing recreated" || fail "same version, other backend (rc=$rc)"
# A rebuild whose new frontend fails its health check: back on the images that ran before (r1), healthy.
D1=$(svcimg dashboard)
rc=$(deploy_in samebad "deploy v1.1.2" "$WORK/reb2.in")
[ "$rc" = 20 ] && same_result samebad rolled_back 20 false frontend,dashboard && grep -q '"step":"rollback_verify","status":"ok"' "$WORK/samebad.jsonl" \
  && [ "$(svcimg frontend)" = "$F1" ] && [ "$(svcimg dashboard)" = "$D1" ] && [ "$(svcimg django)" = "$B0" ] && recorded v1.1.2 \
  && sx "[ \"\$(docker image inspect -f '{{.Id}}' $REG/edtech-frontend-$C:v1.1.2)\" = '$F1' ] && tail -n 1 $APP/.deploy/history.jsonl | grep -q '\"result\":\"rolled_back\",\"services\"'" \
  && pass "same version, a failing rebuilt frontend: exit 20, frontend/dashboard back on the images that ran before, tags too, v1.1.2 recorded" || fail "same version, failing rebuild (rc=$rc)"
rc=$(deploy_in samever3 "deploy v1.1.2" "$WORK/reb1.in")
[ "$rc" = 0 ] && same_result samever3 unchanged 0 false - && pass "after that rollback, the accepted rebuild again: unchanged (healthy, on its signed images)" || fail "after the rollback (rc=$rc)"

say "signed releases: the replay of an older, validly signed release.json is refused (P5)"
rc=$(deploy_in p10replay "deploy v1.1.0" "$WORK/r110.in")
[ "$rc" = 4 ] && grep -q 'v1.1.0 is older than the running version v1.1.2' "$WORK/p10replay.jsonl" && recorded v1.1.2 \
  && pass "replay of the signed v1.1.0 while v1.1.2 runs: exit 4 (downgrade guard)" || fail "replay (rc=$rc)"
rc=$(deploy_in p10replaydry "deploy v1.1.0 --dry-run" "$WORK/r110.in")
[ "$rc" = 4 ] && pass "replay as a dry-run: exit 4 too" || fail "replay dry-run (rc=$rc)"
out=$(ops "deploy v1.1.0 --allow-downgrade" < "$WORK/r110.in" 2>&1); rc=$?
[ $rc -eq 126 ] && pass "ssh refused: 'deploy v1.1.0 --allow-downgrade' (the dispatcher never passes it)" || fail "dispatcher and --allow-downgrade (rc=$rc: $out)"
rc=$(root_rc p10root "v1.1.0 --allow-downgrade" "$WORK/r110.in")
[ "$rc" = 0 ] && [ "$(sigfield p10root)" = verified ] && grep -q '"step":"override","status":"warning"' "$WORK/p10root.jsonl" && recorded v1.1.0 \
  && pass "root shell: deploy.sh v1.1.0 --allow-downgrade with the signed release: deployed, override audited" || fail "root override (rc=$rc)"
expect "the override line is in deploy-log.jsonl" sx "tail -n 40 $APP/.deploy/deploy-log.jsonl | grep -q '\"step\":\"override\".*--allow-downgrade: v1.1.0 is older than the running version v1.1.2'"
rc=$(root_rc p10rootnosig "v1.1.2" "$WORK/token.in")
[ "$rc" = 4 ] && [ "$(sigfield p10rootnosig)" = refused ] && pass "root shell, key pinned, no signed release: refused too (exit 4; no override exists)" || fail "root shell without a signature (rc=$rc)"

say "signed releases: the automatic rollback is unaffected"
rc=$(deploy_in p10broken "deploy v1.1.1" "$WORK/r111.in")
[ "$rc" = 20 ] && [ "$(sigfield p10broken)" = verified ] && grep -q '"status":"rolled_back"' "$WORK/p10broken.jsonl" \
  && pass "signed v1.1.1 (health fails): exit 20, rolled back" || fail "signed rollback (rc=$rc)"
expect "after the rollback: v1.1.0 serving, healthy and recorded" sx "cd $APP && PLATFORM_VERSION=v1.1.0 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.1.0\"' && [ \"\$(cat .deploy/current_version)\" = v1.1.0 ]"
expect "no release.json part left in RAM (/dev/shm, /run)" sx "! ls -d /dev/shm/edtech-release.* /run/edtech-release.* 2>/dev/null | grep -q ."
sx "sed -i 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=150/' /etc/edtech/deploy.conf"

say "panel-endpoints set with a new registry host on a running stack (GAP 15): re-tagged, nothing restarted; and back"
MOVED=registry.moved.example/edtech
running() { sx "docker ps -q --no-trunc | sort"; }
before_ids=$(running)
printf '%s\n' "{\"registry_host\":\"$MOVED\",\"hooks_base_url\":\"https://hooks.moved.example\"}" | ops "panel-endpoints set" > "$WORK/pe-move.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pe_field "$WORK/pe-move.out" status)" = updated ] && [ "$(pe_field "$WORK/pe-move.out" retagged)" -ge 3 ] \
  && [ "$(pe_field "$WORK/pe-move.out" untagged)" = "$(pe_field "$WORK/pe-move.out" retagged)" ] && [ "$(running)" = "$before_ids" ] \
  && sx "grep -qx 'REGISTRY_HOST=$MOVED' $APP/.env && [ -z \"\$(docker image ls -q $REG/edtech-backend)\" ] && for s in django frontend dashboard; do id=\$(cd $APP && PLATFORM_VERSION=v1.1.0 docker compose -f docker-compose.prod.yml ps -q \$s) && img=\$(docker inspect -f '{{.Image}}' \$id) && repo=edtech-\$s-$C && [ \$s != django ] || repo=edtech-backend; [ \"\$(docker image inspect -f '{{.Id}}' $MOVED/\$repo:v1.1.0)\" = \"\$img\" ] || exit 1; done" \
  && pass "new registry host: every running service's image found under it (same ID), old tags gone, no container restarted" || fail "panel-endpoints move (rc=$rc: $(cat "$WORK/pe-move.out"))"
expect "new registry host: the stack still answers on v1.1.0" sx "cd $APP && PLATFORM_VERSION=v1.1.0 docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show | grep -q '\"version\": \"v1.1.0\"'"
printf '%s\n' "$PE_SAME" | ops "panel-endpoints set" > "$WORK/pe-back.out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ "$(pe_field "$WORK/pe-back.out" status)" = updated ] && [ "$(running)" = "$before_ids" ] \
  && sx "cmp -s $APP/.env /tmp/pe-env.before && [ -z \"\$(docker image ls -q $MOVED/edtech-backend)\" ] && docker image inspect $REG/edtech-backend:v1.1.0 > /dev/null" \
  && pass "and back: .env byte-identical to before, images under the suite's registry again, no container restarted" || fail "panel-endpoints back (rc=$rc: $(cat "$WORK/pe-back.out"))"
rc=$(deploy_in pe-after "deploy v1.1.2" "$WORK/r112.in")
[ "$rc" = 0 ] && recorded v1.1.2 && pass "after the move and back: a signed deploy (v1.1.2) succeeds" || fail "deploy after panel-endpoints (rc=$rc)"

rm -f "$WORK/sampling"; wait $SAMPLER 2>/dev/null
say "the token never appears anywhere on the server"
samples=$(wc -l < "$WORK/sampler.samples" | tr -d ' '); hits=$(paste -sd+ "$WORK/sampler.hits" | bc)
[ "$hits" = 0 ] && pass "ps / process environments: 0 hits in $samples samples during the deploys" || fail "token seen in processes ($hits)"
files=$(printf '%s' "$TOKEN" | docker exec -i "$SRV" grep -rlaF -f - / --exclude-dir=proc --exclude-dir=sys 2>/dev/null)
[ -z "$files" ] && pass "files: token in no file on the server (incl. /dev/shm, logs, docker data, backups)" || fail "token found in files: $files"
hist=$(sx "for i in \$(docker images -q | sort -u); do docker history --no-trunc --format '{{.CreatedBy}}' \$i; docker image inspect \$i; done; for c in \$(docker ps -aq); do docker inspect \$c; done" | grep -cF -- "$TOKEN")
[ "$hist" = 0 ] && pass "image history, image config, container config: no token" || fail "token in docker metadata ($hist)"
out_hits=$(cat "$WORK"/*.jsonl "$WORK"/*.err | grep -cF -- "$TOKEN")
[ "$out_hits" = 0 ] && pass "deploy output (all runs): no token" || fail "token in deploy output ($out_hits)"

say "summary"
printf '%s\n' "${RESULTS[@]}" | tee -a "$LOG" | grep -c PASS | xargs printf 'passed: %s\n'
failed=$(printf '%s\n' "${RESULTS[@]}" | grep -c '^FAIL')
echo "failed: $failed   (log: $LOG)"
[ "$failed" -eq 0 ]
