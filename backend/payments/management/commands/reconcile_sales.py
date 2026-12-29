"""Sales reconciliation for one Africa/Cairo month (the same numbers the reporting agent signs and sends, CP-5).

    python manage.py reconcile_sales [--period YYYY-MM] [--json]

Compares the sales outbox (payments.SaleEvent) with the PAID orders per currency and prints checks A-E:
A paid order without a paid event, B paid event whose order is no longer PAID, C amount differs from the order total,
D undelivered events (and the age of the oldest), E totals from events against the orders (a mismatch is red).
Nothing is written except the outbox's own `seq` numbering that every reader does. Exit code 1 on any of A, B, C.
No student data and no order reference is printed. Demo records are excluded.
"""
import json
from datetime import datetime
from zoneinfo import ZoneInfo

from django.core.management.base import BaseCommand, CommandError

from payments import sales_totals


class Command(BaseCommand):
    help = 'Reconcile the sales outbox with the PAID orders for one Cairo month (read-only; exit 1 on check A, B or C).'

    def add_arguments(self, parser):
        parser.add_argument('--period', help='YYYY-MM (Africa/Cairo); default: the current month')
        parser.add_argument('--json', action='store_true', help='print the signed payload fields as JSON')

    def handle(self, *args, **options):
        period = options['period'] or datetime.now(ZoneInfo(sales_totals.TZ_NAME)).strftime('%Y-%m')
        try:
            data = sales_totals.collect(period)
        except sales_totals.BadPeriod:
            raise CommandError('--period must be YYYY-MM')
        checks = data['checks']
        if options['json']:
            self.stdout.write(json.dumps(data, indent=2))
        else:
            self._table(data)
        if checks['paid_without_event'] or checks['event_without_paid_order'] or checks['amount_mismatch']:
            raise SystemExit(1)

    def _table(self, data):
        w = self.stdout.write
        c = data['checks']
        w(f"client {data['client']}  period {data['period']} ({data['tz']})  through_seq {data['through_seq']}  "
          f"outbox_since {data['outbox_since']}  at {data['generated_at']}")
        w('')
        w('E  totals in minor units (events: paid - reversed in the month; orders: PAID now, paid in the month)')
        w(f"{'cur':<5}{'ev paid n':>10}{'ev paid':>14}{'ev rev n':>10}{'ev rev':>14}{'ev net':>14}"
          f"{'ord n':>8}{'ord total':>14}  result")
        for row in data['currencies']:
            e, o = row['events'], row['orders']
            net = e['paid_minor'] - e['reversed_minor']
            same = net == o['paid_minor'] and e['paid_count'] - e['reversed_count'] == o['paid_count']
            w(f"{row['currency']:<5}{e['paid_count']:>10}{e['paid_minor']:>14}{e['reversed_count']:>10}"
              f"{e['reversed_minor']:>14}{net:>14}{o['paid_count']:>8}{o['paid_minor']:>14}  "
              f"{'ok' if same else 'DIFFERS (cross-month reversals differ legitimately)'}")
        if not data['currencies']:
            w('(no events or paid orders in this month)')
        w('')
        for label, key in (('A  paid order without a paid event', 'paid_without_event'),
                           ('B  paid event whose order is no longer PAID', 'event_without_paid_order'),
                           ('C  event amount differs from the order total', 'amount_mismatch')):
            w(f"{label:<48}{c[key]:>6}  {'RED' if c[key] else 'ok'}")
        w(f"{'D  undelivered events':<48}{c['undelivered']:>6}  oldest {c['oldest_undelivered_age_s']} s")
        w(f"{'   unsequenced events':<48}{c['unsequenced']:>6}")
