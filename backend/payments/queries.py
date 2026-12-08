"""The order sets staff see counted, one definition each (owner's demo feedback: one meaning per number).

Every staff count of orders and the list tab that shows the same set read these helpers; no endpoint writes its own
filter for them.

- ``to_review`` — **what staff must act on**: pending orders whose payment proof was uploaded and is waiting for
  review (status PENDING, proof SUBMITTED). A rejected proof waits for the student, not for staff, so it is not here.
  Shown as: the side-nav badge on Orders, the "Proofs to review" tab, the summary's ``proofs_to_review`` and the
  home's "N proofs to review" line (overview ``attention.pending_orders.with_proof``).
- ``awaiting_activation`` — every unpaid order not cancelled (status PENDING), with or without a proof.
  Shown as: the "Awaiting activation" KPI and tab on /orders (summary ``by_status.PENDING``), the home's
  "Orders awaiting activation" figure (overview ``attention.pending_orders.count``) and ``stats.pending_orders``.

``to_review`` is always a subset of ``awaiting_activation``.
"""
from django.db.models import Q

from .choices import ORDER_STATUS_PENDING
from .models import Order

AWAITING_ACTIVATION = Q(status=ORDER_STATUS_PENDING)
TO_REVIEW = AWAITING_ACTIVATION & Q(proof_status=Order.PROOF_SUBMITTED)

# The list's `?queue=` values: the same filters, so a tab lists exactly the set its count counts.
QUEUES = {'to_review': TO_REVIEW, 'awaiting_activation': AWAITING_ACTIVATION}


def awaiting_activation(qs=None):
    """Unpaid orders (status PENDING), with or without a proof."""
    return (Order.objects.all() if qs is None else qs).filter(AWAITING_ACTIVATION)


def to_review(qs=None):
    """What staff must act on: pending orders with an uploaded proof waiting for review."""
    return (Order.objects.all() if qs is None else qs).filter(TO_REVIEW)
