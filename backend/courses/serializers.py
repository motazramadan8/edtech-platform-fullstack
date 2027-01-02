"""Student-facing serializers.

Answer keys (`is_correct`) are NEVER serialized here. Private files are only
exposed as short-lived signed URLs, generated after the view has authorized
access. Response shapes of the pre-library API are preserved (extra fields added).
"""
from django.utils.crypto import salted_hmac
from rest_framework import serializers

from media_access.signing import public_url, signed_url, video_url
from .models import Assessment, Course, CourseModule, Document, Lecture
from .question_types import TYPE_RULES, normalize_question_type
from .question_types import speaking_enabled as is_speaking_on


def _request(ctx):
    return ctx.get('request')


def upload_version(lecture, streaming):
    """Changes when the uploaded video does, never with a new signature: the player tells a replaced video from a
    renewed address by it. A keyed hash, so it says nothing about the file's name or place."""
    name = lecture.hls_dir if streaming else (lecture.video_file.name if lecture.video_file else '')
    return salted_hmac('courses.upload_version', name).hexdigest()[:16] if name else ''


# ── Leaves ──────────────────────────────────────────────────────────────────

class StudentQuestionChoiceSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    text = serializers.CharField()
    order = serializers.IntegerField()


def serialize_student_question(link, request):
    q = link.question
    qtype = normalize_question_type(q.question_type)
    rules = TYPE_RULES.get(qtype, {})
    data = {
        'id': q.id,
        'question_type': qtype,
        'text': q.text,
        'image': signed_url(q.image, request),
        'image_alt': q.image_alt if q.image else '',
        'order': link.order,
        'marks': f'{link.marks:.2f}',
        'max_selections': q.max_selections if qtype == 'MULTI_SELECT' else (1 if rules.get('max_selected') == 1
                                                                            else None),
        'expected_time_seconds': q.expected_time_seconds,
        'choices': StudentQuestionChoiceSerializer(q.choices.all(), many=True).data if rules.get('uses_choices')
        else [],
    }
    if qtype == 'SPEAKING' and hasattr(q, 'speaking_config'):   # only offered while `ai_speaking` is on (get_questions)
        from speaking.services import question_student_payload
        data['speaking'] = question_student_payload(q, link.assessment_id, getattr(request, 'user', None), request)
    return data


class AssessmentListSerializer(serializers.ModelSerializer):
    question_count = serializers.SerializerMethodField()
    total_marks = serializers.SerializerMethodField()
    order = serializers.SerializerMethodField()

    class Meta:
        model = Assessment
        fields = ('id', 'title', 'description', 'assessment_type', 'time_limit', 'order', 'question_count',
                  'total_marks', 'closes_at', 'max_attempts', 'pass_mark_pct')

    def get_question_count(self, obj):
        cached = getattr(obj, '_question_count', None)
        return cached if cached is not None else obj.assessment_questions.count()

    def get_total_marks(self, obj):
        cached = getattr(obj, '_total_marks', None)
        if cached is None and not hasattr(obj, '_question_count'):
            from django.db.models import Sum
            cached = obj.assessment_questions.aggregate(s=Sum('marks'))['s']
        from .grading import fmt
        return fmt(cached)

    def get_order(self, obj):
        return self.context.get('orders', {}).get(('assessment', obj.pk), 0)


class StudentAssessmentSerializer(AssessmentListSerializer):
    """Assessment with questions for taking it. No answer keys."""
    questions = serializers.SerializerMethodField()   # a timed exam: empty until its sitting runs (grading.questions_open)
    has_speaking = serializers.SerializerMethodField()
    availability = serializers.SerializerMethodField()
    last_attempt = serializers.SerializerMethodField()

    class Meta(AssessmentListSerializer.Meta):
        fields = AssessmentListSerializer.Meta.fields + ('questions', 'has_speaking', 'reveal_answers', 'availability', 'last_attempt')

    def get_availability(self, obj):
        """This student's view of the rules in this course (courses.assessment_rules); None without a course."""
        request, course_id = self.context.get('request'), self.context.get('course_id')
        if request is None or course_id is None or not request.user.is_authenticated:
            return None
        from .assessment_rules import availability
        from .models import Course
        return availability(request.user, obj, Course(pk=int(course_id)))

    def get_last_attempt(self, obj):
        """This student's most recent submitted attempt in this course (null if none): what the start screen shows
        when they come back to a finished exam. The grade follows the teacher's review when there is one."""
        request, course_id = self.context.get('request'), self.context.get('course_id')
        if request is None or course_id is None or not request.user.is_authenticated:
            return None
        from .assessment_rules import passed
        from .grading import family_attempt_summary, fmt
        from .models import AssessmentAttempt
        attempt = (AssessmentAttempt.objects.filter(user=request.user, assessment=obj, course_id=int(course_id))
                   .select_related('assessment', 'course', 'reviewed_by').order_by('-submitted_at', '-id').first())
        if attempt is None:
            return None
        row = family_attempt_summary(attempt)
        return {'id': attempt.pk, 'submitted_at': row['submitted_at'], 'grade_pct': row['grade_pct'],
                'marks_awarded': row['marks_awarded'], 'total_marks': row['total_marks'],
                'gradable_marks': fmt(attempt.gradable_marks) if attempt.gradable_marks is not None else None,
                'review_status': row['review_status'], 'pending_count': row['pending_count'],
                'passed': passed(obj, row['grade_pct'])}

    def _links(self, obj):
        """The questions a student gets, as links (read once per exam)."""
        cached = self.__dict__.setdefault('_visible_links', {})
        if obj.pk not in cached:
            cached[obj.pk] = self._read_links(obj)
        return cached[obj.pk]

    def get_question_count(self, obj):
        return len(self._links(obj))

    def get_has_speaking(self, obj):
        return any(link.question.question_type == 'SPEAKING' for link in self._links(obj))

    def get_questions(self, obj):
        request, course_id = self.context.get('request'), self.context.get('course_id')
        from .grading import questions_open
        from .models import Course
        if obj.time_limit and (request is None or not questions_open(
                request.user, obj, Course(pk=int(course_id)) if course_id is not None else None)):
            return []
        return [serialize_student_question(link, _request(self.context)) for link in self._links(obj)]

    @staticmethod
    def _read_links(obj):
        links = (obj.assessment_questions.select_related('question')
                 .prefetch_related('question__choices').filter(question__is_active=True))
        if is_speaking_on():
            links = links.select_related('question__speaking_config')
        else:   # a SPEAKING question is invisible while its feature is off
            links = links.exclude(question__question_type='SPEAKING')
        return list(links)


class LectureSerializer(serializers.ModelSerializer):
    video_file = serializers.SerializerMethodField()
    video_url = serializers.SerializerMethodField()
    video = serializers.SerializerMethodField()
    thumbnail = serializers.SerializerMethodField()
    order = serializers.SerializerMethodField()

    class Meta:
        model = Lecture
        fields = ('id', 'title', 'description', 'thumbnail', 'video', 'video_url', 'video_file', 'duration',
                  'duration_seconds', 'order')

    def _content_allowed(self):
        return self.context.get('include_content', True)

    def _streaming(self, obj):
        return obj.video_source == 'UPLOAD' and obj.hls_status == 'READY' and bool(obj.hls_dir)

    def get_video_file(self, obj):
        # Once the encrypted stream exists the original file is never handed out (no download link).
        if not self._content_allowed() or obj.video_source != 'UPLOAD' or self._streaming(obj):
            return None
        return video_url(obj.video_file, _request(self.context))

    def get_video_url(self, obj):
        if not self._content_allowed() or obj.video_source != 'EXTERNAL':
            return ''
        return obj.video_url

    def get_video(self, obj):
        if not self._content_allowed():
            return {'source': obj.video_source, 'provider': obj.video_provider, 'external_id': '', 'url': None}
        url = self.get_video_file(obj) if obj.video_source == 'UPLOAD' else (obj.video_url or None)
        hls_url = None
        if self._streaming(obj) and self.context.get('course_id'):
            from .hls import playback_url
            hls_url = playback_url(obj, _request(self.context), self.context['course_id'])
        version = upload_version(obj, hls_url is not None) if obj.video_source == 'UPLOAD' else ''
        return {'source': obj.video_source, 'provider': obj.video_provider, 'version': version,
                'external_id': obj.external_video_id if obj.video_source == 'EXTERNAL' else '', 'url': url,
                'hls': hls_url, 'qualities': sorted(obj.hls_renditions or []) if hls_url else [],
                # PROCESSING while the stream is being prepared (the original plays meanwhile)
                'stream_status': obj.hls_status if obj.video_source == 'UPLOAD' else 'NONE'}

    def get_thumbnail(self, obj):
        return public_url(obj.thumbnail, _request(self.context))

    def get_order(self, obj):
        return self.context.get('orders', {}).get(('lecture', obj.pk), 0)


class DocumentSerializer(serializers.ModelSerializer):
    file = serializers.SerializerMethodField()
    order = serializers.SerializerMethodField()

    class Meta:
        model = Document
        fields = ('id', 'title', 'description', 'file', 'file_size', 'content_type', 'order')

    def get_file(self, obj):
        if not self.context.get('include_content', True):
            return None
        return signed_url(obj.file, _request(self.context))

    def get_order(self, obj):
        return self.context.get('orders', {}).get(('document', obj.pk), 0)


# ── Tree ────────────────────────────────────────────────────────────────────

def serialize_node(node, ctx):
    """Generic ordered node (new API): {placement_id, kind, order, item:{...}, children:[...]}"""
    kind, obj, p = node['kind'], node['obj'], node['placement']
    locked = (ctx.get('locks') or {}).get((kind, obj.pk))
    if locked is not None:   # exam lock (courses/locks.py): the item is listed, its content is not sent
        ctx = dict(ctx, include_content=False)
    if kind == 'module':
        item = {'id': obj.id, 'title': obj.title, 'description': obj.description,
                'image': public_url(obj.image, _request(ctx))}
    elif kind == 'lecture':
        item = LectureSerializer(obj, context=ctx).data
    elif kind == 'document':
        item = DocumentSerializer(obj, context=ctx).data
    else:
        item = AssessmentListSerializer(obj, context=ctx).data
    out = {
        'placement_id': p.pk, 'kind': kind, 'order': p.order, 'item': item,
        'children': [serialize_node(child, ctx) for child in node['children']],
    }
    if locked is not None:
        out['locked'] = locked   # {assessment_id, title, min_score_pct}: the exam to finish first
    return out


def _no_content(ctx, kind, obj):
    """`ctx`, without content URLs when the item is locked by an exam (courses/locks.py)."""
    return dict(ctx, include_content=False) if (kind, obj.pk) in (ctx.get('locks') or {}) else ctx


def serialize_legacy_module(node, ctx):
    """Legacy module shape (lectures/documents/assessments/children lists) + ordered `items`."""
    obj = node['obj']
    child_ctx = dict(ctx, orders={(c['kind'], c['obj'].pk): c['placement'].order for c in node['children']})
    lectures = [c['obj'] for c in node['children'] if c['kind'] == 'lecture']
    documents = [c['obj'] for c in node['children'] if c['kind'] == 'document']
    assessments = [c['obj'] for c in node['children'] if c['kind'] == 'assessment']
    modules = [c for c in node['children'] if c['kind'] == 'module']
    return {
        'id': obj.id,
        'title': obj.title,
        'description': obj.description,
        'image': public_url(obj.image, _request(ctx)),
        'order': node['placement'].order,
        'lecture_count': len(lectures),
        'document_count': len(documents),
        'assessment_count': len(assessments),
        'lectures': [LectureSerializer(l, context=_no_content(child_ctx, 'lecture', l)).data for l in lectures],
        'documents': [DocumentSerializer(d, context=_no_content(child_ctx, 'document', d)).data for d in documents],
        'assessments': AssessmentListSerializer(assessments, many=True, context=child_ctx).data,
        'children': [serialize_legacy_module(m, ctx) for m in modules],
        'items': [serialize_node(c, ctx) for c in node['children']],
    }


# ── Courses ─────────────────────────────────────────────────────────────────

class CourseAccessMixin(serializers.Serializer):
    """Pricing / access flags. Values are precomputed by the view (no per-row queries)."""
    is_free = serializers.BooleanField(read_only=True)
    has_access = serializers.SerializerMethodField()
    is_enrolled = serializers.SerializerMethodField()
    in_cart = serializers.SerializerMethodField()
    access_expires_at = serializers.SerializerMethodField()
    access_expired = serializers.SerializerMethodField()
    access_limit = serializers.SerializerMethodField()

    def _flags(self):
        return self.context.get('flags', {})

    def get_has_access(self, obj):
        flags = self._flags()
        if 'is_staff' in flags:
            return flags['is_staff'] or obj.is_free or obj.pk in flags['enrolled']
        from payments.access import has_course_access
        return has_course_access(getattr(_request(self.context), 'user', None), obj)

    def get_is_enrolled(self, obj):
        return obj.pk in self._flags().get('enrolled', set())

    def get_in_cart(self, obj):
        return obj.pk in self._flags().get('cart', set())

    def get_access_expires_at(self, obj):
        """When this student's access ends (null: lifetime, or no enrollment)."""
        return self._flags().get('expiry', {}).get(obj.pk)

    def get_access_limit(self, obj):
        """The course's time limit for the purchase panel (null = lifetime, or the flag is off): {days, until}."""
        if not obj.has_access_limit:
            return None
        return {'days': obj.access_days, 'until': obj.access_until.isoformat() if obj.access_until else None}

    def get_access_expired(self, obj):
        """Their access ended (data stays; buying again renews it at the current price)."""
        flags = self._flags()
        return obj.pk in flags.get('expiry', {}) and obj.pk not in flags.get('enrolled', set()) and not obj.is_free

    def get_fields(self):
        # `in_cart` is online-sales data: left out while that module is OFF (all-modules-behind-flags.md §8.1 row 3;
        # the course itself, its price and access flags are core).
        fields = super().get_fields()
        from core.feature_entitlements import is_feature_enabled
        if not is_feature_enabled('online_sales'):
            fields.pop('in_cart', None)
        return fields


class CourseBaseSerializer(CourseAccessMixin, serializers.ModelSerializer):
    thumbnail = serializers.SerializerMethodField()
    education_systems = serializers.SerializerMethodField()
    audiences = serializers.SerializerMethodField()
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)
    module_count = serializers.SerializerMethodField()
    top_module_count = serializers.SerializerMethodField()
    lecture_count = serializers.SerializerMethodField()
    modules_preview = serializers.SerializerMethodField()

    class Meta:
        model = Course
        fields = (
            'id', 'title', 'description', 'thumbnail',
            'price', 'is_free', 'has_access', 'is_enrolled', 'in_cart', 'access_expires_at', 'access_expired', 'access_limit',
            'is_for_all_systems', 'education_systems', 'audiences', 'english_level', 'english_level_name',
            'order', 'module_count', 'top_module_count', 'lecture_count', 'modules_preview', 'created_at',
        )

    def get_thumbnail(self, obj):
        return public_url(obj.thumbnail, _request(self.context))

    def _audiences(self, obj):
        return list(obj.audiences.all())

    def get_audiences(self, obj):
        return [{'education_system': a.education_system_id, 'education_system_name': a.education_system.name_ar,
                 'academic_grade': a.academic_grade} for a in self._audiences(obj)]

    def get_education_systems(self, obj):
        seen = {}
        for a in self._audiences(obj):
            es = a.education_system
            seen[es.id] = {'id': es.id, 'name_ar': es.name_ar, 'name_en': es.name_en}
        return list(seen.values())

    def _reach(self, obj):
        return self.context.get('reach', {}).get(obj.pk)

    def get_module_count(self, obj):
        reach = self._reach(obj)
        return len(reach.modules) if reach else 0

    def get_lecture_count(self, obj):
        reach = self._reach(obj)
        return len(reach.lectures) if reach else 0

    def _root_modules(self, obj):
        return self.context.get('root_modules', {}).get(obj.pk, [])

    def get_top_module_count(self, obj):
        return len(self._root_modules(obj))

    def get_modules_preview(self, obj):
        return [{'id': m.id, 'title': m.title} for m in self._root_modules(obj)[:5]]


class CourseListSerializer(CourseBaseSerializer):
    pass


class CourseSerializer(CourseBaseSerializer):
    modules = serializers.SerializerMethodField()

    class Meta(CourseBaseSerializer.Meta):
        fields = CourseBaseSerializer.Meta.fields + ('modules',)

    def get_modules(self, obj):
        """Legacy summary list of top-level modules."""
        out = []
        for node in self.context.get('tree', []):
            if node['kind'] != 'module':
                continue
            kids = node['children']
            out.append({
                'id': node['obj'].id, 'title': node['obj'].title, 'description': node['obj'].description,
                'image': public_url(node['obj'].image, _request(self.context)), 'order': node['placement'].order,
                'lecture_count': sum(1 for c in kids if c['kind'] == 'lecture'),
                'document_count': sum(1 for c in kids if c['kind'] == 'document'),
                'assessment_count': sum(1 for c in kids if c['kind'] == 'assessment'),
            })
        return out


class CourseModuleSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = CourseModule
        fields = ('id', 'title', 'description')
