"""Release identity baked into the backend image (docs/RELEASES.md). Standard library only: settings.py
imports it before Django is configured."""
import re
from pathlib import Path

# vX.Y.Z, optionally a pre-release suffix (v0.0.0-test.1) used only for throwaway pipeline tests.
VERSION_RE = re.compile(r'^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$')


def read_release_version(path: Path) -> str | None:
    """The version in a baked RELEASE_VERSION file, or None when there is no file. A file with anything but
    one valid version is a broken image: fail at startup instead of reporting a wrong version."""
    try:
        value = Path(path).read_text(encoding='ascii').strip()
    except FileNotFoundError:
        return None
    if not VERSION_RE.match(value) or len(value) > 64:
        raise ValueError(f'{path}: not a release version: {value[:64]!r}')
    return value
