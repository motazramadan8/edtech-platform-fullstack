from django.contrib.auth.backends import ModelBackend

from core.phone import normalize_phone


class PhoneBackend(ModelBackend):
    """Authenticate by normalized phone number.

    Business requirement: auto-created PARENT accounts use their phone number as
    password. For PARENT users only, the supplied password is also normalized so
    "+20 10 ..." or Arabic-Indic digits are accepted. All other users' passwords
    are compared verbatim.
    """

    def authenticate(self, request, username=None, password=None, **kwargs):
        from django.contrib.auth import get_user_model
        User = get_user_model()
        if username is None:
            username = kwargs.get(User.USERNAME_FIELD)
        if username is None or password is None:
            return None
        phone = normalize_phone(username)
        try:
            user = User._default_manager.get(phone_number=phone)
        except User.DoesNotExist:
            User().set_password(password)  # equalize timing (account enumeration)
            return None
        if not self.user_can_authenticate(user):
            return None
        if user.check_password(password):
            return user
        if user.user_type == 'PARENT' and user.check_password(normalize_phone(password)):
            return user
        return None
