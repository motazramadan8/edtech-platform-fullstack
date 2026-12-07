"""Deploy-tagged system checks (run by `manage.py check --deploy`, which deploy.sh's check_deploy step runs from the
target image before the switch, exit 12 on an error).

features.E001 / E002 — the image refuses by itself (docs/design/all-modules-behind-flags.md §5.2, second guard): for a
key whose `gated_since` is THIS image's own version, whose module already has data in this server's database
(core/modules.py), the flags file must cover it (present, valid, not in its grace period, enabling the key, at least
MIN_DAYS days left). A new server, or one that never used the module, has no rows and passes with or without a file.
Nothing is read from the database unless this image gates a key since its own version.
"""
from django.conf import settings
from django.core.checks import Error, register
from django.db import DatabaseError

from core.features import CATALOG


@register('features', deploy=True)
def check_newly_gated_features(app_configs=None, **kwargs):
    version = getattr(settings, 'APP_VERSION', '') or ''
    keys = [k for k, f in CATALOG.items() if f.gated_since and f.gated_since == version]
    if not keys:
        return []
    from core import feature_deploy as fd
    try:
        with_data = [k for k in keys if fd.module_has_data(k)]
    except DatabaseError as exc:
        return [Error(f'cannot read the module tables to check the newly gated features {", ".join(keys)} '
                      f'({exc.__class__.__name__})', id='features.E002')]
    hint = ('install a signed flags file that enables these keys and lasts at least '
            f'{fd.MIN_DAYS} days, then deploy again (docs/FEATURE_ENTITLEMENTS.md)')
    return [Error(problem, hint=hint, id='features.E001')
            for problem in fd.coverage_problems(fd.file_report(), with_data, catalog=CATALOG)]
