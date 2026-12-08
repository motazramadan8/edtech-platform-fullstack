"""Walkers that compare the code with the ownership table core/modules.py (docs/design/all-modules-behind-flags.md
§4.3). REPORT mode (§7 PR 3): each walker returns findings (plain strings) and nothing fails on them; PR 11 makes
the tests strict. Read-only: they only look at the URL table, the admin registry and the Celery registry (the
run-time reads check in core/tests_modules.py calls endpoints inside a test database).
"""
from dataclasses import dataclass

from django.apps import apps
from django.contrib import admin
from django.urls import URLPattern, URLResolver, get_resolver

from core import modules
from core.feature_entitlements import GatedAdminMixin, _FeaturePermission


@dataclass(frozen=True)
class Route:
    path: str           # the full regex/route, for messages
    name: str           # the classification name: router basename, else URL name ('' if none)
    namespace: str      # e.g. 'admin'
    callback: object
    gate: str | None    # the feature gated() put on it, else None
    view_feature: str | None   # a requires_feature key on the view's permission classes, else None


def _view_feature(callback) -> str | None:
    cls = getattr(callback, 'cls', None) or getattr(callback, 'view_class', None)
    for perm in getattr(cls, 'permission_classes', ()) or ():
        if isinstance(perm, type) and issubclass(perm, _FeaturePermission):
            return perm.feature_key
    return None


def routes(patterns=None, prefix='', namespace='') -> list[Route]:
    """Every final URL pattern, routers' generated routes included (the walker sees the final patterns)."""
    out = []
    for p in get_resolver().url_patterns if patterns is None else patterns:
        if isinstance(p, URLResolver):
            ns = ':'.join(x for x in (namespace, p.namespace) if x)
            out += routes(p.url_patterns, prefix + str(p.pattern), ns)
        elif isinstance(p, URLPattern):
            initkwargs = getattr(p.callback, 'initkwargs', None) or {}
            name = initkwargs.get('basename') or p.name or ''
            out.append(Route(prefix + str(p.pattern), name, namespace, p.callback,
                             getattr(p.callback, 'gated_feature', None), _view_feature(p.callback)))
    return out


def route_findings() -> list[str]:
    found, seen = [], set()
    for r in routes():
        if r.namespace.split(':')[0] in modules.CORE_URL_NAMESPACES:
            continue
        key = (r.name or r.path, r.gate, r.view_feature)
        if key in seen:
            continue
        seen.add(key)
        label = f'route {r.name or "(unnamed)"} ({r.path})'
        owner = modules.owner_of_route(r.name) if r.name else None
        if owner is None:
            found.append(f'{label}: not classified in core/modules.py')
        elif owner == 'core':
            if r.gate:
                found.append(f'{label}: core in core/modules.py but gated by {r.gate}')
        elif r.gate != owner and r.view_feature != owner and not modules.MODULES[owner].per_view:
            found.append(f'{label}: belongs to {owner} but is not gated by it'
                         + (f' (gated by {r.gate})' if r.gate else ''))
    return found


def admin_findings(site=None) -> list[str]:
    site = site or admin.site
    classified = {**{m: k for k, mod in modules.MODULES.items() for m in mod.admin_models},
                  **{m: 'core' for m in modules.CORE_ADMIN_MODELS}}
    found = []
    for model, model_admin in site._registry.items():
        label = model._meta.label
        owner = classified.get(label)
        gate = model_admin.feature_key if isinstance(model_admin, GatedAdminMixin) else None
        if owner is None:
            found.append(f'admin model {label}: not classified in core/modules.py')
        elif owner == 'core' and gate:
            found.append(f'admin model {label}: core in core/modules.py but gated by {gate}')
        elif owner != 'core' and gate != owner:
            found.append(f'admin model {label}: belongs to {owner} but is not gated by it')
    return found


def task_findings(celery_app=None) -> list[str]:
    if celery_app is None:
        from project.celery import app as celery_app
    celery_app.loader.import_default_modules()
    by_key = {t: k for k, mod in modules.MODULES.items() for t in mod.tasks}
    found = []
    for name, task in sorted(celery_app.tasks.items()):
        if name.startswith(('celery.', 'core.tests_')):   # Celery's own tasks; tasks defined by tests
            continue
        gate = getattr(task.run, 'gated_feature', None)
        owner = 'core' if name in modules.CORE_TASKS else by_key.get(name)
        if owner is None:
            found.append(f'task {name}: not classified in core/modules.py')
        elif owner == 'core' and gate:
            found.append(f'task {name}: core in core/modules.py but gated by {gate}')
        elif owner != 'core' and gate != owner:
            found.append(f'task {name}: belongs to {owner} but is not gated by it')
    return found


def table_to_module() -> dict[str, str]:
    """Database table → the module key that owns it (only module tables; core tables are absent)."""
    return {apps.get_model(label)._meta.db_table: key
            for key, mod in modules.MODULES.items() for label in mod.models}


def reads_findings(route_name: str, tables: set[str]) -> list[str]:
    """The run-time reads check for one route: every other module's table it read must be in READS, or in CORE_READS
    for a core route that reads it on purpose while that module is OFF (protection-status)."""
    owner = modules.owner_of_route(route_name)
    allowed = set(modules.READS.get(route_name, ()))
    if route_name in modules.CORE_READS:
        allowed.add(modules.CORE_READS[route_name][0])
    found = []
    for table, key in sorted(table_to_module().items()):
        if table in tables and key != owner and key not in allowed:
            found.append(f'route {route_name}: reads {table} ({key}), not listed in READS')
    return found
