from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User


class NormalizePhoneTests(TestCase):
    def test_non_mobile_values_are_left_alone(self):
        from core.phone import normalize_phone
        self.assertEqual(normalize_phone('00000000000'), '00000000000')
        self.assertEqual(normalize_phone('+44 7700 900123'), '+447700900123')
        self.assertEqual(normalize_phone(None), '')

    def test_wrong_password_still_fails(self):
        User.objects.create_user('01055554444', 'secret123', user_type='STUDENT', is_active=True)
        r = APIClient().post('/api/auth/login/', {'phone_number': '+201055554444', 'password': 'nope'},
                             format='json')
        self.assertEqual(r.status_code, 401)


class PhoneVariantLoginTests(TestCase):
    def setUp(self):
        cache.clear()
        User.objects.create_user('01099998888', 'pass12345', user_type='STUDENT', is_active=True)
        User.objects.create_user('01199998888', '01199998888', user_type='PARENT', is_active=True)
        self.c = APIClient()

    def login(self, phone, pw):
        cache.clear()
        return self.c.post('/api/auth/login/', {'phone_number': phone, 'password': pw}, format='json')

    def test_variants(self):
        for ph in ['01099998888', '+201099998888', '00201099998888', '201099998888',
                   '+20 109 999 8888', '1099998888', '+2001099998888', '٠١٠٩٩٩٩٨٨٨٨', '＋201099998888',
                   '\u202a+20 109 999 8888\u202c', '\u2068+201099998888\u2069', '\u200e010-9999-8888',
                   '010\u00a09999\u00a08888', '+20 (0) 109 999 8888']:
            with self.subTest(phone=ph):
                self.assertEqual(self.login(ph, 'pass12345').status_code, 200)

    def test_parent_password_variants(self):
        for ph, pw in [('+201199998888', '01199998888'), ('01199998888', '+201199998888'),
                       ('+201199998888', '+201199998888'), ('1199998888', '1199998888')]:
            with self.subTest(phone=ph, pw=pw):
                self.assertEqual(self.login(ph, pw).status_code, 200)
