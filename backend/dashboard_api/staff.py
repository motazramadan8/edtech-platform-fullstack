"""Staff users, roles (Django Groups) and permissions — everything Django admin offered for staff.

Who can do what
  * Superusers: everything, with lock-out guards (cannot demote/disable/delete themselves,
    and the last active superuser can never be removed).
  * Holders of `accounts.manage_staff` (non-superusers): may manage NON-superuser staff
    other than themselves, and may only grant roles/permissions they hold themselves
    (no privilege escalation). Only superusers create/edit/delete roles.
  * Any staff member may read the staff list, the roles and their own permissions.

Built-in roles (accounts.roles.ROLES) are re-applied on every `migrate`, so they are
read-only here; duplicate one to customise it.
"""
import secrets

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.db.models import Count, Q
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.erasure import delete_account, hold_account, not_erased
from accounts.roles import ROLES
from accounts.security_log import log_event
from core.permissions import NO_ROLE_DENIAL, has_dashboard_access
from core.phone import is_valid_phone, normalize_phone
from project.pagination import OptionalPagination

User = get_user_model()

# Apps whose permissions are meaningful in this product (framework internals are hidden).
MANAGED_APPS = ['courses', 'students', 'payments', 'settings_app', 'tracking', 'media_access', 'accounts']
APP_LABELS = {
    'courses': 'Courses & content', 'students': 'Students', 'payments': 'Orders & licenses',
    'settings_app': 'Settings (lookups)', 'tracking': 'Behavior tracking', 'media_access': 'Protected files',
    'accounts': 'Accounts & staff',
}
HIDDEN_PERMS = {'accounts.add_user', 'accounts.change_user', 'accounts.delete_user', 'accounts.view_user'}


def perm_code(p):
    return f'{p.content_type.app_label}.{p.codename}'


def managed_permissions():
    return (Permission.objects.select_related('content_type')
            .filter(content_type__app_label__in=MANAGED_APPS)
            .order_by('content_type__app_label', 'content_type__model', 'codename'))


def resolve_perms(codes):
    """'app.codename' strings → Permission objects (unknown / hidden codes rejected)."""
    wanted = set(codes or [])
    found = {perm_code(p): p for p in managed_permissions() if perm_code(p) in wanted}
    unknown = wanted - set(found) | (wanted & HIDDEN_PERMS)
    if unknown:
        raise ValidationError({'permissions': [f'صلاحيات غير معروفة: {", ".join(sorted(unknown))}']})
    return list(found.values())


def can_manage_staff(user):
    return has_dashboard_access(user) and (user.is_superuser or user.has_perm('accounts.manage_staff'))


def revoke_sessions(user):
    from students.services import revoke_user_tokens
    revoke_user_tokens(user)


class StaffAccess(BasePermission):
    message = 'إدارة طاقم العمل متاحة لمدير النظام فقط.'

    def has_permission(self, request, view):
        user = request.user
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        if getattr(view, 'action', None) == 'me':
            return True  # everyone with dashboard access may read their own profile/permissions
        if request.method in SAFE_METHODS:
            # Staff list (phones, roles), role definitions and the permission catalogue are for
            # staff managers only — previously any staff user could read them.
            return can_manage_staff(user)
        if getattr(view, 'superuser_only_writes', False):
            return user.is_superuser
        return can_manage_staff(user)


# ── Serializers ─────────────────────────────────────────────────────────────

class StaffUserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, allow_blank=True, trim_whitespace=False)
    roles = serializers.SlugRelatedField(source='groups', many=True, slug_field='name',
                                         queryset=Group.objects.all(), required=False)
    permissions = serializers.ListField(child=serializers.CharField(), required=False, write_only=True)
    direct_permissions = serializers.SerializerMethodField()
    effective_permission_count = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'full_name', 'phone_number', 'user_type', 'is_staff', 'is_superuser', 'is_active',
                  'date_joined', 'last_login', 'password', 'roles', 'permissions', 'direct_permissions',
                  'effective_permission_count']
        read_only_fields = ['id', 'user_type', 'is_staff', 'date_joined', 'last_login']
        extra_kwargs = {'phone_number': {'validators': []}}  # uniqueness checked with a clearer message

    # read helpers
    def get_direct_permissions(self, obj):
        return sorted(perm_code(p) for p in obj.user_permissions.select_related('content_type'))

    def get_effective_permission_count(self, obj):
        return None if obj.is_superuser else len(obj.get_all_permissions())

    # field validation
    def validate_full_name(self, value):
        return (value or '').strip()

    def validate_phone_number(self, value):
        phone = normalize_phone(value)
        if not is_valid_phone(phone):
            raise ValidationError('رقم هاتف غير صالح — يجب أن يبدأ بـ 01 ويتكون من 11 رقمًا.')
        clash = User.objects.filter(phone_number=phone)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        existing = clash.first()
        if existing is not None:
            kind = 'طالب' if existing.user_type == 'STUDENT' else 'ولي أمر' if existing.user_type == 'PARENT' else 'موظف'
            raise ValidationError(f'هذا الرقم مستخدم بالفعل لحساب {kind}.')
        return phone

    def validate_password(self, value):
        if value:
            validate_password(value, user=self.instance)
        elif self.instance is None:
            raise ValidationError('يرجى إدخال كلمة مرور (8 أحرف على الأقل).')
        return value

    def validate(self, attrs):
        request = self.context['request']
        actor, target = request.user, self.instance
        if 'permissions' in attrs:
            attrs['permissions'] = resolve_perms(attrs['permissions'])

        if not actor.is_superuser:
            if 'is_superuser' in attrs and attrs['is_superuser'] != (target.is_superuser if target else False):
                raise PermissionDenied('منح صلاحية مدير النظام متاح لمدير النظام فقط.')
            if target is not None and (target.is_superuser or target.pk == actor.pk):
                raise PermissionDenied('لا يمكنك تعديل هذا الحساب.')
            # No escalation: only grant what you hold yourself.
            mine = actor.get_all_permissions()
            granted = {perm_code(p) for p in attrs.get('permissions', [])}
            for g in attrs.get('groups', []):
                granted |= {perm_code(p) for p in g.permissions.select_related('content_type')}
            beyond = granted - mine
            if beyond:
                raise PermissionDenied(f'لا يمكنك منح صلاحيات لا تملكها: {", ".join(sorted(beyond)[:5])}')

        if target is not None and target.pk == actor.pk:
            if attrs.get('is_superuser') is False and target.is_superuser:
                raise ValidationError({'is_superuser': 'لا يمكنك إزالة صلاحية مدير النظام عن نفسك.'})
            if attrs.get('is_active') is False:
                raise ValidationError({'is_active': 'لا يمكنك تعطيل حسابك.'})

        if target is not None and target.is_superuser and (
                attrs.get('is_superuser') is False or attrs.get('is_active') is False):
            others = User.objects.filter(is_superuser=True, is_active=True, is_staff=True).exclude(pk=target.pk)
            if not others.exists():
                raise ValidationError({'is_superuser': 'لا يمكن إزالة آخر مدير نظام نشط.'})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        password = validated_data.pop('password', None) or secrets.token_urlsafe(24)
        groups = validated_data.pop('groups', [])
        perms = validated_data.pop('permissions', [])
        user = User(user_type='ADMIN', is_staff=True, **validated_data)
        user.set_password(password)
        user.save()
        user.groups.set(groups)
        user.user_permissions.set(perms)
        return user

    @transaction.atomic
    def update(self, instance, validated_data):
        hold_account(instance.pk)   # the whole row is saved below: never over an erasure
        password = validated_data.pop('password', None)
        groups = validated_data.pop('groups', None)
        perms = validated_data.pop('permissions', None)
        was_active, was_super = instance.is_active, instance.is_superuser
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()
        if groups is not None:
            instance.groups.set(groups)
        if perms is not None:
            instance.user_permissions.set(perms)
        # Sign the user out everywhere when access is reduced or credentials change.
        if password or (was_active and not instance.is_active) or (was_super and not instance.is_superuser):
            revoke_sessions(instance)
        return instance


class RoleSerializer(serializers.ModelSerializer):
    # write-only here; the read value ('app.codename' list) is added in to_representation
    permissions = serializers.ListField(child=serializers.CharField(), required=False, write_only=True)
    is_builtin = serializers.SerializerMethodField()
    user_count = serializers.SerializerMethodField()
    users = serializers.SerializerMethodField()

    class Meta:
        model = Group
        fields = ['id', 'name', 'permissions', 'is_builtin', 'user_count', 'users']

    def get_user_count(self, obj):
        count = getattr(obj, 'user_count', None)
        return count if isinstance(count, int) else obj.user_set.count()

    def get_is_builtin(self, obj):
        return obj.name in ROLES

    def get_users(self, obj):
        return [{'id': u.pk, 'phone_number': u.phone_number, 'full_name': u.full_name}
                for u in obj.user_set.filter(is_staff=True).order_by('phone_number')]

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data['permissions'] = sorted(perm_code(p) for p in obj.permissions.select_related('content_type'))
        return data

    def validate_name(self, value):
        name = (value or '').strip()
        if not name:
            raise ValidationError('يرجى إدخال اسم الدور.')
        if name in ROLES and (self.instance is None or self.instance.name != name):
            raise ValidationError('هذا الاسم محجوز لدور أساسي.')
        clash = Group.objects.filter(name__iexact=name)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise ValidationError('يوجد دور بهذا الاسم بالفعل.')
        return name

    def validate(self, attrs):
        if self.instance is not None and self.instance.name in ROLES:
            raise ValidationError('الأدوار الأساسية تُدار من الكود ويُعاد ضبطها مع كل تحديث. انسخ الدور لتخصيصه.')
        if 'permissions' in attrs:
            attrs['permissions'] = resolve_perms(attrs['permissions'])
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        perms = validated_data.pop('permissions', [])
        group = Group.objects.create(**validated_data)
        group.permissions.set(perms)
        return group

    @transaction.atomic
    def update(self, instance, validated_data):
        perms = validated_data.pop('permissions', None)
        instance.name = validated_data.get('name', instance.name)
        instance.save()
        if perms is not None:
            instance.permissions.set(perms)
        return instance


# ── Views ───────────────────────────────────────────────────────────────────

class StaffUserViewSet(viewsets.ModelViewSet):
    permission_classes = [StaffAccess]
    serializer_class = StaffUserSerializer
    pagination_class = OptionalPagination  # ?page=N pages; without it the full list

    def get_queryset(self):
        qs = (User.objects.filter(not_erased(), is_staff=True)
              .prefetch_related('groups', 'user_permissions__content_type').order_by('-date_joined', '-id'))
        term = self.request.query_params.get('search', '').strip()
        if term and self.action == 'list':
            qs = qs.filter(Q(phone_number__icontains=normalize_phone(term) or term) | Q(full_name__icontains=term)
                           | Q(groups__name__icontains=term)).distinct()
        return qs

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        if isinstance(response.data, dict):  # paginated: add the header stat the table can no longer derive
            response.data['superusers'] = User.objects.filter(is_staff=True, is_superuser=True).count()
        return response

    def perform_create(self, serializer):
        user = serializer.save()
        log_event('staff_created', self.request, user=user, by=self.request.user.pk)

    def perform_update(self, serializer):
        user = serializer.save()
        log_event('staff_updated', self.request, user=user, by=self.request.user.pk,
                  fields=','.join(sorted(k for k in serializer.validated_data if k != 'password')) +
                  (',password' if serializer.validated_data.get('password') else ''))

    def perform_destroy(self, instance):
        actor = self.request.user
        if instance.pk == actor.pk:
            raise ValidationError({'detail': 'لا يمكنك حذف حسابك.'})
        if not actor.is_superuser and instance.is_superuser:
            raise PermissionDenied('لا يمكنك حذف مدير نظام.')
        if instance.is_superuser and not User.objects.filter(
                is_superuser=True, is_active=True, is_staff=True).exclude(pk=instance.pk).exists():
            raise ValidationError({'detail': 'لا يمكن حذف آخر مدير نظام نشط.'})
        with transaction.atomic():
            log_event('staff_deleted', self.request, user=instance, by=actor.pk)
            delete_account(instance, by=actor, request=self.request, source='staff_app')

    @action(detail=True, methods=['post'])
    def logout(self, request, pk=None):
        """Sign this staff member out of every device (revokes refresh tokens)."""
        target = self.get_object()
        if not request.user.is_superuser and (target.is_superuser or target.pk == request.user.pk):
            raise PermissionDenied
        revoke_sessions(target)
        log_event('staff_sessions_revoked', request, user=target, by=request.user.pk)
        return Response({'detail': 'تم تسجيل خروج المستخدم من جميع الأجهزة.'})

    @action(detail=False, methods=['get'])
    def me(self, request):
        user = request.user
        return Response({
            'id': user.pk, 'full_name': user.full_name, 'is_superuser': user.is_superuser,
            'can_manage_staff': can_manage_staff(user),
            'roles': list(user.groups.values_list('name', flat=True)),
            'permissions': sorted(user.get_all_permissions()) if not user.is_superuser else ['*'],
        })

    @action(detail=False, methods=['get'])
    def roles(self, request):  # kept for older clients
        return Response([{'name': g.name} for g in Group.objects.order_by('name')])


class RoleViewSet(viewsets.ModelViewSet):
    permission_classes = [StaffAccess]
    superuser_only_writes = True
    serializer_class = RoleSerializer
    pagination_class = OptionalPagination  # ?page=N pages; without it the full list

    def get_queryset(self):
        return Group.objects.annotate(user_count=Count('user', distinct=True)).order_by('name')

    def perform_destroy(self, instance):
        if instance.name in ROLES:
            raise ValidationError({'detail': 'لا يمكن حذف دور أساسي.'})
        log_event('role_deleted', self.request, by=self.request.user.pk, role=instance.name)
        instance.delete()

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        source = self.get_object()
        base = f'{source.name} (copy)'
        name, n = base, 2
        while Group.objects.filter(name__iexact=name).exists():
            name, n = f'{base} {n}', n + 1
        group = Group.objects.create(name=name)
        group.permissions.set(source.permissions.all())
        return Response(self.get_serializer(group).data, status=status.HTTP_201_CREATED)


class PermissionCatalogView(APIView):
    """All assignable permissions, grouped by app → model, for the permission matrix UI."""
    permission_classes = [StaffAccess]

    def get(self, request):
        apps = {}
        for p in managed_permissions():
            code = perm_code(p)
            if code in HIDDEN_PERMS:
                continue
            ct = p.content_type
            model_cls = ct.model_class()
            app = apps.setdefault(ct.app_label, {'app': ct.app_label, 'label': APP_LABELS.get(ct.app_label, ct.app_label),
                                                 'models': {}})
            model = app['models'].setdefault(ct.model, {
                'model': ct.model,
                'label': str(model_cls._meta.verbose_name_plural) if model_cls else ct.model,
                'label_en': (model_cls._meta.model_name if model_cls else ct.model).replace('_', ' '),
                'permissions': [],
            })
            action_ = p.codename.split('_', 1)[0]
            standard = action_ in ('view', 'add', 'change', 'delete') and p.codename == f'{action_}_{ct.model}'
            model['permissions'].append({'code': code, 'action': action_ if standard else 'custom', 'name': p.name})
        out = []
        for app_label in MANAGED_APPS:
            if app_label in apps:
                a = apps[app_label]
                a['models'] = [m for m in a['models'].values() if m['permissions']]
                out.append(a)
        return Response(out)
