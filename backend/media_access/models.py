from django.db import models


class MediaPermission(models.Model):
    """Permission holder only (no table). Grants access to students' identity documents."""

    class Meta:
        managed = False
        default_permissions = ()
        permissions = [('view_student_documents', "Can view students' identity documents")]
