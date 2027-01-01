"""Deleting in Django admin (one object, or the bulk action) goes through accounts/erasure.py."""
from collections import Counter

from django.db import connection, transaction

from .erasure import AccountErased, delete_account, hold_account, holds_rows
from .models import User


class HoldAccountMixin:
    """A form of an account, or of a row of its own, is saved whole. The account is locked before the object is read, so a form
    saved while the account is being erased never writes the person back (accounts.erasure.hold_account)."""

    @staticmethod
    def _account(obj):
        return obj if isinstance(obj, User) else obj.user

    def get_object(self, request, object_id, from_field=None):
        obj = super().get_object(request, object_id, from_field)
        if obj is None or request.method != 'POST' or not connection.in_atomic_block:
            return obj
        try:
            hold_account(self._account(obj).pk)
        except AccountErased:
            pass   # read again below: a person's row is not found any more, an order stays and names nobody
        return super().get_object(request, object_id, from_field)


class EraseOnDeleteMixin(HoldAccountMixin):
    """For the admin of accounts and of student profiles: deleting a student's profile deletes the student's account. The
    profile of a staff account is only a profile: it goes alone, as before."""
    delete_confirmation_template = 'accounts/erase_confirmation.html'
    delete_selected_confirmation_template = 'accounts/erase_selected_confirmation.html'

    def _may_erase(self, request, obj):
        """Whoever may not delete the account on its own page may not do it through the profile either."""
        account = self._account(obj)
        if isinstance(obj, User) or account.is_staff:   # the profile of a staff account is deleted alone
            return True
        return self.admin_site.get_model_admin(User).has_delete_permission(request, account)

    def has_delete_permission(self, request, obj=None):
        return super().has_delete_permission(request, obj) and (obj is None or self._may_erase(request, obj))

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
        if not all(self._may_erase(request, o) for o in people):   # Django refuses the deletion, one or bulk
            perms = {*perms, str(User._meta.verbose_name)}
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
            for obj in sorted(queryset, key=lambda o: self._account(o).pk):   # accounts are locked in one order
                self._delete(request, obj)
