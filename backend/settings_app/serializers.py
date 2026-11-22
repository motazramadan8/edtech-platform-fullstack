from rest_framework import serializers
from .models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel


class NationalitySerializer(serializers.ModelSerializer):
    is_local = serializers.BooleanField(read_only=True)

    class Meta:
        model = Nationality
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order', 'is_local']


class GovernorateSerializer(serializers.ModelSerializer):
    class Meta:
        model = Governorate
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


class EducationSystemSerializer(serializers.ModelSerializer):
    class Meta:
        model = EducationSystem
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


class ContactTimeSlotSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContactTimeSlot
        fields = ['id', 'label_ar', 'label_en', 'is_active', 'order']


class EnglishLevelSerializer(serializers.ModelSerializer):
    class Meta:
        model = EnglishLevel
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']
