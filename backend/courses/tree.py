"""Content tree: reading, integrity rules and structural operations.

Representation: adjacency list (`ContentPlacement`), chosen over MPTT/treebeard
because (1) a library module may be placed in several containers (the structure
is a DAG of shared modules, which nested-set/materialized-path libraries do not
model), (2) trees are small (tens to a few hundred nodes per course) so
level-by-level BFS costs one query per depth level, and (3) no new dependency.

Integrity rules enforced here (server-side, inside transactions):
  * exactly one container / one target (also DB CHECK constraints)
  * only modules contain children; leaves are lecture/document/assessment
  * a module can never become its own ancestor (cycle prevention)
  * an entity appears at most once per container (also DB UNIQUE constraints)
"""
from collections import defaultdict
from dataclasses import dataclass, field

from django.db import transaction
from django.db.models import F, Max
from rest_framework.exceptions import ValidationError

from .models import Assessment, ContentPlacement, Course, CourseModule, Document, Lecture

KIND_MODELS = {
    'module': CourseModule,
    'lecture': Lecture,
    'document': Document,
    'assessment': Assessment,
}
LEAF_KINDS = ('lecture', 'document', 'assessment')
MAX_DEPTH = 32  # defensive bound; real trees are far shallower

PLACEMENT_VALUES = ('id', 'course_id', 'parent_module_id', 'module_id', 'lecture_id', 'document_id',
                    'assessment_id', 'order')


def _kind_of(row):
    for kind in KIND_MODELS:
        if row[f'{kind}_id']:
            return kind, row[f'{kind}_id']
    return None, None


# ── Reading ─────────────────────────────────────────────────────────────────

@dataclass
class Reach:
    modules: set = field(default_factory=set)
    lectures: set = field(default_factory=set)
    documents: set = field(default_factory=set)
    assessments: set = field(default_factory=set)

    def ids(self, kind):
        return getattr(self, f'{kind}s')


def _assessments_shown(include_assessments):
    """None = follow the `exams` module key: while it is OFF every reader leaves assessments out (the placements
    stay in the database; docs/design/all-modules-behind-flags.md §3.1). Integrity code passes True."""
    if include_assessments is None:
        from core.feature_entitlements import is_feature_enabled
        return is_feature_enabled('exams')
    return include_assessments


def reachable_many(course_ids, *, active_only=True, include_assessments=None):
    """Return {course_id: Reach} computed with one query per tree level (shared across courses).

    With active_only, inactive modules hide their whole subtree and inactive
    leaves are excluded. Assessments are left out while `exams` is OFF (include_assessments=None).
    """
    show_assessments = _assessments_shown(include_assessments)
    course_ids = list(course_ids)
    result = {cid: Reach() for cid in course_ids}
    if not course_ids:
        return result
    inactive_modules = set()
    inactive = defaultdict(set)
    if active_only:
        inactive_modules = set(CourseModule.objects.filter(is_active=False).values_list('id', flat=True))
        for kind in LEAF_KINDS:
            inactive[kind] = set(KIND_MODELS[kind].objects.filter(is_active=False).values_list('id', flat=True))

    rows = ContentPlacement.objects.filter(course_id__in=course_ids).values(*PLACEMENT_VALUES)
    # frontier: module_id -> set(course_ids that reach it)
    frontier = defaultdict(set)
    for row in rows:
        kind, oid = _kind_of(row)
        cid = row['course_id']
        if kind == 'module':
            if oid in inactive_modules or oid in result[cid].modules:
                continue
            result[cid].modules.add(oid)
            frontier[oid].add(cid)
        elif oid not in inactive[kind] and (kind != 'assessment' or show_assessments):
            result[cid].ids(kind).add(oid)

    depth = 0
    while frontier and depth < MAX_DEPTH:
        depth += 1
        next_frontier = defaultdict(set)
        for row in ContentPlacement.objects.filter(parent_module_id__in=list(frontier)).values(*PLACEMENT_VALUES):
            kind, oid = _kind_of(row)
            for cid in frontier[row['parent_module_id']]:
                if kind == 'module':
                    if oid in inactive_modules or oid in result[cid].modules:
                        continue
                    result[cid].modules.add(oid)
                    next_frontier[oid].add(cid)
                elif oid not in inactive[kind] and (kind != 'assessment' or show_assessments):
                    result[cid].ids(kind).add(oid)
        frontier = next_frontier
    return result


def reachable(course, *, active_only=True, include_assessments=None):
    cid = course.pk if isinstance(course, Course) else int(course)
    return reachable_many([cid], active_only=active_only, include_assessments=include_assessments)[cid]


def course_contains(course, kind, obj_id, *, active_only=True):
    return int(obj_id) in reachable(course, active_only=active_only).ids(kind)


def module_descendant_ids(module_id):
    """All module ids below `module_id` (not including itself)."""
    seen, frontier = set(), {module_id}
    depth = 0
    while frontier and depth < MAX_DEPTH:
        depth += 1
        children = set(ContentPlacement.objects.filter(parent_module_id__in=frontier, module__isnull=False)
                       .values_list('module_id', flat=True))
        frontier = children - seen
        seen |= children
    return seen


def load_tree(*, course=None, module=None, active_only=True, include_assessments=None):
    """Build an ordered nested tree (list of node dicts) below a course root or a module.

    Each node: {'placement': ContentPlacement, 'kind': str, 'obj': entity, 'children': [...]}
    Queries: one per depth level for placements + one per entity kind.
    Assessment nodes are left out while `exams` is OFF (include_assessments=None).
    """
    show_assessments = _assessments_shown(include_assessments)
    assert (course is None) != (module is None)
    root_filter = {'course': course} if course is not None else {'parent_module': module}
    levels = []
    current = list(ContentPlacement.objects.filter(**root_filter).order_by('order', 'id'))
    seen_modules = {module.pk} if module is not None else set()
    depth = 0
    while current and depth < MAX_DEPTH:
        levels.append(current)
        module_ids = {p.module_id for p in current if p.module_id and p.module_id not in seen_modules}
        seen_modules |= module_ids
        if not module_ids:
            break
        current = list(ContentPlacement.objects.filter(parent_module_id__in=module_ids).order_by('order', 'id'))
        depth += 1

    ids = defaultdict(set)
    for level in levels:
        for p in level:
            ids[p.kind].add(p.target_id)
    objects = {}
    for kind, model in KIND_MODELS.items():
        qs = model.objects.filter(pk__in=ids[kind])
        if kind == 'assessment':
            from django.db.models import Count, Sum
            qs = qs.annotate(_question_count=Count('assessment_questions', distinct=True),
                             _total_marks=Sum('assessment_questions__marks'))
        objects[kind] = {o.pk: o for o in qs}

    children_by_parent = defaultdict(list)
    for level in levels[1:]:
        for p in level:
            children_by_parent[p.parent_module_id].append(p)

    def build(placements, ancestors):
        nodes = []
        for p in placements:
            if p.kind == 'assessment' and not show_assessments:
                continue
            obj = objects[p.kind].get(p.target_id)
            if obj is None or (active_only and not obj.is_active):
                continue
            node = {'placement': p, 'kind': p.kind, 'obj': obj, 'children': []}
            if p.kind == 'module' and p.module_id not in ancestors:
                node['children'] = build(children_by_parent.get(p.module_id, []), ancestors | {p.module_id})
            nodes.append(node)
        return nodes

    return build(levels[0] if levels else [], {module.pk} if module is not None else set())


def lecture_ids(nodes):
    """Ids of every lecture in a load_tree() result (any depth)."""
    out = set()
    for node in nodes:
        if node['kind'] == 'lecture':
            out.add(node['obj'].pk)
        out |= lecture_ids(node['children'])
    return out


def assessment_ids(nodes):
    """Ids of every assessment (quiz or exam) in a load_tree() result (any depth)."""
    out = set()
    for node in nodes:
        if node['kind'] == 'assessment':
            out.add(node['obj'].pk)
        out |= assessment_ids(node['children'])
    return out


def count_kind(nodes, kind):
    total = 0
    for node in nodes:
        if node['kind'] == kind:
            total += 1
        total += count_kind(node['children'], kind)
    return total


# ── Integrity helpers ───────────────────────────────────────────────────────

def _container_kwargs(course_id=None, parent_module_id=None):
    if bool(course_id) == bool(parent_module_id):
        raise ValidationError({'container': 'حدد كورس أو وحدة كحاوية (واحدة فقط).'})
    return {'course_id': course_id} if course_id else {'parent_module_id': parent_module_id}


def assert_no_cycle(parent_module_id, child_module_id):
    if not parent_module_id or not child_module_id:
        return
    if int(parent_module_id) == int(child_module_id) or int(parent_module_id) in module_descendant_ids(
            int(child_module_id)):
        raise ValidationError({'container': 'لا يمكن وضع وحدة داخل نفسها أو داخل إحدى وحداتها الفرعية.'})


def assert_not_duplicate(container, kind, target_id, exclude_pk=None):
    qs = ContentPlacement.objects.filter(**container, **{f'{kind}_id': target_id})
    if exclude_pk:
        qs = qs.exclude(pk=exclude_pk)
    if qs.exists():
        raise ValidationError({'target': 'هذا العنصر موجود بالفعل في نفس المكان.'})


def _next_order(container):
    current = ContentPlacement.objects.filter(**container).aggregate(m=Max('order'))['m']
    return 0 if current is None else current + 10


def _lock_container(container):
    """Serialize concurrent structural edits on one container (PostgreSQL row locks)."""
    if 'course_id' in container:
        Course.objects.select_for_update().filter(pk=container['course_id']).first()
    else:
        CourseModule.objects.select_for_update().filter(pk=container['parent_module_id']).first()


# ── Operations ──────────────────────────────────────────────────────────────

@transaction.atomic
def add_existing(*, kind, target_id, course_id=None, parent_module_id=None, order=None, user=None):
    """Reference (shared reuse): place an existing library entity in a container."""
    if kind not in KIND_MODELS:
        raise ValidationError({'kind': 'نوع غير مدعوم.'})
    if not KIND_MODELS[kind].objects.filter(pk=target_id).exists():
        raise ValidationError({'target': 'العنصر غير موجود.'})
    container = _container_kwargs(course_id, parent_module_id)
    if parent_module_id and not CourseModule.objects.filter(pk=parent_module_id).exists():
        raise ValidationError({'container': 'الوحدة غير موجودة.'})
    if course_id and not Course.objects.filter(pk=course_id).exists():
        raise ValidationError({'container': 'الكورس غير موجود.'})
    _lock_container(container)
    if kind == 'module':
        assert_no_cycle(parent_module_id, target_id)
    assert_not_duplicate(container, kind, target_id)
    return ContentPlacement.objects.create(
        **container, **{f'{kind}_id': target_id},
        order=_next_order(container) if order is None else order, created_by=user,
    )


@transaction.atomic
def move(placement, *, course_id=None, parent_module_id=None, order=None):
    """Move a placement to another container (course root or module), possibly in another course."""
    placement = ContentPlacement.objects.select_for_update().get(pk=placement.pk)
    container = _container_kwargs(course_id, parent_module_id)
    _lock_container(container)
    if placement.kind == 'module':
        assert_no_cycle(parent_module_id, placement.module_id)
    assert_not_duplicate(container, placement.kind, placement.target_id, exclude_pk=placement.pk)
    placement.course_id = container.get('course_id')
    placement.parent_module_id = container.get('parent_module_id')
    placement.order = _next_order(container) if order is None else order
    placement.save(update_fields=['course', 'parent_module', 'order'])
    return placement


@transaction.atomic
def reorder(*, ordered_ids, course_id=None, parent_module_id=None):
    """Set sibling order. `ordered_ids` must list exactly the container's placements."""
    container = _container_kwargs(course_id, parent_module_id)
    _lock_container(container)
    existing = list(ContentPlacement.objects.filter(**container).values_list('id', flat=True))
    ordered_ids = [int(i) for i in ordered_ids]
    if sorted(existing) != sorted(ordered_ids) or len(set(ordered_ids)) != len(ordered_ids):
        raise ValidationError({'ordered_ids': 'يجب إرسال كل عناصر الحاوية مرة واحدة فقط.'})
    for index, pk in enumerate(ordered_ids):
        ContentPlacement.objects.filter(pk=pk).update(order=index * 10)


def remove(placement):
    """Remove a placement only. The library entity is never deleted here."""
    placement.delete()


def references(kind, obj_id):
    """Where is a library entity used? Returns placements and the courses that can reach it."""
    placements = list(ContentPlacement.objects.filter(**{f'{kind}_id': obj_id})
                      .select_related('course', 'parent_module'))
    course_ids = set(Course.objects.values_list('id', flat=True))
    reach = reachable_many(course_ids, active_only=False, include_assessments=True)  # integrity: every placement
    courses = [cid for cid, r in reach.items() if int(obj_id) in r.ids(kind)]
    return placements, sorted(courses)


def usages(kind, obj_id):
    """Every placement of a library entity, with where it shows: [(placement, [course, ...]), ...].

    A placement at a course root shows in that course; a placement inside a unit shows in every course that reaches
    the unit (none when the unit is only in the library). Hidden items, units and courses are included: this is the
    staff view (the "used in" list of the library and the course builder). Course roots first, then by id.
    """
    placements = list(ContentPlacement.objects.filter(**{f'{kind}_id': obj_id})
                      .select_related('course', 'parent_module')
                      .order_by(F('parent_module_id').asc(nulls_first=True), 'id'))
    unit_ids = {p.parent_module_id for p in placements if p.parent_module_id}
    in_courses = defaultdict(list)
    if unit_ids:
        courses = {c.pk: c for c in Course.objects.only('id', 'title', 'is_active')}
        reach = reachable_many(courses, active_only=False, include_assessments=True)
        for cid in sorted(reach):
            for uid in unit_ids & reach[cid].modules:
                in_courses[uid].append(courses[cid])
    return [(p, [p.course] if p.course_id else in_courses.get(p.parent_module_id, [])) for p in placements]


# ── Duplication (independent copy) ─────────────────────────────────────────

def _copy_fields(obj, user, title_suffix):
    """Shallow model copy. File fields keep pointing at the same stored object
    (blobs are immutable; Django never deletes files on row deletion)."""
    obj.pk = None
    obj.id = None
    if title_suffix:
        obj.title = f'{obj.title}{title_suffix}'[:200]
    obj.created_by = user
    if hasattr(obj, 'module_id'):
        obj.module_id = None  # legacy column, not carried over
    if hasattr(obj, 'course_id') and isinstance(obj, CourseModule):
        obj.course_id = None
        obj.parent_id = None
    return obj


@transaction.atomic
def duplicate_entity(kind, obj_id, *, user=None, title_suffix=' (نسخة)'):
    """Independent deep copy.

    * lecture/document → new row (same stored file blob, see _copy_fields)
    * assessment       → new row + new AssessmentQuestion links (marks/order copied).
                         Bank questions are NOT copied: they are shared bank entries by design.
    * module           → new module and recursively duplicated sub-modules and leaves.
                         Nothing inside the copy is shared with the original, except
                         question-bank questions referenced by copied assessments.
    """
    from .models import AssessmentQuestion

    if kind in ('lecture', 'document'):
        copy = _copy_fields(KIND_MODELS[kind].objects.get(pk=obj_id), user, title_suffix)
        copy.save()
        return copy
    if kind == 'assessment':
        original = Assessment.objects.get(pk=obj_id)
        links = list(original.assessment_questions.all())
        copy = _copy_fields(original, user, title_suffix)
        copy.save()
        AssessmentQuestion.objects.bulk_create([
            AssessmentQuestion(assessment=copy, question_id=l.question_id, order=l.order, marks=l.marks)
            for l in links
        ])
        return copy
    if kind == 'module':
        return _duplicate_module(int(obj_id), user, title_suffix, ancestors=set())
    raise ValidationError({'kind': 'نوع غير مدعوم.'})


def _duplicate_module(module_id, user, title_suffix, ancestors):
    original = CourseModule.objects.get(pk=module_id)
    children = list(ContentPlacement.objects.filter(parent_module_id=module_id).order_by('order', 'id'))
    copy = _copy_fields(original, user, title_suffix)
    copy.save()
    for p in children:
        if p.kind == 'module':
            if p.module_id in ancestors | {module_id}:
                continue
            new_child = _duplicate_module(p.module_id, user, '', ancestors | {module_id})
        else:
            new_child = duplicate_entity(p.kind, p.target_id, user=user, title_suffix='')
        ContentPlacement.objects.create(parent_module=copy, **{p.kind: new_child}, order=p.order, created_by=user)
    return copy
