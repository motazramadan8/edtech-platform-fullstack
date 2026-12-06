from django.core.management.base import BaseCommand
from django.contrib.auth import get_user_model
from core.dev_seed import add_allow_production_argument, refuse_in_production
from settings_app.models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel
from students.models import GeneralSecondaryStudent, IGStudent, AdultLearner

User = get_user_model()


class Command(BaseCommand):
    help = 'ينشئ بيانات اختبار للطلاب'

    def add_arguments(self, parser):
        add_allow_production_argument(parser)

    def handle(self, *args, **kwargs):
        refuse_in_production(kwargs, 'createtestdata')
        try:
            egyptian = Nationality.objects.get(name_ar='مصرية')
            saudi = Nationality.objects.get(name_ar='سعودية')
            cairo = Governorate.objects.get(name_ar='القاهرة')
            giza = Governorate.objects.get(name_ar='الجيزة')
            alex = Governorate.objects.get(name_ar='الإسكندرية')
            edu_sys = EducationSystem.objects.first()
            slot = ContactTimeSlot.objects.first()
            eng_beginner = EnglishLevel.objects.get(name_ar='مبتدئ')
            eng_intermediate = EnglishLevel.objects.get(name_ar='متوسط')
            eng_advanced = EnglishLevel.objects.get(name_ar='متقدم')
        except Exception as e:
            self.stderr.write(self.style.ERROR(f'تأكد من تشغيل seed_choices أولاً: {e}'))
            return

        self._create_school_students(egyptian, saudi, cairo, giza, edu_sys, slot)
        self._create_ig_students(egyptian, saudi)
        self._create_adult_learners(egyptian, cairo, giza, alex, slot, eng_beginner, eng_intermediate, eng_advanced)
        self.stdout.write(self.style.SUCCESS('تم إنشاء بيانات الاختبار بنجاح'))

    def _make_user(self, phone, user_type, student_type=None):
        user, created = User.objects.get_or_create(
            phone_number=phone,
            defaults={'user_type': user_type, 'student_type': student_type, 'is_active': True}
        )
        if created:
            user.set_password(phone)
            user.save()
        return user

    def _create_school_students(self, egyptian, saudi, cairo, giza, edu_sys, slot):
        students_data = [
            {
                'first_name': 'أحمد', 'second_name': 'محمد', 'third_name': 'علي', 'last_name': 'حسن',
                'age': 17, 'gender': 'M', 'nationality': egyptian,
                'governorate': cairo, 'academic_grade': '3', 'education_system': edu_sys,
                'school_name': 'مدرسة القاهرة الثانوية', 'personal_phone': '01111111111',
                'father_phone': '01111111112', 'mother_phone': '01111111113',
                'guardian_occupation': 'مهندس', 'preferred_contact_day': 'sun',
                'preferred_contact_time': slot,
            },
            {
                'first_name': 'فاطمة', 'second_name': 'أحمد', 'third_name': 'محمود', 'last_name': 'إبراهيم',
                'age': 16, 'gender': 'F', 'nationality': egyptian,
                'governorate': giza, 'academic_grade': '2', 'education_system': edu_sys,
                'school_name': 'مدرسة الجيزة الثانوية', 'personal_phone': '01222222221',
                'father_phone': '01222222222', 'mother_phone': '01222222223',
                'guardian_occupation': 'طبيب', 'preferred_contact_day': 'mon',
                'preferred_contact_time': slot,
            },
            {
                'first_name': 'خالد', 'second_name': 'عبدالله', 'third_name': 'سعيد', 'last_name': 'الأحمد',
                'age': 18, 'gender': 'M', 'nationality': saudi,
                'governorate': cairo, 'academic_grade': '3', 'education_system': edu_sys,
                'school_name': 'المدرسة السعودية بالقاهرة', 'personal_phone': '01333333331',
                'father_phone': '01333333332', 'mother_phone': '01333333333',
                'guardian_occupation': 'رجل أعمال', 'preferred_contact_day': 'tue',
                'preferred_contact_time': slot,
            },
        ]

        for i, data in enumerate(students_data):
            phone = data['personal_phone']
            if GeneralSecondaryStudent.objects.filter(personal_phone=phone).exists():
                self.stdout.write(f'  طالب ثانوية موجود: {phone}')
                continue
            user = self._make_user(phone, 'STUDENT', 'SCHOOL')
            self._make_user(data['father_phone'], 'PARENT')
            self._make_user(data['mother_phone'], 'PARENT')
            extra = {}
            if data['nationality'].name_ar != 'مصرية':
                extra['residence_permit'] = 'student_docs/residence/placeholder.jpg'
                extra['original_nationality_doc'] = 'student_docs/nationality/placeholder.jpg'
                extra['passport_copy'] = 'student_docs/passports/placeholder.jpg'
            GeneralSecondaryStudent.objects.create(
                user=user,
                birth_certificate='student_docs/birth_certificates/placeholder.jpg',
                national_id_card='student_docs/national_ids/placeholder.jpg',
                **extra,
                **data,
            )
            self.stdout.write(f'  طالب ثانوية: {data["first_name"]} {data["last_name"]}')

    def _create_ig_students(self, egyptian, saudi):
        ig_data = [
            {
                'first_name': 'ليلى', 'second_name': 'كريم', 'third_name': 'فؤاد', 'last_name': 'منصور',
                'age': 16, 'nationality': egyptian, 'whatsapp_number': '01444444441',
            },
            {
                'first_name': 'عمر', 'second_name': 'وليد', 'third_name': 'رياض', 'last_name': 'الشمري',
                'age': 17, 'nationality': saudi, 'whatsapp_number': '01555555551',
            },
        ]
        for data in ig_data:
            phone = data['whatsapp_number']
            if IGStudent.objects.filter(whatsapp_number=phone).exists():
                self.stdout.write(f'  طالب IG موجود: {phone}')
                continue
            user = self._make_user(phone, 'STUDENT', 'IG')
            IGStudent.objects.create(
                user=user,
                birth_certificate='student_docs/birth_certificates/placeholder.jpg',
                national_id_card='student_docs/national_ids/placeholder.jpg',
                **data,
            )
            self.stdout.write(f'  طالب IG: {data["first_name"]} {data["last_name"]}')

    def _create_adult_learners(self, egyptian, cairo, giza, alex, slot, beginner, intermediate, advanced):
        adults_data = [
            {
                'first_name': 'سارة', 'last_name': 'محمد',
                'age': 28, 'gender': 'F', 'nationality': egyptian, 'governorate': cairo,
                'phone_number': '01666666661', 'preferred_contact_time': slot,
                'preferred_contact_day': 'wed', 'current_english_level': beginner,
                'learning_goal': 'أريد تحسين مستواي في اللغة الإنجليزية لأغراض العمل',
                'occupation': 'محاسبة',
            },
            {
                'first_name': 'محمود', 'last_name': 'أحمد',
                'age': 35, 'gender': 'M', 'nationality': egyptian, 'governorate': giza,
                'phone_number': '01777777771', 'preferred_contact_time': slot,
                'preferred_contact_day': 'thu', 'current_english_level': intermediate,
                'learning_goal': 'التحضير لامتحان IELTS',
                'occupation': 'مدرس',
            },
            {
                'first_name': 'ريم', 'last_name': 'عبدالرحمن',
                'age': 22, 'gender': 'F', 'nationality': egyptian, 'governorate': alex,
                'phone_number': '01888888881', 'preferred_contact_time': slot,
                'preferred_contact_day': 'sat', 'current_english_level': advanced,
                'learning_goal': 'تطوير مهارات التحدث والكتابة الأكاديمية',
                'occupation': None,
            },
        ]
        for data in adults_data:
            phone = data['phone_number']
            if AdultLearner.objects.filter(phone_number=phone).exists():
                self.stdout.write(f'  متعلم بالغ موجود: {phone}')
                continue
            user = self._make_user(phone, 'STUDENT', 'ADULT')
            AdultLearner.objects.create(user=user, **data)
            self.stdout.write(f'  متعلم بالغ: {data["first_name"]} {data["last_name"]}')
