from django.conf import settings
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.feature_flags import public_flags


@api_view(['GET'])
@permission_classes([AllowAny])
def client_config(request):
    """Non-secret runtime client settings (white-label). Never add secrets here."""
    c = settings.CLIENT
    return Response({
        'slug': c['SLUG'], 'brand_name': c['BRAND_NAME'], 'legal_name': c['LEGAL_NAME'],
        'currency': c['CURRENCY'], 'phone_country': c['PHONE_COUNTRY'],
        # Every flag a frontend reads (core/flags.py apps "student"/"dashboard"); the frontends' useFlag() hook.
        'flags': public_flags(),
    })
