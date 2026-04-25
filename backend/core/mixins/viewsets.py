from django.db import models
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework import status


class DynamicFormOptionsMixin:
    DEFAULT_CHOICES_LIMIT = 25
    DYNAMIC_FIELDS_SERIALIZER = None

    def get_field_choices(self, model, field_name, instance=None):
        field = model._meta.get_field(field_name)
        if hasattr(field, 'choices') and field.choices:
            return self.format_choices(field.choices)
        if isinstance(field, models.ForeignKey):
            return self.get_foreign_key_choices(field, instance)
        return None

    def format_choices(self, choices):
        return [{"key": key, "value": value} for key, value in choices]

    def get_foreign_key_choices(self, field, instance=None):
        related_model = field.related_model
        related_objects = related_model.objects.all()[:self.DEFAULT_CHOICES_LIMIT]
        current_value = None
        if instance:
            current_value = getattr(instance, field.name)
        choices = [{"key": obj.pk, "value": str(obj)} for obj in related_objects]
        if current_value and current_value not in [obj['key'] for obj in choices]:
            try:
                current_obj = related_model.objects.get(pk=current_value.pk if hasattr(current_value, 'pk') else current_value)
                choices.insert(0, {"key": current_obj.pk, "value": str(current_obj)})
            except related_model.DoesNotExist:
                pass
        return choices

    def get_dynamic_options(self, request=None):
        model = self.get_queryset().model
        serializer = self.DYNAMIC_FIELDS_SERIALIZER or self.get_serializer()
        instance = None
        if request and 'pk' in request.query_params:
            try:
                instance = model.objects.get(pk=request.query_params['pk'])
            except (model.DoesNotExist, ValueError):
                pass
        model_fields = [field.name for field in model._meta.fields]
        fields = model_fields
        options_data = {}
        for field_name in fields:
            field_choices = self.get_field_choices(model, field_name, instance)
            if field_choices is not None:
                options_data[field_name] = field_choices
        return options_data

    @action(detail=False, methods=['get'], permission_classes=[])
    def field_choices(self, request, *args, **kwargs):
        return Response(self.get_dynamic_options(request), status=status.HTTP_200_OK)
