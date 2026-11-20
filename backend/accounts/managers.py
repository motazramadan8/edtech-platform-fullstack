from django.contrib.auth.models import BaseUserManager

from core.phone import normalize_phone


class UserManager(BaseUserManager):
    def create_user(self, phone_number, password=None, **extra_fields):
        if not phone_number:
            raise ValueError('رقم الهاتف مطلوب')
        user = self.model(phone_number=normalize_phone(phone_number), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, phone_number, password=None, **extra_fields):
        extra_fields.setdefault('is_staff', True)
        extra_fields.setdefault('is_superuser', True)
        extra_fields.setdefault('is_active', True)
        extra_fields.setdefault('user_type', 'ADMIN')

        if not extra_fields.get('is_staff'):
            raise ValueError('المشرف يجب أن يكون is_staff=True')
        if not extra_fields.get('is_superuser'):
            raise ValueError('المشرف يجب أن يكون is_superuser=True')

        return self.create_user(phone_number, password, **extra_fields)

    def get_by_natural_key(self, username):
        return self.get(**{self.model.USERNAME_FIELD: normalize_phone(username)})
