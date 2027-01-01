"""Feature catalog: every feature a control plane can switch on for one client. Every one is OFF by default.

Pure Python (no Django imports), so scripts/flags.py can import it to generate the frontend key lists.

These are not the flags of core/flags.py. Those are the server's own switches: unsigned, in client-config.json,
most of them ON by default and read at startup. A feature here is ON only while this server holds a valid,
unexpired flags file signed by the control plane that names this client and this key (core/feature_entitlements.py,
docs/FEATURE_ENTITLEMENTS.md). Anything else (no file, a bad file, an unknown key) leaves it OFF.

Rules:
- A key is named here before any code reads it. An unknown key in code is an error (KeyError at import for
  requires_feature); an unknown key in the signed file is ignored and logged once.
- Keys never collide with a flag name in core/flags.py (checked below).
- Core code never names a client: which client has which feature lives only in that server's signed file.
- Keys stay small and independent; packages that bundle keys live in the control plane
  (docs/design/all-modules-behind-flags.md).
"""
import re
from dataclasses import dataclass

from core.flags import REGISTRY as _FLAG_REGISTRY


@dataclass(frozen=True)
class Feature:
    key: str
    description: str
    default: bool = False   # every feature is OFF until a valid signed file enables it
    # Shipped and ready to sell: `scripts/features_sign.py sign --all` enables the released features, less `opt_in`.
    released: bool = False
    # A control switch, not a product feature (suspended_mode): never released, so `--all` can never turn it on.
    # It is switched on only by naming it explicitly.
    control: bool = False
    # Released, but switched on for one client at a time, by name (it costs money per use): `--all` leaves it out.
    opt_in: bool = False
    # Keys this feature needs: the signer refuses a file that enables it without them, and features_status shows
    # any that are missing (docs/design/all-modules-behind-flags.md §2.2).
    requires: tuple[str, ...] = ()
    # The first release whose code checks this key ('vX.Y.Z'); empty while nothing reads it. Read by the deploy
    # features gate of a later change; set by the change that starts gating the module.
    gated_since: str = ''


_FEATURES = (
    Feature('interactive_questions', 'Questions that pause a lecture video until the student answers.', released=True),
    Feature('lecture_chapters', 'Chapter markers and a chapter list on lecture videos.', released=True),
    # opt_in: owner's side decision, 27 Dec 2026. gated_since must equal the version of the release that ships it.
    Feature('ai_speaking', 'AI review of a student\'s recorded speaking answer.', released=True, opt_in=True,
            requires=('exams',), gated_since='v1.4.0'),
    Feature('vstream_video', 'Videos hosted on VStream: upload from the studio, protected per-student playback.',
            requires=('lecture_studio',)),
    Feature('device_limit', 'A limit on how many devices a student may use, with the student\'s device list for staff.'),
    Feature('payment_gateway', 'Online card / wallet payment at checkout through a payment gateway.',
            requires=('online_sales',)),
    Feature('suspended_mode', 'The platform is suspended: students see a notice instead of their content.', control=True),
    Feature('lecture_studio', 'Lecture studio in the staff dashboard: upload with progress, processing status, preview, '
                              'chapter and in-video question editors.', released=True),
    # Platform modules (docs/design/all-modules-behind-flags.md). Released so `--all` names them, and nothing reads
    # them yet (gated_since is empty): until a release gates a module, it stays available on every server.
    # gated_since = the first release that ships the gate (flags PR 5: exams; PR 6: online_sales; PR 7:
    # student_tracking). It must equal that release's version:
    # QUESTIONS §19 (Captain needs file version 2 with --all installed before that release deploys).
    Feature('exams', 'Exams and quizzes: assessments, question bank, topics, attempts, grading and exam results.',
            released=True, gated_since='v1.3.0'),
    Feature('online_sales', 'Online sales: cart, checkout, orders, payment proofs and the staff Orders page.',
            released=True, gated_since='v1.3.0'),
    Feature('parent_portal', 'Parent portal: parent sign-in and the parent dashboard.', released=True),
    Feature('student_tracking', 'Student behaviour tracking: sessions and events, the staff Behaviour page.',
            released=True, gated_since='v1.3.0'),
    Feature('student_notes', 'Staff notes on students, note categories and the student\'s notes card.',
            released=True),
    Feature('reports', 'The staff Reports page; each report leaves out the data of modules that are off.',
            released=True),
)

CATALOG: dict[str, Feature] = {f.key: f for f in _FEATURES}
_VERSION = re.compile(r'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')


def released_keys() -> list[str]:
    """The features `--all` enables: released, not opt-in, and never a control switch (checked again on purpose)."""
    return [f.key for f in _FEATURES if f.released and not f.opt_in and not f.control]


def missing_requirements(keys) -> dict[str, list[str]]:
    """For each catalog key in `keys` whose requirements are not all in `keys`: the missing ones, in catalog order.
    Unknown keys are skipped (they are refused or ignored elsewhere)."""
    have = set(keys)
    return {k: [r for r in CATALOG[k].requires if r not in have]
            for k in dict.fromkeys(keys) if k in CATALOG and any(r not in have for r in CATALOG[k].requires)}


def effective_keys(keys) -> frozenset[str]:
    """The catalog keys of `keys` that are effectively ON: a key whose requirement is not itself effectively ON is
    OFF (transitively). Unknown keys are dropped. `--all` always includes every requirement, so for it this removes
    nothing (docs/design/all-modules-behind-flags.md §2.2)."""
    on = {k for k in keys if k in CATALOG}
    while True:
        drop = {k for k in on if any(r not in on for r in CATALOG[k].requires)}
        if not drop:
            return frozenset(on)
        on -= drop


def _check_catalog() -> None:
    for f in _FEATURES:
        if not f.key.isidentifier() or f.key != f.key.lower():
            raise ValueError(f'feature key {f.key!r} must be a lower_snake_case identifier')
        if f.default is not False:
            raise ValueError(f'feature {f.key!r} must default to OFF')
        if not f.description.strip():
            raise ValueError(f'feature {f.key!r} needs a description')
        if f.control and f.released:
            raise ValueError(f'feature {f.key!r} is a control switch: it can never be marked released')
        if f.opt_in and not f.released:
            raise ValueError(f'feature {f.key!r}: opt_in is for a released feature')
        if f.key in _FLAG_REGISTRY:
            raise ValueError(f'feature key {f.key!r} is also a flag in core/flags.py; pick another name')
        if f.gated_since and not _VERSION.fullmatch(f.gated_since):
            raise ValueError(f'feature {f.key!r}: gated_since must be empty or vX.Y.Z')
    catalog = {f.key: f for f in _FEATURES}   # built here: tests check a patched _FEATURES
    if len(catalog) != len(_FEATURES):
        raise ValueError('duplicate feature keys in the catalog')
    for f in _FEATURES:
        for r in f.requires:
            if r not in catalog:
                raise ValueError(f'feature {f.key!r} requires unknown feature {r!r}')
            if f.released and not f.opt_in and catalog[r].opt_in:
                raise ValueError(f'feature {f.key!r} is in --all but requires the opt-in feature {r!r}')
            if r == f.key:
                raise ValueError(f'feature {f.key!r} requires itself')
        if f.control and f.requires:
            raise ValueError(f'feature {f.key!r} is a control switch: it cannot require other features')
        if any(catalog[r].control for r in f.requires):
            raise ValueError(f'feature {f.key!r} cannot require a control switch')
        if f.released and any(not catalog[r].released for r in f.requires):
            # `--all` enables only released keys, so it would sign a file with an unmet requirement.
            raise ValueError(f'released feature {f.key!r} requires an unreleased feature')
    # No cycles (a requirement chain that comes back to its start).
    def visit(key: str, path: tuple[str, ...]) -> None:
        if key in path:
            raise ValueError(f'feature requirements form a cycle: {" -> ".join((*path, key))}')
        for r in catalog[key].requires:
            visit(r, (*path, key))
    for f in _FEATURES:
        visit(f.key, ())


_check_catalog()
