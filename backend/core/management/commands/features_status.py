"""What this server's signed flags file says, and whether the server accepts it (docs/FEATURE_ENTITLEMENTS.md).

    docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status

Read-only: it applies the same checks as the running server (core/feature_entitlements.py) but records nothing
(the highest accepted version is only read). It never prints key material or the raw file.

Exit codes (for the deploy procedure and the operator):
    0  the file is valid and expires in --warn-days days or more, or there is no file (every feature OFF)
    1  a file is present but the server rejects it (all OFF): bad signature, wrong client, expired, older version,
       unreadable, no or bad public key, or the accepted version cannot be read
    2  the file is valid but expires in fewer than --warn-days days (default 10: WARNING) or fewer than
       --critical-days days (default 3: CRITICAL): re-sign and replace it
    3  there is no file and --require-file was given
    4  GRACE: the file this server accepted has expired and is in its 7-day grace period: every feature it names
       stays ON until the grace ends, then every feature is OFF. Install a new signed file now
"""
import time
from datetime import datetime, timezone

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import DatabaseError

from core import feature_file
from core.feature_entitlements import CRITICAL_DAYS, GRACE_SECONDS, WARN_DAYS
from core.features import CATALOG, effective_keys, missing_requirements

OK, INVALID, EXPIRING, NO_FILE, GRACE = 0, 1, 2, 3, 4
DAY = 86400


def _when(ts: int) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime('%Y-%m-%d %H:%M UTC')


class Command(BaseCommand):
    help = 'Show and check the signed flags file: present, signature, client, version, enabled keys, expiry.'

    def add_arguments(self, parser):
        parser.add_argument('--warn-days', type=int, default=WARN_DAYS,
                            help=f'exit 2 (WARNING) when the file expires in fewer days than this (default {WARN_DAYS})')
        parser.add_argument('--critical-days', type=int, default=CRITICAL_DAYS,
                            help=f'exit 2 (CRITICAL) when the file expires in fewer days than this '
                                 f'(default {CRITICAL_DAYS})')
        parser.add_argument('--require-file', action='store_true',
                            help='exit 3 when no flags file is present (default: no file is fine, all OFF)')

    def handle(self, *args, **opts):
        code = self._check(opts)
        # Django's BaseCommand turns a return value into output, so exit codes go through SystemExit.
        if code:
            raise SystemExit(code)

    def line(self, label: str, value: str) -> None:
        self.stdout.write(f'{label + ":":<11} {value}')

    def _check(self, opts) -> int:
        path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
        key_text = getattr(settings, 'FEATURES_PUBLIC_KEY', '') or ''
        server = settings.CLIENT['SLUG']
        now = int(time.time())
        self.line('server', server)
        self.line('public key', 'set' if key_text.strip() else 'not set')
        if key_text.strip():
            try:   # the same fingerprint the detailed health answer reports (core.feature_file.fingerprint)
                self.line('key fp', feature_file.fingerprint(feature_file.load_public_key(key_text)))
            except feature_file.FeatureFileError:
                pass   # reported as invalid below, where the signature would be checked

        def verdict(code: int, text: str) -> int:
            self.line('verdict', text)
            return code

        if not path:
            self.line('file', 'not configured (FEATURES_FILE_PATH is empty)')
            return verdict(NO_FILE if opts['require_file'] else OK, 'no flags file: every feature is OFF')
        try:
            with open(path, 'rb') as fh:
                raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
        except FileNotFoundError:
            self.line('file', f'{path}: not present')
            return verdict(NO_FILE if opts['require_file'] else OK, 'no flags file: every feature is OFF')
        except OSError as exc:
            self.line('file', f'{path}: unreadable ({exc.strerror or exc.__class__.__name__})')
            return verdict(INVALID, 'INVALID: every feature is OFF')
        self.line('file', f'{path}: present ({len(raw)} bytes)')

        if not key_text.strip():
            self.line('signature', 'not checked: FEATURES_PUBLIC_KEY is not set')
            return verdict(INVALID, 'INVALID: every feature is OFF')
        try:
            public_key = feature_file.load_public_key(key_text)
        except feature_file.FeatureFileError as exc:
            self.line('signature', f'not checked: FEATURES_PUBLIC_KEY is invalid ({exc.reason})')
            return verdict(INVALID, 'INVALID: every feature is OFF')
        try:
            data = feature_file.read_signed_payload(raw, public_key)
        except feature_file.FeatureFileError as exc:
            self.line('signature', f'INVALID ({exc.reason})')
            return verdict(INVALID, 'INVALID: every feature is OFF')
        self.line('signature', 'valid')

        # Shown as signed, before the checks below (all values come from the control plane's signature).
        self.line('client', f'{data.get("client")!r}' + ('' if data.get('client') == server else '  (NOT this server)'))
        self.line('version', repr(data.get('version')))
        enabled = data.get('enabled') if isinstance(data.get('enabled'), list) else []
        known = [k for k in enabled if isinstance(k, str) and k in CATALOG]
        unknown = [k for k in enabled if not (isinstance(k, str) and k in CATALOG)]
        self.line('enabled', ', '.join(known) or '(none)')
        if unknown:
            self.line('ignored', f'{len(unknown)} key(s) not in core/features.py')
        for key, needs in missing_requirements(known).items():
            self.line('requires', f'{key} needs {", ".join(needs)}, which this file does not enable')
        expires_at = data.get('expires_at')
        if type(expires_at) is int:
            days = (expires_at - now) // DAY
            self.line('expires', f'{_when(expires_at)} ({"in " + str(days) + " days" if expires_at > now else "EXPIRED"})')

        try:
            # The grace window is let through here and decided below, exactly as the server does.
            payload = feature_file.verify(raw, public_key, client=server, now=now, grace=GRACE_SECONDS)
        except feature_file.FeatureFileError as exc:
            return verdict(INVALID, f'INVALID ({exc.reason}): every feature is OFF')

        from core.models import FeatureFileState
        try:
            highest = FeatureFileState.objects.filter(client=server).values_list('version', flat=True).first()
        except DatabaseError as exc:
            self.line('accepted', f'cannot read the highest accepted version ({exc.__class__.__name__})')
            return verdict(INVALID, 'INVALID: cannot check the version against the database')
        self.line('accepted', f'highest version accepted so far: {highest if highest is not None else "none"}')
        if highest is not None and payload.version < highest:
            return verdict(INVALID, f'INVALID (rollback: version {payload.version} is older than {highest}): '
                                    'every feature is OFF')
        on = effective_keys(known)
        if now >= payload.expires_at:
            if highest != payload.version:
                # The server never accepted this file while it was valid: no grace (it is rejected as expired).
                return verdict(INVALID, 'INVALID (expired): every feature is OFF')
            return verdict(GRACE, f'GRACE: expired {_when(payload.expires_at)}, every feature OFF on '
                                  f'{_when(payload.expires_at + GRACE_SECONDS)}: {len(on)} feature(s) ON until '
                                  'then; sign a new version and replace the file now')

        days_left = (payload.expires_at - now) // DAY
        for level, limit in (('CRITICAL', opts['critical_days']), ('WARNING', opts['warn_days'])):
            if payload.expires_at - now < limit * DAY:
                return verdict(EXPIRING, f'{level}: VALID but expires in {days_left} days (< {limit}): '
                                         're-sign with a higher version and replace the file')
        return verdict(OK, f'VALID: {len(on)} feature(s) ON')
