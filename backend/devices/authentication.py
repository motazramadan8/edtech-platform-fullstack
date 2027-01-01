from rest_framework_simplejwt.authentication import JWTAuthentication

from . import services


class DeviceJWTAuthentication(JWTAuthentication):
    """JWTAuthentication, plus: a student's access token stops working as soon as its device is signed out. Only a token
    that carries a device costs a read (one, by primary key), and only while `device_limit` is on."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        device_pk = validated_token.get(services.CLAIM)
        if device_pk is not None and services.enabled():
            services.check_active(user, device_pk)
        return user
