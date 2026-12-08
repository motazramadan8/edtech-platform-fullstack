"""GET /api/dashboard/search/?q=<text> — one box on the staff home searches students, courses and orders.

Contract (used by the v2 staff home header only):
  * `q` is trimmed and cut to 100 characters. Shorter than 2 characters → 200 with every section the viewer may
    read present but empty (count 0, no items) and no search run, so the UI never has to handle an error while
    the user is still typing.
  * A section (`students`, `courses`, `orders`) is in the response ONLY when the viewer may read that data:
        students → any of students.view_generalsecondarystudent / view_igstudent / view_adultlearner
                   (each track is searched only with its own permission)
        courses  → courses.view_course
        orders   → payments.view_order
    A section the viewer cannot read is left out entirely (absent key = no access; empty items = no matches),
    like DashboardStatsView / OverviewView. Superusers see every section.
  * Every section is `{count, items}`: `count` = all matches, `items` = the first 5, each
    `{id, title, subtitle, path, ...}` where `path` is the staff-app route the row opens.

Scoping: each section searches the SAME base queryset as the matching staff list page (the list viewsets'
get_queryset(), called with the viewer and no filters), so search can never show a row the list would not.
"""
from types import SimpleNamespace

from django.db.models import Q
from django.http import QueryDict
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_entitlements import is_feature_enabled
from core.permissions import DashboardAccess
from core.phone import normalize_phone
from payments.models import Order
from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent
from tracking.naming import annotate_user_name

from .views import DashboardCourseViewSet, DashboardOrderViewSet, DashboardStudentViewSet

MIN_QUERY = 2
MAX_QUERY = 100
LIMIT = 5

PROFILE_RELATIONS = ('student_profile', 'ig_student_profile', 'adult_learner_profile')

# track → (model, view permission, the track's own phone field)
STUDENT_TRACKS = (
    ('SCHOOL', GeneralSecondaryStudent, 'students.view_generalsecondarystudent', 'personal_phone'),
    ('IG', IGStudent, 'students.view_igstudent', 'whatsapp_number'),
    ('ADULT', AdultLearner, 'students.view_adultlearner', 'phone_number'),
)
VIEW_COURSES = 'courses.view_course'
VIEW_ORDERS = 'payments.view_order'


def _can(user, perm):
    return user.is_superuser or user.has_perm(perm)


def _list_queryset(viewset_cls, request):
    """The staff list page's own base queryset (its get_queryset() with the viewer and no query parameters), so
    any scoping a list applies — today, or added later — applies to search too."""
    view = viewset_cls(action='list', format_kwarg=None, args=(), kwargs={})
    view.request = SimpleNamespace(user=request.user, query_params=QueryDict())
    return view.get_queryset()


MAX_WORDS = 5            # each word adds a LIKE per name field: a long multi-word query stays cheap
MIN_PHONE_DIGITS = 3


def phone_digits(term):
    """The digits to match a phone with, or None. Only a term with no letters counts as a phone: normalising
    'Ali 5' or an order reference would leave a bare digit or two that match nearly every phone."""
    if any(ch.isalpha() for ch in term):
        return None
    digits = normalize_phone(term)
    return digits if digits and len(digits) >= MIN_PHONE_DIGITS else None


def words_of(term):
    return term.split()[:MAX_WORDS]


def person_q(term, prefix=''):
    """Match a person by phone (normalised like every other staff search, core.phone) or by name. Each word of a
    multi-word term must match a first or last name ("علي حسن" finds Ali Hassan).

    `prefix` points at the user ('' on User, 'user__' on a model with a user FK); names are searched across the
    three student profiles, like tracking.naming.search_users."""
    digits = phone_digits(term)
    q = Q(**{f'{prefix}phone_number__icontains': digits}) if digits else Q(pk__in=[])
    words = words_of(term)
    for rel in PROFILE_RELATIONS:
        each = Q()
        for word in words:
            each &= (Q(**{f'{prefix}{rel}__first_name__icontains': word})
                     | Q(**{f'{prefix}{rel}__last_name__icontains': word}))
        q |= each
    return q


def _student_q(term, phone_field):
    """Like the school student list search (its own phone field + first / last name), plus the account phone
    normalised and multi-word names."""
    q = Q(**{f'{phone_field}__icontains': term})
    digits = phone_digits(term)
    if digits:
        q |= Q(user__phone_number__icontains=digits)
    each = Q()
    for word in words_of(term):
        each &= Q(first_name__icontains=word) | Q(last_name__icontains=word)
    return q | each


def _student_base(request, model):
    if model is GeneralSecondaryStudent:
        return _list_queryset(DashboardStudentViewSet, request)
    # IG / adult tracks have no list viewset of their own: the pending-students list reads them unscoped.
    return model.objects.all()


def search_students(request, term):
    count, rows = 0, []
    for track, model, _perm, phone_field in _allowed_tracks(request.user):
        qs = (_student_base(request, model).filter(user__user_type='STUDENT')
              .filter(_student_q(term, phone_field)))
        count += qs.count()
        for r in qs.order_by('-created_at', '-pk').values(
                'pk', 'user_id', 'first_name', 'last_name', 'user__phone_number', 'created_at')[:LIMIT]:
            rows.append({'id': r['user_id'], 'profile_id': r['pk'], 'track': track,
                         'title': f"{r['first_name']} {r['last_name']}".strip(),
                         'subtitle': r['user__phone_number'],
                         'path': f"/students/{r['user_id']}/profile", 'created_at': r['created_at']})
    rows.sort(key=lambda r: r['created_at'], reverse=True)
    for r in rows:
        del r['created_at']
    return {'count': count, 'items': rows[:LIMIT]}


def search_courses(request, term):
    qs = _list_queryset(DashboardCourseViewSet, request).filter(title__icontains=term)
    # No server-written secondary line: the UI words it from is_active / enrollment_count (the dashboard's
    # own labels), so `subtitle` is null here.
    items = [{'id': c['id'], 'title': c['title'], 'subtitle': None, 'is_active': c['is_active'],
              'enrollment_count': c['enrollment_count'], 'path': f"/courses/{c['id']}"}
             for c in qs.values('id', 'title', 'is_active', 'enrollment_count')[:LIMIT]]
    return {'count': qs.count(), 'items': items}


def search_orders(request, term):
    base = _list_queryset(DashboardOrderViewSet, request).prefetch_related(None)
    qs = base.filter(Q(reference__icontains=term) | person_q(term, prefix='user__'))
    rows = annotate_user_name(qs).values('id', 'reference', 'status', 'total_amount', 'created_at', 'user_name',
                                         'user__phone_number')[:LIMIT]
    labels = dict(Order._meta.get_field('status').choices)
    items = [{'id': r['id'], 'title': r['reference'],
              'subtitle': ' · '.join(x for x in (r['user_name'], r['user__phone_number']) if x),
              'status': r['status'], 'status_display': str(labels.get(r['status'], r['status'])),
              'total_amount': float(r['total_amount']), 'created_at': r['created_at'],
              'path': '/orders'} for r in rows]
    return {'count': qs.count(), 'items': items}


def _allowed_tracks(user):
    return [t for t in STUDENT_TRACKS if _can(user, t[2])]


class DashboardSearchView(APIView):
    permission_classes = [DashboardAccess]

    def get(self, request):
        term = (request.query_params.get('q') or '').strip()[:MAX_QUERY]
        user = request.user
        sections = {}
        if _allowed_tracks(user):
            sections['students'] = search_students
        if _can(user, VIEW_COURSES):
            sections['courses'] = search_courses
        if _can(user, VIEW_ORDERS) and is_feature_enabled('online_sales'):   # no orders section while OFF
            sections['orders'] = search_orders
        out = {'q': term}
        for name, run in sections.items():
            out[name] = run(request, term) if len(term) >= MIN_QUERY else {'count': 0, 'items': []}
        return Response(out)

