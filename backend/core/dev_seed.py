"""Production guard for dev-only seed commands (SEC-2; owner rule: production is never seeded).

`seed_demo`, `seed_coverage`, `seed_behavior` and `createtestdata` create (or read as) test users and fake data.
They refuse to run, and no flag overrides it:
- with DEBUG=False;
- on a deployed stack: DEPLOY_CLIENT_SLUG is set (docker-compose.prod.yml always sets it), whatever DEBUG says.
"""
from decouple import config
from django.conf import settings
from django.core.management.base import CommandError


def refuse_in_production(command_name):
    if config('DEPLOY_CLIENT_SLUG', default=''):
        raise CommandError(f'DEPLOY_CLIENT_SLUG is set: this is a deployed stack. {command_name} creates dev/test '
                           'data and never runs there.')
    if not settings.DEBUG:
        raise CommandError(f'DEBUG is False. {command_name} creates dev/test data and only runs with DEBUG=True '
                           '(local development and local demos).')
