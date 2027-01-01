"""Deleting in Django admin (one object, or the bulk action) goes through accounts/erasure.py."""
from collections import Counter

from django.db import transaction

from .erasure import delete_account, holds_rows
from .models import User


class EraseOnDeleteMixin:
    """For the admin of accounts and of student profiles: deleting a student's profile deletes the student's account. The
    profile of a staff account is only a profile: it goes alone, as before."""
    delete_confirmation_template = 'accounts/erase_confirmation.html'
    delete_selected_confirmation_template = 'accounts/erase_selected_confirmation.html'

    @staticmethod
    def _account(obj):
        return obj if isinstance(obj, User) else obj.user

    def get_deleted_objects(self, objs, request):
        """Django would list the cascade and ask for the delete permission on every related model. Nothing cascades for an
        account that is erased in place: the page says what is erased and what stays."""
        def erased_in_place(obj):
            account = self._account(obj)
            return not account.is_staff or (isinstance(obj, User) and holds_rows(account))
        people = [o for o in objs if erased_in_place(o)]
        others = [o for o in objs if o not in people]
        listed, counts, perms, protected = super().get_deleted_objects(others, request) if others else ([], {}, set(), [])
        counts = Counter(counts)
        for obj in people:
            counts[str(obj._meta.verbose_name_plural)] += 1
        return [*(str(o) for o in people), *listed], dict(counts), perms, protected

    def _delete(self, request, obj):
        account = self._account(obj)
        if account.is_staff and not isinstance(obj, User):
            obj.delete()
        else:
            delete_account(account, by=request.user, request=request, source='django_admin')

    def delete_model(self, request, obj):
        with transaction.atomic():
            self._delete(request, obj)

    def delete_queryset(self, request, queryset):
        with transaction.atomic():   # the whole selection or nothing
            for obj in list(queryset):
                self._delete(request, obj)
