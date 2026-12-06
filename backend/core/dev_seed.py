"""Production guard for dev-only seed commands (SEC-2).

Commands that create test users with phone-number passwords or fake data refuse to run with DEBUG=False
unless `--allow-production` is passed explicitly. With DEBUG=True nothing changes. (`seed_demo` has the
same guard built in.)
"""
from django.conf import settings
from django.core.management.base import CommandError

ALLOW_PRODUCTION_HELP = 'Allow running with DEBUG=False (dev/test data in a production database).'


def add_allow_production_argument(parser):
    parser.add_argument('--allow-production', action='store_true', help=ALLOW_PRODUCTION_HELP)


def refuse_in_production(options, command_name):
    if not settings.DEBUG and not options.get('allow_production'):
        raise CommandError(f'DEBUG is False. {command_name} creates dev/test data and must not run in production; '
                           'pass --allow-production to force.')
