from django.core.management.base import BaseCommand
from settings_app.models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel


NATIONALITIES = [
    ('مصرية', 'Egyptian'),
    ('سعودية', 'Saudi'),
    ('كويتية', 'Kuwaiti'),
    ('إماراتية', 'Emirati'),
    ('أردنية', 'Jordanian'),
    ('ليبية', 'Libyan'),
    ('سودانية', 'Sudanese'),
    ('سورية', 'Syrian'),
    ('فلسطينية', 'Palestinian'),
    ('عراقية', 'Iraqi'),
    ('يمنية', 'Yemeni'),
    ('لبنانية', 'Lebanese'),
    ('بريطانية', 'British'),
    ('أمريكية', 'American'),
    ('أخرى', 'Other'),
]

GOVERNORATES = [
    ('القاهرة', 'Cairo'),
    ('الجيزة', 'Giza'),
    ('الإسكندرية', 'Alexandria'),
    ('الدقهلية', 'Dakahlia'),
    ('البحر الأحمر', 'Red Sea'),
    ('البحيرة', 'Beheira'),
    ('الفيوم', 'Fayoum'),
    ('الغربية', 'Gharbia'),
    ('الإسماعيلية', 'Ismailia'),
    ('المنوفية', 'Menoufia'),
    ('المنيا', 'Minya'),
    ('القليوبية', 'Qalyubia'),
    ('الوادي الجديد', 'New Valley'),
    ('الشرقية', 'Sharqia'),
    ('جنوب سيناء', 'South Sinai'),
    ('كفر الشيخ', 'Kafr El Sheikh'),
    ('مطروح', 'Matruh'),
    ('الأقصر', 'Luxor'),
    ('الأبيض المتوسط - دمياط', 'Damietta'),
    ('أسوان', 'Aswan'),
    ('أسيوط', 'Asyut'),
    ('بني سويف', 'Beni Suef'),
    ('بورسعيد', 'Port Said'),
    ('سوهاج', 'Sohag'),
    ('شمال سيناء', 'North Sinai'),
    ('السويس', 'Suez'),
    ('قنا', 'Qena'),
]

EDUCATION_SYSTEMS = [
    ('ثانوي عام', 'General Secondary', 0),
    ('بكالوريا', 'Baccalaureate', 1),
    ('أزهري', 'Azhari', 2),
]

CONTACT_TIME_SLOTS = [
    ('من 10 ص إلى 2 ظهرًا', 'From 10 AM to 2 PM', 0),
    ('من 3 ع إلى 8 مساءً', 'From 3 PM to 8 PM', 1),
]

ENGLISH_LEVELS = [
    ('مبتدئ', 'Beginner', 0),
    ('متوسط', 'Intermediate', 1),
    ('فوق المتوسط', 'Upper Intermediate', 2),
    ('متقدم', 'Advanced', 3),
]


class Command(BaseCommand):
    help = 'يملأ قاعدة البيانات بالبيانات الأولية للإعدادات'

    def handle(self, *args, **kwargs):
        self._seed_nationalities()
        self._seed_governorates()
        self._seed_education_systems()
        self._seed_contact_time_slots()
        self._seed_english_levels()
        self.stdout.write(self.style.SUCCESS('تم إضافة جميع البيانات الأولية بنجاح'))

    def _seed_nationalities(self):
        count = 0
        for i, (name_ar, name_en) in enumerate(NATIONALITIES):
            _, created = Nationality.objects.get_or_create(
                name_ar=name_ar,
                defaults={'name_en': name_en, 'order': i}
            )
            if created:
                count += 1
        self.stdout.write(f'  الجنسيات: {count} جديد')

    def _seed_governorates(self):
        count = 0
        for i, (name_ar, name_en) in enumerate(GOVERNORATES):
            _, created = Governorate.objects.get_or_create(
                name_ar=name_ar,
                defaults={'name_en': name_en, 'order': i}
            )
            if created:
                count += 1
        self.stdout.write(f'  المحافظات: {count} جديد')

    def _seed_education_systems(self):
        count = 0
        for name_ar, name_en, order in EDUCATION_SYSTEMS:
            _, created = EducationSystem.objects.get_or_create(
                name_ar=name_ar,
                defaults={'name_en': name_en, 'order': order}
            )
            if created:
                count += 1
        self.stdout.write(f'  الأنظمة التعليمية: {count} جديد')

    def _seed_contact_time_slots(self):
        count = 0
        for label_ar, label_en, order in CONTACT_TIME_SLOTS:
            _, created = ContactTimeSlot.objects.get_or_create(
                label_ar=label_ar,
                defaults={'label_en': label_en, 'order': order}
            )
            if created:
                count += 1
        self.stdout.write(f'  أوقات التواصل: {count} جديد')

    def _seed_english_levels(self):
        count = 0
        for name_ar, name_en, order in ENGLISH_LEVELS:
            _, created = EnglishLevel.objects.get_or_create(
                name_ar=name_ar,
                defaults={'name_en': name_en, 'order': order}
            )
            if created:
                count += 1
        self.stdout.write(f'  مستويات الإنجليزية: {count} جديد')
