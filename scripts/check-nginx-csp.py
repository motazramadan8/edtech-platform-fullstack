#!/usr/bin/env python3
"""Static checks of the Content-Security-Policy in the nginx site templates (docs/CONTENT_SECURITY_POLICY.md).

    python3 scripts/check-nginx-csp.py

Run by scripts/check-nginx-templates.sh (CI job "nginx templates"). Checks, for deploy/nginx/{frontend,dashboard,api}.conf:
  * every server block sends `add_header Content-Security-Policy "..." always;` (enforcing) at server level;
  * every location that has its own add_header repeats it (nginx does not inherit add_header into a location that
    has any add_header of its own);
  * no template still sends Content-Security-Policy-Report-Only (one policy per response, the enforcing one;
    a live site runs the report-only form only during its rollout, docs/CONTENT_SECURITY_POLICY.md);
  * the SPA images' own nginx (docker/*/nginx.spa.conf) sends no CSP: the host site does;
  * no policy allows 'unsafe-eval';
  * no policy lets inline script run: its script-src (or, without one, its default-src) has no 'unsafe-inline';
  * every server-level policy (student, staff and API) has `object-src 'none'`, a `base-uri` of 'self' or 'none'
    and a `frame-ancestors` directive (a location's extra policy, e.g. api.conf /protected-media/, is exempt);
  * the 'sha256-...' sources of the student/staff policy are exactly the hashes of the inline <script> blocks of
    frontend/index.html / dashboard/index.html (Vite copies them byte for byte into the build).
  * the student/staff templates set the browser error-reporting slot empty (`set $csp_errors "";`: reporting is
    off unless a client configures it, docs/ERROR_MONITORING.md) and use it in connect-src only.
Standard library only; touches nothing.
"""
import base64
import hashlib
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NGINX = ROOT / "deploy" / "nginx"
SITES = {"frontend.conf": ROOT / "frontend" / "index.html",
         "dashboard.conf": ROOT / "dashboard" / "index.html",
         "api.conf": None}
SPA_CONFS = [ROOT / "docker" / "frontend" / "nginx.spa.conf", ROOT / "docker" / "dashboard" / "nginx.spa.conf"]
RO = "Content-Security-Policy"   # the enforcing header
ERRORS_VAR = "$csp_errors"       # browser error-reporting origin: empty in the templates, connect-src only
REPORT_ONLY = "Content-Security-Policy-Report-Only"

errors: list[str] = []


def tokens(text: str):
    """nginx tokens: words, quoted strings (quotes kept), '{', '}', ';'. Comments dropped."""
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif c == "#":
            while i < n and text[i] != "\n":
                i += 1
        elif c in "{};":
            yield c
            i += 1
        elif c in "\"'":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            yield text[i:j + 1]
            i = j + 1
        else:
            j = i
            while j < n and not text[j].isspace() and text[j] not in "{};":
                j += 1
            yield text[i:j]
            i = j


def parse(text: str):
    """Nested blocks: list of (name, args, children|None)."""
    toks = list(tokens(text))
    pos = 0

    def block():
        nonlocal pos
        out = []
        cur: list[str] = []
        while pos < len(toks):
            t = toks[pos]
            pos += 1
            if t == ";":
                out.append((cur[0], cur[1:], None))
                cur = []
            elif t == "{":
                name, args = cur[0], cur[1:]
                out.append((name, args, block()))
                cur = []
            elif t == "}":
                return out
            else:
                cur.append(t)
        return out

    return block()


def unquote(s: str) -> str:
    return s[1:-1] if len(s) >= 2 and s[0] == s[-1] and s[0] in "\"'" else s


def headers(children):
    return [(unquote(a[0]), [unquote(x) for x in a[1:]]) for n, a, c in children if n == "add_header" and c is None]


def walk_locations(children, where):
    for n, a, c in children:
        if c is not None and n == "location":
            loc = f"{where} location {' '.join(a)}"
            hs = headers(c)
            if hs and not any(h == RO for h, _ in hs):
                errors.append(f"{loc}: has its own add_header but no {RO} (it would not inherit the server's)")
            for h, v in hs:
                check_header(loc, h, v)
            walk_locations(c, loc)


def check_header(where, name, values):
    if name.lower() == REPORT_ONLY.lower():
        errors.append(f"{where}: still sends {REPORT_ONLY}; the templates enforce ({RO})")
    if name == RO:
        policy = values[0] if values else ""
        if "always" not in values[1:]:
            errors.append(f"{where}: {RO} without 'always' (error responses would not carry it)")
        if "'unsafe-eval'" in policy:
            errors.append(f"{where}: policy allows 'unsafe-eval'")
        d = directives(policy)
        script = d.get("script-src", d.get("default-src", []))
        if "'unsafe-inline'" in script:
            errors.append(f"{where}: script-src allows 'unsafe-inline' (inline scripts go by 'sha256-...' hash)")


def directives(policy: str) -> dict[str, list[str]]:
    """A policy as {directive name (lower case): its sources}. The first occurrence wins, as in browsers."""
    out: dict[str, list[str]] = {}
    for part in policy.split(";"):
        words = part.split()
        if words:
            out.setdefault(words[0].lower(), words[1:])
    return out


def check_required_directives(where, policy: str) -> None:
    """A server-level policy: object-src 'none', base-uri 'self' or 'none', and a frame-ancestors directive."""
    d = directives(policy)
    if d.get("object-src") != ["'none'"]:
        errors.append(f"{where}: policy needs object-src 'none', found {d.get('object-src')}")
    if d.get("base-uri") not in (["'self'"], ["'none'"]):
        errors.append(f"{where}: policy needs base-uri 'self' or 'none', found {d.get('base-uri')}")
    if not d.get("frame-ancestors"):
        errors.append(f"{where}: policy has no frame-ancestors directive (clickjacking)")


# Any <script ...>…</script> (attributes or not, any case). One with a src attribute is external, not inline: the
# browser runs its file, never the (empty) body, so it needs no hash.
SCRIPT_RE = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.S | re.I)
SRC_RE = re.compile(r"(?:^|\s)src\s*=", re.I)


def inline_scripts(text: str) -> list[str]:
    """Bodies of the inline <script> elements of an HTML text, byte for byte (what the browser hashes)."""
    return [m.group(2) for m in SCRIPT_RE.finditer(text) if not SRC_RE.search(m.group(1))]


def csp_hash(body: str) -> str:
    return "'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'"


def inline_script_hashes(html: Path) -> set[str]:
    return {csp_hash(b) for b in inline_scripts(html.read_text(encoding="utf-8"))}


def check_errors_slot(where, srv, policy: str) -> None:
    """The error-reporting slot of a web site's server block: set once, to "" (off), used in connect-src only."""
    values = [unquote(a[1]) for n, a, c in srv if n == "set" and c is None and len(a) == 2 and a[0] == ERRORS_VAR]
    if values != [""]:
        errors.append(f'{where}: expected exactly one `set {ERRORS_VAR} "";` (empty: error reporting off by default, '
                      f"docs/ERROR_MONITORING.md), found {values}")
    used = [d.split()[0] for d in policy.split(";") if ERRORS_VAR in d.split()]
    if used != ["connect-src"]:
        errors.append(f"{where}: {ERRORS_VAR} must be used once, in connect-src only, found in {used or 'no directive'}")


def main() -> int:
    check_sites()
    if errors:
        for e in errors:
            print("FAIL ", e)
        return 1
    print(f"nginx CSP: ok ({RO} (enforcing) in every server block of {', '.join(SITES)}; inline-script hashes "
          f"match frontend/index.html and dashboard/index.html; no 'unsafe-inline' script; object-src 'none', base-uri, "
          f"frame-ancestors set; {ERRORS_VAR} empty, connect-src only; no report-only left)")
    return 0


def template_text(conf: str) -> str:
    """The text of deploy/nginx/<conf> (a seam: the tests feed a modified template through it)."""
    return (NGINX / conf).read_text(encoding="utf-8")


def check_sites() -> None:
    for conf, html in SITES.items():
        tree = parse(template_text(conf))
        servers = [c for n, a, c in tree if n == "server" and c is not None]
        if not servers:
            errors.append(f"{conf}: no server block")
        for i, srv in enumerate(servers, 1):
            where = f"{conf} server #{i}"
            hs = headers(srv)
            ro = [v for h, v in hs if h == RO]
            if len(ro) != 1:
                errors.append(f"{where}: expected exactly one server-level add_header {RO}, found {len(ro)}")
            for h, v in hs:
                check_header(where, h, v)
            if ro:
                check_required_directives(where, ro[0][0] if ro[0] else "")
            walk_locations(srv, where)
            if html is not None and ro:
                check_errors_slot(where, srv, ro[0][0])
                have = set(re.findall(r"'sha256-[A-Za-z0-9+/=]+'", ro[0][0]))
                want = inline_script_hashes(html)
                for h in sorted(want - have):
                    errors.append(f"{where}: inline script of {html.relative_to(ROOT)} not allowed ({h} missing)")
                for h in sorted(have - want):
                    errors.append(f"{where}: stale hash {h} (no such inline script in {html.relative_to(ROOT)})")

    for path in SPA_CONFS:
        if re.search(r"add_header\s+[\"']?Content-Security-Policy", path.read_text(encoding="utf-8"), re.I):
            errors.append(f"{path.relative_to(ROOT)}: the image's nginx sends a CSP (the host site sends the one policy)")
    for path in NGINX.glob("*.conf"):
        if re.search(r"add_header\s+[\"']?Content-Security-Policy-Report-Only", path.read_text(encoding="utf-8"), re.I):
            errors.append(f"{path.relative_to(ROOT)}: still sends {REPORT_ONLY}")


if __name__ == "__main__":
    sys.exit(main())
