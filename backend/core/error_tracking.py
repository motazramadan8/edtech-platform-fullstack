"""Optional error tracking with Sentry (settings.py calls init_error_tracking).

Off unless SENTRY_DSN is set: then nothing is initialised and nothing is sent anywhere.
When on, no personal data leaves the server:
  - send_default_pii=False: no user, IP address, cookies or auth headers from the SDK itself;
  - max_request_body_size="never" and include_local_variables=False: no request bodies, no variable values;
  - scrub() then REBUILDS every event from an allowlist (_EVENT_KEEP): the request keeps only its method and URL;
    extra (django.security loggers put the raw request repr there), tags, user, modules and every context but
    runtime/os names and trace ids are dropped; breadcrumb data keeps only url, method and status_code; spans keep
    their ids, op, status, times and a scrubbed description;
  - every URL loses its user:password@ part, its query string and fragment, and tokens in its path are redacted
    (scrub_url): the HLS playback and signed-file views are authorised by the token in their path, so the path
    alone would leak it;
  - free text (messages, exception values, breadcrumb messages, span descriptions) is capped at 8 KB, the
    user:password@ of every URL in it dropped, its URLs scrubbed, and e-mail addresses and phone-like digit runs
    replaced (scrub_text).
Same rules as the browser apps' src/lib/errorReporting/scrub.ts (docs/ERROR_MONITORING.md): change both together.
"""
import re

from django.core.exceptions import ImproperlyConfigured

REDACTED = '[redacted]'
MAX_TEXT = 8192  # characters of free text kept (and scanned): bounds the regex work on the request thread
_TOKEN_RUN = re.compile(r'^[A-Za-z0-9_-]{24,}$')
_SIGNED = re.compile(r':|%3a', re.I)
_JWT = re.compile(r'^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$')
_SCHEME = re.compile(r'(?:blob:)?[a-z][a-z0-9+.-]{0,31}://', re.I)
# user:password@ (PR 178 follow-up). A password may hold characters that end a URL in text (; , ( ) ' or a space)
# or that start a path, query or fragment (/ ? #), so the userinfo is found from the "://" to the next "@", not from
# the URL's parsed authority. What lies between is a userinfo unless its start reads as host[:port] followed by
# / ? # or a space: then the "@" belongs to a path, a query or later text (/users/@me, ?mail=a@b, "... bob@x").
# Residual: a password whose part before the first / ? # or space reads as host[:port] (all digits: "u:1234/5@h")
# is kept, and so is anything after an unencoded "@" inside a password ("u:p@ss@h" keeps "ss@").
_HOST_PORT = re.compile(r'(?:\[[0-9A-Fa-f:.]*\]|[A-Za-z0-9.-]*)(?::[0-9]*)?')
_AUTHORITY_END = re.compile(r'[/?# \t\n\r\f\v]')
# In text: a scheme not starting inside a word (the URL pattern's guard), then at most 256 characters up to an "@"
# on the same line: each "://" costs at most 256 steps, whatever the text.
_SCHEME_IN_TEXT = re.compile(r'(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,31}://', re.I)
_UNTIL_AT = re.compile(r'[^@\n\r\t\f\v]{0,256}@')
# A URL inside free text: absolute ("https://host/p?x", the scheme bounded and not starting inside a word, so a
# failed match costs at most 32 steps) or a path ("/api/x?y"), up to a space, quote or bracket.
_URL_IN_TEXT = re.compile(
    r'(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,31}://[^\s"\'`<>()\[\]{},;]+|/[^\s"\'`<>()\[\]{},;]+', re.I)
_EMAIL = re.compile(r'(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+')
# Phone-like numbers (PR 178 follow-up): nine or more digits, optionally after "+", separated by single spaces,
# hyphens or dots, or a parenthesised leading group of 2-4 digits and at least seven more: Egyptian mobile and
# landline numbers in any common spelling (01012345678, +20 101 234 5678, 010-1234-5678, 010.1234.5678,
# (010) 1234 5678). Kept (_phone): a date (2026-12-09 has eight digits) or a date and hour (2026-12-09 10:30:00),
# an IPv4 address (192.168.100.200) and a dotted run that is not phone-shaped (10.0.19045.3803, 3.14159265358).
# Digits are ASCII, Arabic-Indic (U+0660-0669) and Extended Arabic-Indic (U+06F0-06F9) and nothing else: an explicit
# class under re.ASCII, the same class as the browser's (JS \d is ASCII only, Python's is all of Unicode). Separators
# are explicit for the same reason. A full UUID, or its last two groups (a UUID cut short: "…a716-446655440000"), is
# matched first (group 1) and kept, so its digit groups are not cut. Every repetition is a digit after an optional
# separator, two disjoint classes, and a failed attempt stops within nine digits or one UUID: no backtracking, linear
# time.
_DIGIT = r'[0-9\u0660-\u0669\u06F0-\u06F9]'
_SEP = r'[ \t\n\v\f\r.-]'
_HEX = r'[0-9a-fA-F]'
_PHONE = re.compile(
    rf'({_HEX}{{8}}-{_HEX}{{4}}-{_HEX}{{4}}-{_HEX}{{4}}-{_HEX}{{12}}|{_HEX}{{4}}-{_HEX}{{12}}(?!{_HEX}))'
    rf'|\+?(?:\({_DIGIT}{{2,4}}\){_SEP}?{_DIGIT}(?:{_SEP}?{_DIGIT}){{6,}}|{_DIGIT}(?:{_SEP}?{_DIGIT}){{8,}})',
    re.ASCII)


_IPV4 = re.compile(rf'{_DIGIT}{{1,3}}(?:\.{_DIGIT}{{1,3}}){{3}}', re.ASCII)
_DOTTED = re.compile(rf'{_DIGIT}+(?:\.{_DIGIT}+)+', re.ASCII)
_DOTTED_PHONE = re.compile(rf'\+?{_DIGIT}{{1,4}}(?:\.{_DIGIT}{{2,4}}){{2,3}}', re.ASCII)
_DATE_HOUR = re.compile(rf'{_DIGIT}{{4}}-{_DIGIT}{{2}}-{_DIGIT}{{2}} {_DIGIT}{{2}}', re.ASCII)


def _phone(match):
    run = match.group(0)
    if (match.group(1) or _IPV4.fullmatch(run) or _DATE_HOUR.fullmatch(run)
            or (_DOTTED.fullmatch(run) and not _DOTTED_PHONE.fullmatch(run))):
        return run
    return REDACTED


def _is_userinfo(candidate):
    """candidate: what lies between "://" and the next "@". A user:password, unless it reads as host[:port]
    followed by / ? # or a space (the "@" is then further on: a path, a query or later text)."""
    end = _AUTHORITY_END.search(candidate)
    return end is None or not _HOST_PORT.fullmatch(candidate, 0, end.start())


def _drop_userinfo_in_text(text):
    """Text with the user:password@ of every URL in it removed, before the URL pass (which ends a URL at ; , ( )
    ' or a space, characters a password may hold)."""
    out, pos = [], 0
    for scheme in _SCHEME_IN_TEXT.finditer(text):
        if scheme.start() < pos:
            continue
        until_at = _UNTIL_AT.match(text, scheme.end())
        if until_at and _is_userinfo(until_at.group(0)[:-1]):
            out.append(text[pos:scheme.end()])
            pos = until_at.end()
    out.append(text[pos:])
    return ''.join(out)


def looks_like_token(segment):
    """A long base64url run, a Django-signed value (':' or '%3A') or a JWT-like a.b.c."""
    return bool(_TOKEN_RUN.match(segment) or _SIGNED.search(segment) or _JWT.match(segment))


def _scrub_path(path):
    parts = path.split('/')
    out = []
    for i, seg in enumerate(parts):
        route_token = i >= 1 and (parts[i - 1] == 'hls' or (parts[i - 1] == 'f' and i >= 2 and parts[i - 2] == 'media'))
        out.append(REDACTED if seg and (route_token or looks_like_token(seg)) else seg)
    return '/'.join(out)


def scrub_url(url):
    """The URL without user:password@, query string or fragment, with the token segments of its path redacted: the
    segment after /hls/ (/api/courses/hls/<token>/...) and after /media/f/ (/api/media/f/<token>/), and any
    token-like one."""
    capped = url[:MAX_TEXT]
    scheme = _SCHEME.match(capped)
    rest = capped[scheme.end():] if scheme else capped
    if scheme:  # user:password@ first: a password may hold / ? or #
        at = rest.find('@')
        if at != -1 and _is_userinfo(rest[:at]):
            rest = rest[at + 1:]
    bare = re.split(r'[?#]', rest, maxsplit=1)[0]
    if not scheme:
        return _scrub_path(bare)
    slash = bare.find('/')
    return scheme.group(0) + (bare if slash == -1 else bare[:slash] + _scrub_path(bare[slash:]))


def scrub_text(text):
    """Free text, at most MAX_TEXT characters, without the user:password@ of any URL in it, with every URL passed
    through scrub_url and every e-mail address and phone-like number replaced by [redacted]. The rest of the text
    is kept as written."""
    cut = len(text) > MAX_TEXT
    text = _URL_IN_TEXT.sub(lambda m: scrub_url(m.group(0)), _drop_userinfo_in_text(text[:MAX_TEXT]))
    text = _PHONE.sub(_phone, _EMAIL.sub(REDACTED, text))
    return text + ' [truncated]' if cut else text


def _pick(source, keys):
    return {k: source[k] for k in keys if isinstance(source, dict) and source.get(k) is not None}


def _breadcrumb(crumb):
    out = _pick(crumb, ('type', 'category', 'level', 'timestamp'))
    if isinstance(crumb.get('message'), str):
        out['message'] = scrub_text(crumb['message'])
    data = _pick(crumb.get('data'), ('url', 'method', 'status_code'))
    if isinstance(data.get('url'), str):
        data['url'] = scrub_url(data['url'])
    if data:
        out['data'] = data
    return out


def _breadcrumbs(crumbs):
    values = crumbs.get('values') if isinstance(crumbs, dict) else crumbs
    kept = [_breadcrumb(c) for c in (values if isinstance(values, list) else []) if isinstance(c, dict)]
    return {'values': kept} if isinstance(crumbs, dict) else kept


def _exception(exception):
    values = []
    for value in (exception.get('values') or []) if isinstance(exception, dict) else []:
        if not isinstance(value, dict):
            continue
        out = _pick(value, ('type', 'module'))
        if isinstance(value.get('value'), str):
            out['value'] = scrub_text(value['value'])
        mechanism = _pick(value.get('mechanism'), ('type', 'handled'))
        if mechanism:
            out['mechanism'] = mechanism
        frames = (value.get('stacktrace') or {}).get('frames') if isinstance(value.get('stacktrace'), dict) else None
        if isinstance(frames, list):
            out['stacktrace'] = {'frames': [
                {k: v for k, v in f.items() if k != 'vars'} for f in frames if isinstance(f, dict)]}
        values.append(out)
    return {'values': values}


def _contexts(contexts):
    out = {}
    for name, keys in (('runtime', ('name', 'version')), ('os', ('name', 'version')),
                       ('trace', ('trace_id', 'span_id', 'parent_span_id', 'op', 'status'))):
        kept = _pick((contexts or {}).get(name), keys)
        if kept:
            out[name] = kept
    return out


def _span(span):
    out = _pick(span, ('span_id', 'parent_span_id', 'trace_id', 'op', 'status', 'start_timestamp', 'timestamp',
                       'same_process_as_parent', 'origin'))
    if isinstance(span.get('description'), str):
        out['description'] = scrub_text(span['description'])
    return out


# Top-level fields copied as they are; every other field is either rebuilt below or dropped.
_EVENT_KEEP = ('event_id', 'timestamp', 'start_timestamp', 'level', 'platform', 'logger', 'release', 'environment',
               'dist', 'sdk', 'type', 'fingerprint', 'transaction_info')


def scrub(event, hint=None):
    """before_send / before_send_transaction: a new event built from an allowlist. Dropped: user, extra, tags,
    modules, server_name, threads, request headers/cookies/query/body/env, breadcrumb data other than url, method
    and status_code (so http.query and http.fragment), span data and tags, contexts other than runtime/os/trace."""
    out = _pick(event, _EVENT_KEEP)
    request = event.get('request')
    if isinstance(request, dict):
        out['request'] = _pick(request, ('method',))
        if isinstance(request.get('url'), str):
            out['request']['url'] = scrub_url(request['url'])
    if isinstance(event.get('transaction'), str):
        out['transaction'] = scrub_url(event['transaction'])
    if isinstance(event.get('message'), str):
        out['message'] = scrub_text(event['message'])
    if isinstance(event.get('logentry'), dict):
        out['logentry'] = {k: scrub_text(v) for k, v in event['logentry'].items()
                           if k in ('message', 'formatted') and isinstance(v, str)}  # params (values) dropped
    if 'exception' in event:
        out['exception'] = _exception(event['exception'])
    if 'breadcrumbs' in event:
        out['breadcrumbs'] = _breadcrumbs(event['breadcrumbs'])
    contexts = _contexts(event.get('contexts'))
    if contexts:
        out['contexts'] = contexts
    if isinstance(event.get('spans'), list):
        out['spans'] = [_span(s) for s in event['spans'] if isinstance(s, dict)]
    return out


def parse_rate(name, raw):
    try:
        rate = float(raw)
    except (TypeError, ValueError):
        raise ImproperlyConfigured(f'{name} must be a number between 0 and 1, got {raw!r}.') from None
    if not 0.0 <= rate <= 1.0:
        raise ImproperlyConfigured(f'{name} must be between 0 and 1, got {raw!r}.')
    return rate


def init_error_tracking(dsn, *, environment, release, traces_sample_rate):
    """Initialise Sentry when a DSN is given. Returns True when tracking is on."""
    if not dsn:
        return False
    import sentry_sdk  # in requirements.txt: a DSN without the SDK is an error, never a silent no-op
    from sentry_sdk.integrations.celery import CeleryIntegration
    from sentry_sdk.integrations.django import DjangoIntegration

    sentry_sdk.init(
        dsn=dsn,
        environment=environment,
        release=release,
        send_default_pii=False,
        max_request_body_size='never',
        include_local_variables=False,
        sample_rate=1.0,                       # every error: they are rare and each one matters
        traces_sample_rate=traces_sample_rate,  # performance traces: none by default (SENTRY_TRACES_SAMPLE_RATE)
        before_send=scrub,
        before_send_transaction=scrub,
        integrations=[DjangoIntegration(), CeleryIntegration()],
    )
    return True
