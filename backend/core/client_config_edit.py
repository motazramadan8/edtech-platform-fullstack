"""Change ONLY `settings.payment` and `settings.contact` in the text of a client-config.json: everything else stays byte
for byte (flags, names, spacing, order). Used by `manage.py client_config_edit`, for the control panel's `client-config
set` on a server (scripts/server, docs/EDTECH_OPS.md). Pure Python: no database, no file access.

A value has three states: text (shown), "" (nothing is shown), None (not set in the file: for a contact the site shows
what was built into it). For a payment value "" and None are the same, so an empty one is not written; unless the
server's environment has one (`env`, PAYMENT_*): the site falls back to it when the file does not name the value, so it
counts as shown, and only an "" in the file hides it.
"""
import base64
import hashlib
import json
import re
import unicodedata
from json.decoder import WHITESPACE, scanstring

from core.client_config import _CONTACT, _PAYMENT_KEYS, validate

SCHEMA = 'edtech-client-config/1'
MAX_SHOW, MAX_SET = 256, 8192
BLOCKS = {'payment': _PAYMENT_KEYS, 'contact': ('phone', 'whatsapp', 'email', 'address', 'address_en')}
_LIMITS = {'payment.instapay': 200, 'payment.wallet': 200, 'payment.instructions': 1000}
_ARABIC_DIGITS = re.compile('[\u0660-\u0669\u06f0-\u06f9]')
# What nobody sees: control and format characters (every mark of the reading direction, zero-width ones, a byte order
# mark), half characters, private ones, line separators, and letters that are drawn as nothing. With one of them a number
# can look like another one.
_HIDDEN_KINDS = {'Cc', 'Cf', 'Cs', 'Co', 'Zl', 'Zp'}
_BLANK_LETTERS = '\u034f\u115f\u1160\u3164\uffa0'
# In the instructions: a line break, and the two joiners that some words and emoji need (they turn nothing around).
_IN_TEXT = '\n\u200c\u200d'


def _hidden(value, allowed=''):
    return any(c not in allowed and (unicodedata.category(c) in _HIDDEN_KINDS or c in _BLANK_LETTERS) for c in value)


class Refused(ValueError):
    def __init__(self, reason, field=None):
        super().__init__(reason)
        self.reason, self.field = reason, field


def _no_duplicates(pairs):
    if len({k for k, _ in pairs}) != len(pairs):
        raise ValueError('duplicate key')
    return dict(pairs)


def _no_constant(name):
    raise ValueError(name)


def parse_json(text):
    """json.loads, but a key given twice, NaN and Infinity are errors: two readers could take different values."""
    return json.loads(text, object_pairs_hook=_no_duplicates, parse_constant=_no_constant)


def read_request(action, raw: bytes) -> dict:
    """The one request line, already checked in form, or Refused('bad_input'). Values are checked by `clean`."""
    try:
        if len(raw) > (MAX_SHOW if action == 'show' else MAX_SET):
            raise ValueError('too long')
        data = parse_json(raw.decode('utf-8'))
    except (ValueError, RecursionError) as exc:
        raise Refused('bad_input') from exc
    keys = {'schema', 'request_id', 'client'} | ({'expect_sha256', *BLOCKS} if action == 'set' else set())
    if not isinstance(data, dict) or set(data) != keys or data['schema'] != SCHEMA:
        raise Refused('bad_input')
    if action == 'set':
        if not isinstance(data['expect_sha256'], str) or not re.fullmatch('[0-9a-f]{64}', data['expect_sha256']):
            raise Refused('bad_input')
        for block, names in BLOCKS.items():
            if not isinstance(data[block], dict) or set(data[block]) != set(names):
                raise Refused('bad_input')
    return data


def clean(request, now=None) -> dict:
    """The two blocks as they go into the file, or Refused(reason, field). None = not in the file. A value equal to the one
    in force (`now`, from blocks_of) is no change and is not judged: an old one typed on the server by hand that would be
    refused today must not stand in the way of every other change."""
    wanted = {}
    for block, names in BLOCKS.items():
        wanted[block] = {}
        for name in names:
            field, value = f'{block}.{name}', request[block][name]
            if now and value is not None and value == now[block][name]:
                wanted[block][name] = value
                continue
            if value is not None and not isinstance(value, str):
                raise Refused('bad_value', field)
            if value is not None:
                value = value.strip()
                if _hidden(value, _IN_TEXT if name == 'instructions' else ''):
                    raise Refused('bad_value', field)
                if name in ('instapay', 'wallet', 'phone', 'whatsapp') and _ARABIC_DIGITS.search(value):
                    raise Refused('arabic_digits', field)
                if name in ('instapay', 'wallet', 'phone', 'whatsapp') and any(c.isdecimal() and not c.isascii() for c in value):
                    raise Refused('bad_value', field)   # digits of another script
                if len(value) > _LIMITS.get(field, 1000) or (block == 'contact' and value and not _CONTACT[name].fullmatch(value)):
                    raise Refused('bad_value', field)
            wanted[block][name] = (value or None) if block == 'payment' else value
    return wanted


def blocks_of(data, env=None) -> dict:
    """The two blocks as the site shows them, complete, in the form of `clean`. `env`: the payment values of the
    environment, which stand in for those that the file does not name (project/settings.py, CLIENT['PAYMENT'])."""
    settings, env = data.get('settings', {}), env or {}
    payment, contact = settings.get('payment', {}), settings.get('contact', {})
    return {'payment': {n: (payment[n] if n in payment else env.get(n)) or None for n in BLOCKS['payment']},
            'contact': {n: contact.get(n) for n in BLOCKS['contact']}}


# ── the text of the file ─────────────────────────────────────────────────────────────────────────────────────
def _skip(text, i):
    return WHITESPACE.match(text, i).end()


def _members(text, start):
    """The members of the object that opens at `start`: ([(key, key start, value start, value end)], index of its })."""
    found, i, decoder = [], _skip(text, start + 1), json.JSONDecoder()
    while text[i] != '}':
        key, after = scanstring(text, i + 1, True)
        value = _skip(text, _skip(text, after) + 1)
        end = decoder.raw_decode(text, value)[1]
        found.append((key, i, value, end))
        i = _skip(text, end)
        if text[i] == ',':
            i = _skip(text, i + 1)
    return found, i


def _put(text, start, key, value):
    """The object at `start` with `key` = value (its place and every other byte kept), or without it when value is None."""
    members, close = _members(text, start)
    at = next((n for n, m in enumerate(members) if m[0] == key), None)
    if value is None:
        if at is None:
            return text
        if at + 1 < len(members):   # up to the next key; the spacing before this one stays
            return text[:members[at][1]] + text[members[at + 1][1]:]
        return text[:members[at - 1][3] if at else start + 1] + text[members[at][3]:]
    lead = text[start + 1:members[0][1]] if members else ''
    new = json.dumps(value, ensure_ascii=False)
    if at is not None:
        return text[:members[at][2]] + new + text[members[at][3]:]
    if members:
        return text[:members[-1][3]] + ',' + (lead or ' ') + f'"{key}": {new}' + text[members[-1][3]:]
    return text[:start + 1] + f'"{key}": {new}' + text[close:]


def _settings_at(text):
    return next((m[2] for m in _members(text, _skip(text, 0))[0] if m[0] == 'settings'), None)


def checked(raw: bytes) -> dict:
    """The parsed file, or ValueError when the app itself would not start with it."""
    try:
        data = parse_json(raw.decode('utf-8'))
    except RecursionError as exc:
        raise ValueError('too deep') from exc
    validate(data)
    return data


def edit(raw: bytes, wanted: dict, env=None) -> bytes:
    """The new file, or `raw` itself when the values are those in force. Raises Refused('config') when it cannot be done."""
    try:
        text, old = raw.decode('utf-8'), checked(raw)
    except ValueError as exc:   # ClientConfigError is one too
        raise Refused('config') from exc
    before = blocks_of(old, env)
    if before == wanted:
        return raw
    given = {block: {k: v for k, v in wanted[block].items() if v is not None} for block in BLOCKS}
    in_file = old.get('settings', {}).get('payment', {})
    for name in BLOCKS['payment']:
        if name not in in_file and wanted['payment'][name] == before['payment'][name]:
            given['payment'].pop(name, None)   # not changed: the environment's value is not copied into the file
        elif wanted['payment'][name] is None and (env or {}).get(name):
            given['payment'][name] = ''        # left out, the environment's value would come back
    new = text
    if _settings_at(new) is None:
        new = _put(new, _skip(new, 0), 'settings', {})
    for block, value in given.items():
        if before[block] != wanted[block]:
            new = _put(new, _settings_at(new), block, value or None)
    # The proof: read back, it holds the wanted values, the app accepts it, and nothing else differs.
    try:
        got = checked(new.encode('utf-8'))
    except ValueError as exc:
        raise Refused('config') from exc
    if blocks_of(got, env) != wanted or _rest(got) != _rest(old):
        raise Refused('config')
    return new.encode('utf-8')


def _rest(data):
    return ({k: v for k, v in data.items() if k != 'settings'},
            {k: v for k, v in data.get('settings', {}).items() if k not in BLOCKS})


def sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


# ── the answer to the server script ──────────────────────────────────────────────────────────────────────────
def answer(action, data: bytes, count='-', env=None) -> list[str]:
    """The lines of `manage.py client_config_edit` (its docstring has the form) for `data`: the request line, a line
    break, the file. `count`: the open timed exams, or "-". `env`: see blocks_of."""
    head, _, raw = data.partition(b'\n')
    lines = []

    def values(name, blocks, content):
        body = ','.join(f'"{b}":{json.dumps(blocks[b], separators=(",", ":"))}' for b in BLOCKS)
        lines.append(f'{name} {body},"sha256":"{sha256(content)}"')

    def result(status, reason=None, field=None):
        return [*lines, f'RESULT {status} {reason or "-"} {field or "-"} {count}']

    try:
        request = read_request(action, head)
        try:
            now = blocks_of(checked(raw), env)
        except ValueError as exc:
            raise Refused('config') from exc
        values('BEFORE', now, raw)
        if action == 'show':
            return result('ok')
        wanted = clean(request, now)
        if request['expect_sha256'] != sha256(raw):
            raise Refused('changed_meanwhile')
        new = edit(raw, wanted, env)
    except Refused as exc:
        return result('refused', exc.reason, exc.field)
    values('AFTER', wanted, new)
    if new == raw:
        return result('unchanged')
    lines.append('FILE ' + base64.b64encode(new).decode('ascii'))
    return result('ok')
