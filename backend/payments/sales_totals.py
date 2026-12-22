"""Signed sales totals, `edtech-sales-totals/1` (Control Plane contract CP-5, wt/SALES_EVENTS_PLAN.md).

One Africa/Cairo calendar month of the outbox (payments.SaleEvent) set against the PAID orders, per currency, plus the
reconciliation checks as counts. Read-only; no student data and no order reference leaves here. Used by
`GET /internal/sales-totals/` (the reporting agent signs and posts it) and by `manage.py reconcile_sales`.

Snapshot rule: number every event first (`SaleEvent.assign_seq`), then read `through_seq` and every figure in ONE
REPEATABLE READ transaction (PostgreSQL), so a sale that commits meanwhile never looks like a mismatch.
"""
import re
from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.contenttypes.models import ContentType
from django.db import connection, models, transaction
from django.utils import timezone

from core.models import DemoRecord
from payments.choices import ORDER_STATUS_PAID
from payments.models import Order, SaleEvent

SCHEMA = 'edtech-sales-totals/1'
TZ_NAME = 'Africa/Cairo'  # fixed: never the server's TIME_ZONE setting
PERIOD_RE = re.compile(r'^(\d{4})-(0[1-9]|1[0-2])$')
CHUNK = 500


class BadPeriod(ValueError):
    pass


def month_bounds(period):
    """(start, end) as aware UTC datetimes of the Cairo month `YYYY-MM`: [00:00 day 1, 00:00 day 1 of the next)."""
    m = PERIOD_RE.match(period or '')
    if not m:
        raise BadPeriod(period)
    year, month = int(m.group(1)), int(m.group(2))
    tz = ZoneInfo(TZ_NAME)
    nxt = (year + (month == 12), month % 12 + 1)
    start = datetime(year, month, 1, tzinfo=tz).astimezone(dt_timezone.utc)
    end = datetime(nxt[0], nxt[1], 1, tzinfo=tz).astimezone(dt_timezone.utc)
    return start, end


def _stamp(value):
    return value.astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _minor(amount):
    quantum = Decimal(1).scaleb(-SaleEvent.EXPONENT)
    return int(Decimal(str(amount)).quantize(quantum, rounding=ROUND_HALF_UP).scaleb(SaleEvent.EXPONENT))


def _chunks(items):
    items = list(items)
    for i in range(0, len(items), CHUNK):
        yield items[i:i + CHUNK]


def _events_by_ref(refs):
    """{order_ref: [events oldest first]} for these refs."""
    out = {}
    for part in _chunks(refs):
        for ev in SaleEvent.objects.filter(order_ref__in=part).order_by('id'):
            out.setdefault(ev.order_ref, []).append(ev)
    return out


def _demo_order_ids():
    return DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(Order)).values('object_id')


def _compute(period):
    start, end = month_bounds(period)
    events = SaleEvent.objects.all()
    through_seq = events.aggregate(m=models.Max('seq'))['m'] or 0
    since = events.aggregate(m=models.Min('created_at'))['m']
    default_currency = settings.CLIENT['CURRENCY']
    rows = {}  # currency -> figures

    def cur(code):
        return rows.setdefault(code, {
            'currency': code, 'exponent': SaleEvent.EXPONENT,
            'events': {'paid_count': 0, 'paid_minor': 0, 'reversed_count': 0, 'reversed_minor': 0},
            'orders': {'paid_count': 0, 'paid_minor': 0}})

    # events: by kind and currency, by the month they happened in
    in_period = events.filter(seq__isnull=False, seq__lte=through_seq, occurred_at__gte=start, occurred_at__lt=end)
    for row in in_period.values('currency', 'kind').annotate(n=models.Count('id'), total=models.Sum('amount_minor')):
        if row['kind'] in (SaleEvent.KIND_PAID, SaleEvent.KIND_REVERSED):
            target = cur(row['currency'])['events']
            target[f"{row['kind']}_count"] += row['n']
            target[f"{row['kind']}_minor"] += int(row['total'] or 0)

    # orders PAID now with their paid time in the period (the paid_at-less ones are placed in Python)
    candidates = (Order.objects.filter(status=ORDER_STATUS_PAID).exclude(pk__in=_demo_order_ids())
                  .filter(models.Q(paid_at__gte=start, paid_at__lt=end) | models.Q(paid_at__isnull=True)))
    candidates = list(candidates.only('id', 'reference', 'total_amount', 'paid_at', 'created_at'))
    by_ref = _events_by_ref([o.reference for o in candidates])
    paid_orders = []  # (order, latest event or None, latest paid event or None)
    for order in candidates:
        history = by_ref.get(order.reference, [])
        latest = history[-1] if history else None
        latest_paid = next((e for e in reversed(history) if e.kind == SaleEvent.KIND_PAID), None)
        when = order.paid_at or (latest_paid.occurred_at if latest_paid else order.created_at)
        if not start <= when < end:
            continue
        if latest is None and (since is None or when < since):
            continue  # paid before the outbox existed: nothing was ever promised for it
        paid_orders.append((order, latest, latest_paid))

    paid_without_event = amount_mismatch = 0
    for order, latest, latest_paid in paid_orders:
        minor = _minor(order.total_amount)
        target = cur(latest_paid.currency if latest_paid else default_currency)['orders']
        target['paid_count'] += 1
        target['paid_minor'] += minor
        if latest is None or latest.kind != SaleEvent.KIND_PAID:
            paid_without_event += 1
        elif latest_paid.amount_minor != minor:
            amount_mismatch += 1

    # B: a paid event of the period, never reversed afterwards, whose order is not PAID (or is gone)
    paid_events = list(in_period.filter(kind=SaleEvent.KIND_PAID))
    refs = {e.order_ref for e in paid_events}
    history_by_ref = _events_by_ref(refs)
    status_by_ref = {}
    for part in _chunks(refs):
        status_by_ref.update(Order.objects.filter(reference__in=part).values_list('reference', 'status'))
    event_without_paid_order = 0
    for ev in paid_events:
        later_reversed = any(h.id > ev.id and h.kind == SaleEvent.KIND_REVERSED for h in history_by_ref[ev.order_ref])
        if not later_reversed and status_by_ref.get(ev.order_ref) != ORDER_STATUS_PAID:
            event_without_paid_order += 1

    undelivered = events.filter(delivered_at__isnull=True)
    oldest = undelivered.aggregate(m=models.Min('created_at'))['m']
    now = timezone.now()
    return {
        'client': settings.CLIENT['SLUG'],
        'period': period,
        'tz': TZ_NAME,
        'generated_at': _stamp(now),
        'through_seq': through_seq,
        'outbox_since': _stamp(since) if since else None,
        'currencies': [rows[k] for k in sorted(rows)],
        'checks': {
            'paid_without_event': paid_without_event,
            'event_without_paid_order': event_without_paid_order,
            'amount_mismatch': amount_mismatch,
            'unsequenced': events.filter(seq__isnull=True).count(),
            'undelivered': undelivered.count(),
            'oldest_undelivered_age_s': max(0, int((now - oldest).total_seconds())) if oldest else 0,
        },
    }


def collect(period):
    """The Django-owned payload fields for one Cairo month. Raises BadPeriod for anything but `YYYY-MM`."""
    month_bounds(period)
    while SaleEvent.objects.filter(seq__isnull=True).exists():
        before = SaleEvent.objects.filter(seq__isnull=True).count()
        SaleEvent.assign_seq()
        if SaleEvent.objects.filter(seq__isnull=True).count() >= before:
            break  # nothing numbered (a concurrent reader holds it): reported as `unsequenced`, never a loop
    # REPEATABLE READ needs a fresh transaction (SET TRANSACTION must be its first statement); inside a wider one
    # (a test) or on SQLite (writers are serialised) the figures are read as they are.
    fresh = not connection.in_atomic_block
    with transaction.atomic():
        if fresh and connection.vendor == 'postgresql':
            with connection.cursor() as cursor:
                cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        return _compute(period)
