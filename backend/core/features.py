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
"""
from dataclasses import dataclass

from core.flags import REGISTRY as _FLAG_REGISTRY


@dataclass(frozen=True)
class Feature:
    key: str
    description: str
    default: bool = False   # every feature is OFF until a valid signed file enables it
    # Shipped and ready to sell: `scripts/features_sign.py sign --all` enables exactly the released features.
    released: bool = False
    # A control switch, not a product feature (suspended_mode): never released, so `--all` can never turn it on.
    # It is switched on only by naming it explicitly.
    control: bool = False


_FEATURES = (
    Feature('interactive_questions', 'Questions that pause a lecture video until the student answers.', released=True),
    Feature('lecture_chapters', 'Chapter markers and a chapter list on lecture videos.', released=True),
    Feature('ai_speaking', 'AI review of a student\'s recorded speaking answer.'),
    Feature('payment_gateway', 'Online card / wallet payment at checkout through a payment gateway.'),
    Feature('suspended_mode', 'The platform is suspended: students see a notice instead of their content.', control=True),
    Feature('lecture_studio', 'Lecture studio in the staff dashboard: upload with progress, processing status, preview, '
                              'chapter and in-video question editors.', released=True),
)

CATALOG: dict[str, Feature] = {f.key: f for f in _FEATURES}


def released_keys() -> list[str]:
    """The features `--all` enables: released, and never a control switch (checked again here on purpose)."""
    return [f.key for f in _FEATURES if f.released and not f.control]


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
        if f.key in _FLAG_REGISTRY:
            raise ValueError(f'feature key {f.key!r} is also a flag in core/flags.py; pick another name')
    if len(CATALOG) != len(_FEATURES):
        raise ValueError('duplicate feature keys in the catalog')


_check_catalog()
