#!/bin/sh
# Only release builds load this file. Accept an HTTPS origin, never arbitrary JavaScript.
set -eu
grep -q 'src="/runtime-api.js"' /usr/share/nginx/html/index.html || exit 0
if ! printf '%s' "${PUBLIC_API_URL:-}" | grep -Eq '^https://[a-zA-Z0-9.-]+(:[0-9]+)?$' || [ "$(printf '%s' "$PUBLIC_API_URL" | wc -l)" -ne 0 ]; then
    echo 'PUBLIC_API_URL must be a single HTTPS origin' >&2
    exit 1
fi
printf 'window.__EDTECH_API_URL__="%s";\n' "$PUBLIC_API_URL" > /usr/share/nginx/html/runtime-api.js
