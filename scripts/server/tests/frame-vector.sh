#!/usr/bin/env bash
# shellcheck disable=SC2034  # the variables set here are read by deploy.sh's own functions, loaded with eval
# frame-vector.sh [--full] <deploy.sh> <vector dir> : the shared deploy-frame test vector
# (backend/core/test_vectors/deploy_frame/, its README) against deploy.sh's OWN stdin reader.
#
# The functions are cut out of the given deploy.sh by name (set_token, read_part, read_frame, release_flatten,
# release_get, release_check) and loaded with eval, so this checks the code a server runs, not a copy. A renamed or
# missing function fails the run.
#
#   default  read_frame on frame.bin: exit 0, release.json and release.json.sig byte-identical to the vector's files,
#            the token line = token.txt; the signature verifies with the vector's allowed_signers exactly as
#            deploy.sh calls ssh-keygen; and a few broken frames are refused. Any machine with bash, ssh-keygen,
#            head, cmp (GNU stat/timeout are used when present, else a minimal stand-in: macOS).
#   --full   also deploy.sh's release_check end to end with the vector's key pinned (root only: it checks that the
#            pinned file is root-owned; GNU coreutils). Run by run.sh inside the throwaway Ubuntu server container
#            on the installed /usr/local/lib/edtech/deploy.sh.
#
# Prints one PASS/FAIL line per check; exit 0 only when every check passed.
set -uo pipefail
export LC_ALL=C

FULL=0
if [ "${1:-}" = --full ]; then FULL=1; shift; fi
[ $# -eq 2 ] || { echo "usage: frame-vector.sh [--full] <deploy.sh> <vector dir>"; exit 2; }
DEPLOY=$1
V=$2
for f in release.json release.json.sig allowed_signers token.txt frame.bin; do
  [ -f "$V/$f" ] || { echo "FAIL  missing $V/$f"; exit 1; }
done

FAILED=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILED=1; }

# ── deploy.sh's functions and constants ──────────────────────────────────────────────────────────────────────
extract() {  # extract <function> : its definition, from "<name>() {" to the first line that is exactly "}"
  awk -v f="$1" 'index($0, f "() {") == 1 { on = 1 } on { print } on && $0 == "}" { exit }' "$DEPLOY"
}
for fn in set_token read_part read_frame release_flatten release_get release_check; do
  def=$(extract "$fn")
  [ -n "$def" ] || { echo "FAIL  deploy.sh has no function $fn (renamed? update this test and the vector README)"; exit 1; }
  eval "$def"
done
consts() {  # consts <first name> : a "readonly A=x B=y   # comment" line of deploy.sh, without readonly/comment
  grep -E "^readonly $1=" "$DEPLOY" | head -n 1 | sed -e 's/^readonly //' -e 's/[[:space:]]*#.*$//'
}
RELEASE_MAX=""; SIG_MAX=""; RELEASE_IDENTITY=""; RELEASE_NAMESPACE=""
eval "$(consts RELEASE_MAX)"
eval "$(consts RELEASE_IDENTITY)"
[ "$RELEASE_MAX" = 1048576 ] && [ "$SIG_MAX" = 16384 ] && pass "deploy.sh limits: RELEASE_MAX=1048576, SIG_MAX=16384" \
  || fail "deploy.sh limits changed (RELEASE_MAX=$RELEASE_MAX SIG_MAX=$SIG_MAX): the panel must be told"
[ "$RELEASE_IDENTITY" = edtech-release ] && [ "$RELEASE_NAMESPACE" = edtech-release-v1 ] \
  && pass "deploy.sh signature identity edtech-release, namespace edtech-release-v1" \
  || fail "deploy.sh identity/namespace changed ($RELEASE_IDENTITY / $RELEASE_NAMESPACE)"

if [ $FULL -eq 0 ]; then   # stand-ins where GNU coreutils are missing (macOS): only what read_part calls
  stat --version > /dev/null 2>&1 || stat() { [ "$1" = -c ] && [ "$2" = %s ] || return 1; wc -c < "$3" | tr -d ' '; }
  command -v timeout > /dev/null || timeout() { shift; "$@"; }
fi

W=$(mktemp -d "${TMPDIR:-/tmp}/frame-vector.XXXXXX")
trap 'rm -rf -- "$W"' EXIT
REGISTRY_TOKEN=""; STDIN_READ=0
fresh() { rm -rf -- "$W/r"; mkdir "$W/r"; RDIR=$W/r; REGISTRY_TOKEN=""; STDIN_READ=0; }

# ── read_frame on the vector ─────────────────────────────────────────────────────────────────────────────────
fresh
read_frame < "$V/frame.bin" > "$W/out" 2>&1; rc=$?
[ $rc -eq 0 ] && pass "read_frame accepts frame.bin (exit 0)" || fail "read_frame on frame.bin: exit $rc ($(cat "$W/out"))"
cmp -s "$RDIR/release.json" "$V/release.json" && pass "read_frame: release.json byte-identical" \
  || fail "read_frame: release.json differs from the vector's"
cmp -s "$RDIR/release.json.sig" "$V/release.json.sig" && pass "read_frame: release.json.sig byte-identical" \
  || fail "read_frame: release.json.sig differs from the vector's"
# set_token's {8,4096} exceeds RE_DUP_MAX (255) on macOS, so bash there takes no token at all; glibc (the servers,
# CI) allows it. The token checks are skipped only on such a platform.
probe=aaaaaaaa; BIG_RE=1; [[ $probe =~ ^a{8,4096}$ ]] || BIG_RE=0
if [ $BIG_RE -eq 0 ]; then echo "SKIP  token checks: this platform's regex cannot compile set_token's {8,4096} (macOS)"
elif [ "$REGISTRY_TOKEN" = "$(cat "$V/token.txt")" ]; then pass "read_frame: the token line is token.txt"
else fail "read_frame: the token line is not token.txt"; fi
if out=$(ssh-keygen -Y verify -f "$V/allowed_signers" -I "$RELEASE_IDENTITY" -n "$RELEASE_NAMESPACE" \
           -s "$RDIR/release.json.sig" < "$RDIR/release.json" 2>&1); then
  pass "the read signature verifies with the vector's allowed_signers (deploy.sh's ssh-keygen call)"
else
  fail "signature does not verify: $out"
fi
# frame.bin is exactly token.txt \n L \n release.json S \n release.json.sig, nothing else
{ cat "$V/token.txt"; printf '\n%s\n' "$(wc -c < "$V/release.json" | tr -d ' ')"; cat "$V/release.json"
  printf '%s\n' "$(wc -c < "$V/release.json.sig" | tr -d ' ')"; cat "$V/release.json.sig"; } > "$W/rebuilt"
cmp -s "$W/rebuilt" "$V/frame.bin" && pass "frame.bin = token.txt LF L LF release.json S LF release.json.sig (nothing more)" \
  || fail "frame.bin is not the documented layout of the vector's files"

# ── broken frames are refused (the panel must never send these) ─────────────────────────────────────────────
size=$(wc -c < "$V/frame.bin" | tr -d ' ')
head -c $((size - 1)) "$V/frame.bin" > "$W/short"
fresh; read_frame < "$W/short" > "$W/out" 2>&1; rc=$?
[ $rc -eq 2 ] && pass "frame.bin minus its last byte: malformed (2)" || fail "short frame: exit $rc, not 2"
{ head -n 1 "$V/frame.bin"; printf '%s\n' "$(wc -c < "$V/release.json" | tr -d ' ')"; cat "$V/release.json"; } > "$W/nosig"
fresh; read_frame < "$W/nosig" > "$W/out" 2>&1; rc=$?
[ $rc -eq 2 ] && grep -q '^no signature' "$W/out" && pass "no signature part: malformed (2)" || fail "no signature part: exit $rc"
head -n 1 "$V/frame.bin" > "$W/tokenonly"
fresh; read_frame < "$W/tokenonly" > "$W/out" 2>&1; rc=$?
[ $rc -eq 1 ] && pass "token line only: no release.json (1)" || fail "token line only: exit $rc, not 1"
{ printf '\n'; cat "$V/frame.bin"; } > "$W/blank"
fresh; read_frame < "$W/blank" > "$W/out" 2>&1; rc=$?
[ $rc -eq 2 ] && pass "a blank line before the token line: malformed (2)" || fail "blank first line: exit $rc, not 2"
printf '%s\r\n' "$(cat "$V/token.txt")" > "$W/crlf"; tail -c +"$(( $(wc -c < "$V/token.txt") + 2 ))" "$V/frame.bin" >> "$W/crlf"
fresh; read_frame < "$W/crlf" > "$W/out" 2>&1; rc=$?
[ $rc -eq 0 ] && [ -z "$REGISTRY_TOKEN" ] && pass "a CR after the token: the frame still reads, the token is not taken (empty)" \
  || fail "CR token line: exit $rc, token taken"
fresh; read_frame < "$W/tokenonly" > "$W/out" 2>&1
[ $BIG_RE -eq 0 ] || { [ -n "$REGISTRY_TOKEN" ] && pass "control: the same token without the CR is taken"; } || fail "token line only: token not taken"

# ── --full: release_check exactly as deploy.sh's preflight runs it ───────────────────────────────────────────
if [ $FULL -eq 1 ]; then
  [ "$(id -u)" -eq 0 ] || { fail "--full needs root (release_check checks that the pinned file is root-owned)"; exit 1; }
  TARGET=v1.4.0; CLIENT_SLUG=sample-client; REGISTRY_HOST=registry.test.example/edtech; DRY_RUN=0
  RELEASE_SIGNERS=$W/release_signers
  cp "$V/allowed_signers" "$RELEASE_SIGNERS" && chown root:root "$RELEASE_SIGNERS" && chmod 644 "$RELEASE_SIGNERS"
  release_flatten "$V/release.json" > "$W/flat" || fail "release_flatten: the vector's release.json is not well-formed"
  want() { awk -F '\t' -v k="$1" '$1 == k { gsub(/"/, "", $2); print $2 }' "$W/flat"; }
  check() {  # check <stdin file> : release_check as preflight runs it; rc in $rc, its output in $W/out
    RDIR=""; SIGNED=0; RELEASE_SIGNATURE=not_checked; STDIN_READ=0; REGISTRY_TOKEN=""
    DIG_BACKEND=""; DIG_FRONTEND=""; DIG_DASHBOARD=""; REF_BACKEND=""; REF_FRONTEND=""; REF_DASHBOARD=""
    release_check < "$1" > "$W/out" 2>&1; rc=$?
    if [ -n "$RDIR" ]; then rm -rf -- "$RDIR"; RDIR=""; fi
  }
  check "$V/frame.bin"
  [ $rc -eq 0 ] && [ "$RELEASE_SIGNATURE" = verified ] && [ $SIGNED -eq 1 ] \
    && pass "release_check, key pinned, real run: verified (exit 0)" || fail "release_check on frame.bin: exit $rc, $RELEASE_SIGNATURE: $(cat "$W/out")"
  [ "$DIG_BACKEND" = "$(want images.backend.digest)" ] && [ "$DIG_FRONTEND" = "$(want images.clients.sample-client.frontend.digest)" ] \
    && [ "$DIG_DASHBOARD" = "$(want images.clients.sample-client.dashboard.digest)" ] \
    && [ "$REF_FRONTEND" = "$REGISTRY_HOST/edtech-frontend-sample-client@$DIG_FRONTEND" ] \
    && pass "release_check: the 3 digests are release.json's (pull by digest)" || fail "release_check: digests $DIG_BACKEND $DIG_FRONTEND $DIG_DASHBOARD"
  DRY_RUN=1; check "$V/frame.bin"
  [ $rc -eq 0 ] && [ "$RELEASE_SIGNATURE" = verified ] && pass "release_check, key pinned, dry-run with the frame: verified" \
    || fail "dry-run with the frame: exit $rc, $RELEASE_SIGNATURE"
  check /dev/null
  [ $rc -eq 0 ] && [ "$RELEASE_SIGNATURE" = not_provided ] && pass "release_check, key pinned, dry-run, stdin closed: not_provided (exit 0)" \
    || fail "dry-run without a frame: exit $rc, $RELEASE_SIGNATURE"
  DRY_RUN=0; check "$W/tokenonly"
  [ $rc -eq 4 ] && [ "$RELEASE_SIGNATURE" = refused ] && pass "release_check, key pinned, real run, token line only: refused (4)" \
    || fail "real run, token only: exit $rc, $RELEASE_SIGNATURE"
  check "$W/short"
  [ $rc -eq 4 ] && pass "release_check, key pinned: frame.bin minus a byte refused (4)" || fail "short frame: exit $rc"
  { cat "$V/frame.bin"; printf 'trailing bytes after the signature\n'; } > "$W/trailing"
  check "$W/trailing"
  [ $rc -eq 0 ] && [ "$RELEASE_SIGNATURE" = verified ] && pass "release_check: bytes after the signature are never read (verified)" \
    || fail "trailing bytes: exit $rc, $RELEASE_SIGNATURE"
  CLIENT_SLUG=other-client; check "$V/frame.bin"
  [ $rc -eq 4 ] && grep -q "does not list this server's client" "$W/out" && pass "release_check: another server's client refused (4)" \
    || fail "other client: exit $rc"
  CLIENT_SLUG=sample-client; TARGET=v1.4.1; check "$V/frame.bin"
  [ $rc -eq 4 ] && grep -q 'not the requested v1.4.1' "$W/out" && pass "release_check: another version refused (4)" \
    || fail "other version: exit $rc"
  TARGET=v1.4.0
  # No key pinned: release_check reads NOTHING; the whole frame is still on stdin afterwards (step_images then
  # reads line 1 only when an image must be pulled). The panel may send the frame on every run.
  RELEASE_SIGNERS=$W/absent
  { release_check > "$W/out" 2>&1; rc=$?; IFS= read -r first; rest=$(cat | wc -c | tr -d ' '); } < "$V/frame.bin"
  [ $rc -eq 0 ] && [ "$RELEASE_SIGNATURE" = not_pinned ] && [ "$first" = "$(cat "$V/token.txt")" ] \
    && [ "$rest" = $(( size - ${#first} - 1 )) ] \
    && pass "release_check, no key pinned: not_pinned (exit 0), and stdin untouched (frame still unread)" \
    || fail "no key pinned: exit $rc, $RELEASE_SIGNATURE, stdin consumed"
fi

[ $FAILED -eq 0 ] && echo "frame vector: all checks passed" || echo "frame vector: FAILED"
exit $FAILED
