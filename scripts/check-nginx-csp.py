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
  * header names, directive names and keywords are compared case-insensitively;
  * no policy allows 'unsafe-eval';
  * no policy lets inline script run: script-src, script-src-elem and script-src-attr (each falling back to
    script-src, then default-src, as browsers do) have no 'unsafe-inline';
  * every policy, server or location, has `object-src 'none'`, `base-uri` 'self' or 'none' and `frame-ancestors`
    'self' or 'none'. One exception, matched exactly: api.conf `location /protected-media/` (its policy REPLACES
    the server's) needs only a frame-ancestors directive, which names the web hosts;
  * no `set $csp_* "..."` value contains ';' (it would inject a directive);
  * no `if (...) { }` block and no `more_set_headers` / `more_clear_headers` directive mentions
    Content-Security-Policy (any case): the checks above read only add_header at server and location level, so a
    policy set any other way would go unchecked. Fail closed (PR 174 review);
  * the 'sha256-...' sources of the student/staff policy are exactly the hashes of the inline <script> blocks of
    frontend/index.html / dashboard/index.html (Vite copies them byte for byte into the build).
  * the student/staff templates set the browser error-reporting slot empty (`set $csp_errors "";`: reporting is
    off unless a client configures it, docs/ERROR_MONITORING.md) and use it in connect-src only.
  * the VStream slots (FEATURE_SLOTS) are likewise set empty and used in their one directive only: no origin is
    allowed until a server's site file names it.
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
# VStream (docs/VSTREAM_VIDEO.md): template -> {variable: the only directive that may use it}. Empty in the templates.
FEATURE_SLOTS = {"frontend.conf": {"$csp_player": "frame-src"},
                 "dashboard.conf": {"$csp_player": "frame-src", "$csp_upload": "connect-src"}}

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


# The one location whose policy may skip object-src/base-uri and name origins in frame-ancestors: the X-Accel target
# of signed files on the API host, framed by the web hosts (docs/CONTENT_SECURITY_POLICY.md). Matched exactly.
EXEMPT_LOCATIONS = {("api.conf", ("/protected-media/",))}


def is_csp(name: str) -> bool:
    return name.lower() == RO.lower()


def walk_locations(children, where, conf=""):
    for n, a, c in children:
        if c is not None and n == "location":
            loc = f"{where} location {' '.join(a)}"
            hs = headers(c)
            if hs and not any(is_csp(h) for h, _ in hs):
                errors.append(f"{loc}: has its own add_header but no {RO} (it would not inherit the server's)")
            exempt = (conf, tuple(a)) in EXEMPT_LOCATIONS
            for h, v in hs:
                check_header(loc, h, v, exempt=exempt)
            walk_locations(c, loc, conf)


# Each script directive and the directives a browser falls back to when it is absent (CSP3).
SCRIPT_DIRECTIVES = {"script-src": ("script-src", "default-src"),
                     "script-src-elem": ("script-src-elem", "script-src", "default-src"),
                     "script-src-attr": ("script-src-attr", "script-src", "default-src")}


def effective(d: dict[str, list[str]], chain) -> list[str]:
    for name in chain:
        if name in d:
            return d[name]
    return []


def check_header(where, name, values, exempt=False):
    """One add_header. A Content-Security-Policy (any case) is checked in full; `exempt` relaxes only the required
    directives (EXEMPT_LOCATIONS)."""
    if name.lower() == REPORT_ONLY.lower():
        errors.append(f"{where}: still sends {REPORT_ONLY}; the templates enforce ({RO})")
    if is_csp(name):
        policy = values[0] if values else ""
        if "always" not in values[1:]:
            errors.append(f"{where}: {RO} without 'always' (error responses would not carry it)")
        if "'unsafe-eval'" in policy.lower():
            errors.append(f"{where}: policy allows 'unsafe-eval'")
        d = directives(policy)
        for directive, chain in SCRIPT_DIRECTIVES.items():
            if "'unsafe-inline'" in effective(d, chain):
                errors.append(f"{where}: {directive} allows 'unsafe-inline' (inline scripts go by 'sha256-...' hash)")
        check_required_directives(where, policy, exempt)


def directives(policy: str) -> dict[str, list[str]]:
    """A policy as {directive name: its sources}, all lower case (CSP keywords and names are case-insensitive;
    only for keyword checks, hashes are read from the raw policy). The first occurrence wins, as in browsers."""
    out: dict[str, list[str]] = {}
    for part in policy.lower().split(";"):
        words = part.split()
        if words:
            out.setdefault(words[0], words[1:])
    return out


def check_required_directives(where, policy: str, exempt: bool = False) -> None:
    """Every policy: object-src 'none', base-uri 'self' or 'none', frame-ancestors 'self' or 'none'. An exempt
    location (EXEMPT_LOCATIONS) needs only a frame-ancestors directive, which may name origins."""
    d = directives(policy)
    if exempt:
        if not d.get("frame-ancestors"):
            errors.append(f"{where}: policy has no frame-ancestors directive (clickjacking)")
        return
    if d.get("object-src") != ["'none'"]:
        errors.append(f"{where}: policy needs object-src 'none', found {d.get('object-src')}")
    if d.get("base-uri") not in (["'self'"], ["'none'"]):
        errors.append(f"{where}: policy needs base-uri 'self' or 'none', found {d.get('base-uri')}")
    if d.get("frame-ancestors") not in (["'self'"], ["'none'"]):
        errors.append(f"{where}: policy needs frame-ancestors 'self' or 'none' (clickjacking), "
                      f"found {d.get('frame-ancestors')}")


def check_csp_sets(where, children) -> None:
    """A `set $csp_* "..."` value (anywhere in the block) must not contain ';': it would add a directive."""
    for n, a, c in children:
        if c is not None:
            check_csp_sets(where, c)
        elif n == "set" and a and a[0].startswith("$csp_") and any(";" in unquote(x) for x in a[1:]):
            errors.append(f"{where}: `set {a[0]}` contains ';' (it would inject a directive into the policy)")


HEADERS_MORE = ("more_set_headers", "more_clear_headers")


def mentions_csp(name, args, children) -> bool:
    """True when the directive or anything inside its block names Content-Security-Policy (any case)."""
    if any(RO.lower() in unquote(x).lower() for x in (name, *args)):
        return True
    return any(mentions_csp(n, a, c) for n, a, c in children or ())


def check_csp_elsewhere(where, children) -> None:
    """CSP only through add_header at server or location level: an `if` block or a headers-more directive that
    mentions it is an error (the other checks would not see that policy)."""
    for n, a, c in children:
        here = f"{where} location {' '.join(a)}" if n == "location" else where
        if (n == "if" and c is not None or n in HEADERS_MORE) and mentions_csp(n, a, c):
            what = f"`if {' '.join(a)}` block" if n == "if" else f"`{n}`"
            errors.append(f"{here}: {what} mentions {RO}; CSP must be set with add_header at server or location level")
        elif c is not None:
            check_csp_elsewhere(here, c)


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


def check_feature_slots(where, srv, policy: str, slots: dict[str, str]) -> None:
    """Each VStream slot of a template: set once, to "" (off), used once, in its own directive only."""
    for var, directive in slots.items():
        values = [unquote(a[1]) for n, a, c in srv if n == "set" and c is None and len(a) == 2 and a[0] == var]
        if values != [""]:
            errors.append(f'{where}: expected exactly one `set {var} "";` (empty: off by default), found {values}')
        used = [d.split()[0] for d in policy.split(";") for word in d.split() if word == var]
        if used != [directive]:
            errors.append(f"{where}: {var} must be used once, in {directive} only, found in {used or 'no directive'}")


def main() -> int:
    check_sites()
    if errors:
        for e in errors:
            print("FAIL ", e)
        return 1
    print(f"nginx CSP: ok ({RO} (enforcing) in every server block of {', '.join(SITES)}; inline-script hashes "
          f"match frontend/index.html and dashboard/index.html; no 'unsafe-inline' script (src, elem, attr); object-src 'none', base-uri and "
          f"frame-ancestors 'self'/'none' in every policy; {ERRORS_VAR} empty, connect-src only; VStream slots empty; "
          f"no report-only left; "
          f"no CSP in if blocks or more_set_headers)")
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
            ro = [v for h, v in hs if is_csp(h)]
            if len(ro) != 1:
                errors.append(f"{where}: expected exactly one server-level add_header {RO}, found {len(ro)}")
            for h, v in hs:
                check_header(where, h, v)
            walk_locations(srv, where, conf)
            check_csp_sets(where, srv)
            check_csp_elsewhere(where, srv)
            if html is not None and ro:
                check_errors_slot(where, srv, ro[0][0])
                check_feature_slots(where, srv, ro[0][0], FEATURE_SLOTS.get(conf, {}))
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
