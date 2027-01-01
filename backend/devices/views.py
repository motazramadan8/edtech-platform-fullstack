"""Staff API of the device limit, mounted at /api/dashboard/student-devices/ (404 while `device_limit` is off).

    GET/PUT  settings/                     {limit: 1-5 | null, over_limit: REFUSE | REPLACE}
    GET      <user_id>/                    the student's signed-in devices and number
    PUT      <user_id>/limit/              {limit: 1-5 | null}   null = the academy's number
    POST     <user_id>/devices/<pk>/remove/

The academy's number needs the change permission of the settings tables; a student's devices need what changing that student
needs (students.track_access). A device's id is never sent out.
"""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import student_profile
from accounts.models import User
from accounts.security_log import log_event
from core.feature_entitlements import requires_feature
from core.permissions import StaffPermission
from dashboard_api.academic_views import StudentProfileAccess, _track_of, ensure_student_visible
from students.track_access import can_decide_track, can_view_track

from . import services
from .models import MAX_DEVICES, DeviceLimitSettings, StudentDevice, StudentDeviceLimit

FeatureOn = requires_feature('device_limit')
SETTINGS_TABLES = ('nationality', 'governorate', 'educationsystem', 'contacttimeslot', 'englishlevel', 'notecategory')


class SettingsPermission(StaffPermission):
    def required_permissions(self, request, view):
        verb = 'view' if request.method in ('GET', 'HEAD', 'OPTIONS') else 'change'
        return [f'settings_app.{verb}_{table}' for table in SETTINGS_TABLES]


def _body(request):
    return request.data if isinstance(request.data, dict) else {}


def _limit(data):
    value = data.get('limit')
    if value is not None and (type(value) is not int or not 1 <= value <= MAX_DEVICES):
        raise ValidationError({'limit': f'اختر عددًا من 1 إلى {MAX_DEVICES}.'})
    return value


class SettingsView(APIView):
    permission_classes = [FeatureOn, SettingsPermission]

    @staticmethod
    def payload(row):
        return {'limit': row.limit, 'over_limit': row.over_limit}

    def get(self, request):
        return Response(self.payload(DeviceLimitSettings.current()))

    def put(self, request):
        row, data = DeviceLimitSettings.current(), _body(request)
        before = self.payload(row)
        if 'limit' in data:
            row.limit = _limit(data)
        if 'over_limit' in data:
            if data['over_limit'] not in (DeviceLimitSettings.REFUSE, DeviceLimitSettings.REPLACE):
                raise ValidationError({'over_limit': 'قيمة غير صالحة.'})
            row.over_limit = data['over_limit']
        after = self.payload(row)
        if after != before:
            row.save()
            log_event('device_limit_settings_changed', request, by=request.user.pk, limit=f'{before["limit"]}->{row.limit}',
                      over_limit=f'{before["over_limit"]}->{row.over_limit}')
        return Response(after)


class _Student(APIView):
    permission_classes = [FeatureOn, StudentProfileAccess]

    def student(self, user_id, *, change):
        student = get_object_or_404(User, pk=user_id, user_type='STUDENT', is_staff=False)
        track = _track_of(student_profile(student))
        ensure_student_visible(self.request.user, track)
        if not (can_decide_track if change else can_view_track)(self.request.user, track):
            raise PermissionDenied('ليس لديك صلاحية على أجهزة هذا الطالب.')
        self.track = track
        return student

    def answer(self, student):
        own = StudentDeviceLimit.objects.filter(user=student).values_list('limit', flat=True).first()
        return Response({
            'limit': own, 'academy_limit': DeviceLimitSettings.current().limit,
            'can_change': can_decide_track(self.request.user, self.track),
            'automatic_sign_outs_30d': services.automatic_sign_outs(student),
            'devices': list(services.active_devices(student).order_by('-last_seen', '-pk')
                            .values('id', 'kind', 'first_seen', 'last_seen')),
        })


class StudentDevicesView(_Student):
    def get(self, request, user_id):
        return self.answer(self.student(user_id, change=False))


class StudentLimitView(_Student):
    def put(self, request, user_id):
        student = self.student(user_id, change=True)
        data = _body(request)
        if 'limit' not in data:
            raise ValidationError({'limit': 'هذا الحقل مطلوب.'})
        limit = _limit(data)
        before = StudentDeviceLimit.objects.filter(user=student).values_list('limit', flat=True).first()
        if limit != before:
            StudentDeviceLimit.objects.update_or_create(user=student, defaults={'limit': limit})
            log_event('student_device_limit_changed', request, user=student, by=request.user.pk, limit=f'{before}->{limit}')
        return self.answer(student)


class RemoveDeviceView(_Student):
    def post(self, request, user_id, pk):
        student = self.student(user_id, change=True)
        with transaction.atomic():
            services.lock_student(student.pk)
            device = get_object_or_404(StudentDevice, pk=pk, user=student, removed_at__isnull=True)
            services.sign_out(device, StudentDevice.STAFF, by=request.user, request=request)
        return self.answer(student)
