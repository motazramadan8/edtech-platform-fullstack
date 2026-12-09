"""Per-track access to student profiles for staff.

Each student track has its own Django model and therefore its own permissions. A staff member sees a
track's students only with THAT track's view permission (superusers see every track), and may approve /
reject a track's students only when they may both view and change that track. Holding the school-track
permission (e.g. the Sales role) never reveals IG or adult learners.
"""
from .models import AdultLearner, GeneralSecondaryStudent, IGStudent

# (track code, model, view permission, change permission)
STUDENT_TRACKS = (
    ('SCHOOL', GeneralSecondaryStudent, 'students.view_generalsecondarystudent',
     'students.change_generalsecondarystudent'),
    ('IG', IGStudent, 'students.view_igstudent', 'students.change_igstudent'),
    ('ADULT', AdultLearner, 'students.view_adultlearner', 'students.change_adultlearner'),
)
TRACK_MODELS = {code: model for code, model, _view, _change in STUDENT_TRACKS}
TRACK_VIEW_PERMS = {code: view for code, _model, view, _change in STUDENT_TRACKS}
TRACK_CHANGE_PERMS = {code: change for code, _model, _view, change in STUDENT_TRACKS}


def _has(user, perm):
    return bool(user and user.is_authenticated) and (user.is_superuser or user.has_perm(perm))


def can_view_track(user, track):
    return track in TRACK_VIEW_PERMS and _has(user, TRACK_VIEW_PERMS[track])


def can_decide_track(user, track):
    """Approve / reject a pending student of this track: view AND change permission of that track."""
    return can_view_track(user, track) and _has(user, TRACK_CHANGE_PERMS[track])


RESET_PASSWORD_PERM = 'students.reset_password'


def can_reset_password(user, track):
    """Reset a student's password: students.reset_password, scoped per track like the other student permissions,
    i.e. only on a track the user may both view and change (superusers: every track)."""
    return can_decide_track(user, track) and _has(user, RESET_PASSWORD_PERM)


def visible_tracks(user):
    """[(track, model), ...] the user may list, in the fixed SCHOOL, IG, ADULT order."""
    return [(code, model) for code, model, view, _change in STUDENT_TRACKS if _has(user, view)]


def pending_profiles(model):
    """The one definition of "awaiting approval", shared by the pending list and every pending count:
    not approved yet, and the account is neither rejected (inactive) nor suspended."""
    return model.objects.filter(is_approved=False, user__is_active=True, user__is_suspended=False)


def is_pending(profile):
    """Same rule as pending_profiles(), for one profile."""
    user = profile.user
    return not profile.is_approved and user.is_active and not user.is_suspended
