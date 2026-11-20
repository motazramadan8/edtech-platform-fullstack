from django.apps import AppConfig
from django.db.models.signals import post_migrate


def _apply_roles(sender, **kwargs):
    # post_migrate fires once per app; permissions of later apps only exist after
    # their own post_migrate, so act on the last installed app only.
    from django.conf import settings
    if sender.name != settings.INSTALLED_APPS[-1]:
        return
    from accounts.roles import apply_roles
    apply_roles()


class AccountsConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'accounts'

    def ready(self):
        import accounts.signals  # noqa
        post_migrate.connect(_apply_roles, dispatch_uid='accounts_apply_roles')
