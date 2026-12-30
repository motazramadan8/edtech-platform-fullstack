"""vstream_webhook_check --address https://api.example.com : is this server's own VStream webhook reachable at its public
address, and does it accept what is signed with the webhook secret in use? Run by scripts/server/video-install.sh after
new values (docs/VSTREAM_VIDEO.md "Setting the values from the panel").

Prints exactly one word and always exits 0: `ok`, `failed`, or `not_run` (feature off, not configured, no https address).
The event it sends has no id, and an event without one is refused before anything is stored (services.apply_event), so a
check leaves no row behind. Never prints a secret, a signature or an answer's body. It says nothing about VStream itself:
whether VStream sends to this address is proven by VStream's own test delivery."""
import json
import re

import urllib3
from django.conf import settings
from django.core.management.base import BaseCommand

from core.feature_entitlements import is_feature_enabled
from vstream import signing
from vstream.models import RESULT_REJECTED

EVENT = 'edtech.webhook_check'
ADDRESS = re.compile(r'https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?')
TIMEOUT = urllib3.Timeout(connect=5, read=10)


def webhook_check(address):
    cfg = getattr(settings, 'VSTREAM', {}) or {}
    secret, library = cfg.get('WEBHOOK_SECRET') or '', cfg.get('LIBRARY_UUID') or ''
    if not (secret and library and ADDRESS.fullmatch(address or '') and is_feature_enabled('vstream_video')):
        return 'not_run'
    body = json.dumps({'event': EVENT, 'library_uuid': library}).encode()
    headers = {'Content-Type': 'application/json', 'X-VStream-Signature': signing.sign_webhook(body, secret)}
    try:
        with urllib3.PoolManager(timeout=TIMEOUT, retries=False) as http:   # no redirect: the address itself must answer
            answer = http.request('POST', address.rstrip('/') + '/api/vstream/webhook/', body=body, headers=headers,
                                  redirect=False)
        good = answer.status == 200 and json.loads(answer.data) == {'ok': True, 'result': RESULT_REJECTED}
    except (urllib3.exceptions.HTTPError, OSError, ValueError):
        good = False
    return 'ok' if good else 'failed'


class Command(BaseCommand):
    help = "Post one signed test event to this server's own public VStream webhook: prints ok, failed or not_run."

    def add_arguments(self, parser):
        parser.add_argument('--address', default='', help='PUBLIC_API_URL of this server')

    def handle(self, *args, **options):
        self.stdout.write(webhook_check(options['address']))
