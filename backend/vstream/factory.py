"""`get_client()`: the VStream client this server is configured for (docs/VSTREAM_VIDEO.md). Imports of `.client`
(PR-V2) are lazy, so this module imports on its own. Secrets are never logged or serialised."""
import math
import time

from django.conf import settings
from django.core.cache import cache

# SIGNING_KEY_ID and SIGNING_SECRET are optional: playback asks VStream for its token with the API key.
REQUIRED = ('API_KEY', 'LIBRARY_UUID', 'WEBHOOK_SECRET')


class SharedWait:
    """VStream told this server to wait (429, Retry-After): kept in the cache, because a client lives for one request
    and the key's limit is one for the whole server. Without it every next request would ask again."""
    KEY = 'vstream:wait-until'

    def left(self):
        return max(0, math.ceil((cache.get(self.KEY) or 0) - time.time()))

    def hold(self, seconds):
        cache.set(self.KEY, time.time() + seconds, seconds)


def is_configured():
    cfg = getattr(settings, 'VSTREAM', {}) or {}
    return all(str(cfg.get(k) or '').strip() for k in REQUIRED)


def get_client():
    """Local demo (VSTREAM_MODE=demo, DEBUG, not deployed) -> the Demo client; all REQUIRED values set -> the Real
    client; otherwise None. None too while `vstream.client` (PR-V2) is not in this tree. Tests patch this."""
    try:
        from . import client
    except ImportError:   # PR-V2 not merged yet
        return None
    if client.demo_mode():
        return client.DemoVStreamClient()
    if not is_configured():
        return None
    cfg = settings.VSTREAM
    return client.RealVStreamClient(cfg.get('API_BASE') or client.DEFAULT_BASE, cfg['API_KEY'], cfg['LIBRARY_UUID'],
                                   gate=SharedWait())
