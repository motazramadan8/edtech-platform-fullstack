"""The strict JSON readers that learning_schema.py uses: the parts it needs of the panel's finance/monthly_schema.py,
unchanged (VENDORED.md). Standard library only."""
from __future__ import annotations

import calendar
import json
import re
from datetime import UTC, date, datetime
from typing import Any

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
_DAY = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
_STAMP = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$")


class Invalid(Exception):
    """Refused whole. ``code`` is fixed; the input is never echoed."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _no_constant(name):
    raise ValueError(name)  # NaN, Infinity


def _no_duplicates(pairs):
    data = {}
    for key, value in pairs:
        if key in data:
            raise Invalid("duplicate_key")
        data[key] = value
    return data


def _load(raw: bytes) -> Any:
    try:
        return json.loads(raw.decode("utf-8"), parse_constant=_no_constant, object_pairs_hook=_no_duplicates)
    except Invalid:
        raise
    except (ValueError, UnicodeError, RecursionError):
        raise Invalid("not_json") from None


def _object(value: Any, keys: tuple[str, ...]) -> dict:
    if not isinstance(value, dict):
        raise Invalid("bad_shape")
    if set(value) - set(keys):
        raise Invalid("unknown_field")
    if set(keys) - set(value):
        raise Invalid("missing_field")
    return value


def _list(value: Any, cap: int) -> list:
    if not isinstance(value, list) or len(value) > cap:
        raise Invalid("bad_list")
    return value


def _int(value: Any, low: int, high: int) -> int:
    if type(value) is not int:  # a bool, a float or a string is refused, never converted
        raise Invalid("bad_number")
    if not low <= value <= high:
        raise Invalid("out_of_range")
    return value


def _text(value: Any, pattern: re.Pattern) -> str:
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise Invalid("bad_text")
    return value


def period_last_day(start: date) -> date:
    return start.replace(day=calendar.monthrange(start.year, start.month)[1])


def stamp(text: str) -> datetime:
    if not isinstance(text, str) or not _STAMP.fullmatch(text):
        raise Invalid("bad_time")
    try:
        return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    except ValueError:
        raise Invalid("bad_time") from None
