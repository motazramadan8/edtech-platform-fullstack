"""Role definitions (Django Groups). Applied idempotently by `manage.py setup_roles`
and automatically after every `migrate` (accounts.apps post_migrate hook)."""

ROLE_ADMINISTRATOR = 'Administrator'
ROLE_CONTENT_MANAGER = 'Content Manager'
ROLE_TEACHER = 'Teacher'
ROLE_STUDENT_AFFAIRS = 'Student Affairs'
ROLE_SALES = 'Sales'

CONTENT_MODELS = ['course', 'courseaudience', 'coursemodule', 'lecture', 'document', 'assessment',
                  'question', 'questionchoice', 'questiontopic', 'assessmentquestion', 'contentplacement']
ALL = ('view', 'add', 'change', 'delete')


def _perms(app, models, actions=ALL):
    return [f'{app}.{a}_{m}' for m in models for a in actions]


ROLES = {
    # Full operational access (what every staff user had before RBAC existed),
    # except staff/superuser management which is superuser-only.
    ROLE_ADMINISTRATOR: (
        _perms('courses', CONTENT_MODELS + ['assessmentattempt'])
        + ['courses.manage_all_content', 'courses.grade_assessmentattempt', 'courses.publish_course']
        + _perms('students', ['generalsecondarystudent', 'igstudent', 'adultlearner', 'parentstudentlink',
                              'studentnote'])
        + ['students.manage_all_studentnotes']
        # Staff resetting a student's password: Administrator and Student Affairs (owner's decision: Student Affairs
        # are the people students call). Still per track: students.track_access.can_reset_password also needs the
        # track's view + change permissions.
        + ['students.reset_password']
        + _perms('payments', ['order', 'orderitem', 'enrollment', 'cart', 'cartitem'])
        + _perms('settings_app', ['nationality', 'governorate', 'educationsystem', 'contacttimeslot', 'englishlevel',
                                  'notecategory'])
        + _perms('tracking', ['behaviorsession', 'behaviorevent'], ('view',))
        + ['media_access.view_student_documents']
    ),
    ROLE_CONTENT_MANAGER: (
        _perms('courses', CONTENT_MODELS) + ['courses.manage_all_content', 'courses.view_assessmentattempt']
    ),
    # Teachers create and maintain their own library content and can reuse anyone's
    # content (view). Editing others' content requires manage_all_content.
    # They review / grade exam answers and keep notes on students (their own notes only — editing
    # someone else's note needs manage_all_studentnotes). They do NOT see students' contact data,
    # documents or behaviour logs (those need the students.* / tracking.* view permissions).
    ROLE_TEACHER: (
        _perms('courses', ['coursemodule', 'lecture', 'document', 'assessment', 'question', 'questionchoice',
                           'questiontopic', 'assessmentquestion', 'contentplacement'])
        + ['courses.view_course', 'courses.view_courseaudience', 'courses.view_assessmentattempt',
           'courses.grade_assessmentattempt']
        + _perms('students', ['studentnote'])
    ),
    ROLE_STUDENT_AFFAIRS: (
        _perms('students', ['generalsecondarystudent', 'igstudent', 'adultlearner', 'parentstudentlink'],
               ('view', 'change'))
        + ['media_access.view_student_documents', 'tracking.view_behaviorsession', 'tracking.view_behaviorevent']
        # Read-only access to grades for follow-up with families; notes for their own observations.
        + ['courses.view_assessmentattempt']
        + _perms('students', ['studentnote'])
        # They reset a student's password when the student calls (owner's decision); per track, as above.
        + ['students.reset_password']
    ),
    ROLE_SALES: (
        _perms('payments', ['order', 'orderitem', 'enrollment'], ('view', 'add', 'change', 'delete'))
        + ['courses.view_course', 'students.view_generalsecondarystudent']
    ),
}


def apply_roles(stdout=None):
    from django.contrib.auth.models import Group, Permission
    for name, codes in ROLES.items():
        group, _ = Group.objects.get_or_create(name=name)
        perms = []
        for code in codes:
            app_label, codename = code.split('.')
            perm = Permission.objects.filter(content_type__app_label=app_label, codename=codename).first()
            if perm is None:
                if stdout:
                    stdout.write(f'  ! missing permission {code} (skipped)')
                continue
            perms.append(perm)
        group.permissions.set(perms)
