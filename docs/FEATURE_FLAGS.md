# Feature flags and the runtime client config

Every switchable feature is a **runtime flag of the server**, not a build setting and not client code.
One registry in core lists every flag; one JSON file per server says which are on. Django enforces flags whose apps include `backend`: guarded endpoints return 404 when off, while cart-off limits checkout to one course. Each SPA applies the flags registered for it.
A future control plane will write the config file; this repo only defines its format and reads it.

Core never names a client: per-client values live only in that server's config file.

New features that the control plane switches on per client (signed flags file, always OFF by default) are a
separate layer: [FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md).

## The registry: `backend/core/flags.py`

The only place a flag is declared: `name`, `description`, `default`, `apps`
(`backend` = Django enforces it, `student` = student app reads it, `dashboard` = staff dashboard reads it).

| Flag | Default | Apps | When off |
|---|---|---|---|
| `content_protection` | on | backend, student | No ad-blocker / download-manager overlay, no blur. HLS key/playlist requests are not checked against the player. `/api/tracking/protection/` → 404. |
| `block_devtools` | on | student | No DevTools deterrent (it only ever runs in production builds). |
| `behavior_tracking` | on | backend, student, dashboard | The tracker does not start. `/api/tracking/track/`, `/api/tracking/sessions/`, `/api/tracking/events/` → 404. The dashboard hides the Behaviour page and its menu item. Statistics derived from earlier data (overview, reports, student activity) still show whatever exists. |
| `parent_dashboard` | on | backend, student | `/api/parent/…` → 404. The student app hides the parent login tab and `/parent-dashboard` shows the 404 page. Parent accounts and their links to students are kept. |
| `cart` | on | backend, student | No cart page, cart icon or "Add to cart". "Buy now" still works: the backend keeps at most one course in the cart, so checkout bills one course at a time. |
| `landing_new_year_promo` | on | student | The landing's New Year pop-up and section are not shown (only landings that have them: Captain English today). |
| `registration_track_school` | on | backend, student | `/api/students/general/register/` and `…/field_choices/` → 404; the option is not offered on /register. Existing students and staff management are unaffected. |
| `registration_track_ig` | on | backend, student | Same for `/api/students/ig/…`. |
| `registration_track_adult` | on | backend, student | Same for `/api/students/adult/…`. If no track is open, /register shows "Self-registration is not available right now". |
| `ui_v2` | off | backend (report only), student | The redesigned student screens ([design](design/redesign.md)). Off: today's screens, unchanged. Chosen once above the shell after the config loads (failure: off), kept while a lecture or exam is open. |
| `content_locks` | off | backend | Exam locks (a teacher chooses which exam must be submitted or passed before chosen items open). Off: rules are ignored, nothing is locked, the staff lock API answers 404 (so the course builder shows no lock tab). |
| `course_access_duration` | off | backend | Time-limited course access (N days from approval or a fixed end date), staff extension, renewal. Off: every enrollment is lifetime; duration fields and the extend action are not offered. See docs/COURSE_ACCESS_DURATION.md. |
| `pronunciation_reference` | off | backend, dashboard | Correct pronunciation and rhythm on Speaking questions ([PRONUNCIATION_GUIDE.md](PRONUNCIATION_GUIDE.md)). Off: the guide API answers 404, nothing is shown. Needs the signed feature `ai_speaking`. |
| `staff_ui_v2` | **on** | backend (report only), dashboard | The redesigned staff screens (phase 2 of the same design). **On by default since 22 Dec 2026** (owner decision): a server whose `client-config.json` has no `staff_ui_v2` key shows them after its next update. A server that sets `"staff_ui_v2": false` keeps the previous screens, and one that sets `true` (El-Saeed, by hand) is unchanged. Kept while the lecture studio or the course builder is open. |

**Defaults.** Flags migrated from the old switches default to the behaviour the platform already had, so a
process with `CLIENT_CONFIG_PATH` unset uses the registry defaults. **Every new feature's flag defaults to OFF.**

## The runtime config file

- Path: env `CLIENT_CONFIG_PATH` inside the backend containers. `docker-compose.prod.yml` mounts the host file
  `${CLIENT_CONFIG_FILE:-./client-config.json}` read-only at `/run/edtech/client-config.json` into `django` and
  `worker` and sets `CLIENT_CONFIG_PATH` to that path. On a control-plane server the host file will be
  `/opt/edtech/<slug>/client-config.json`.
- Template: `deploy/client-config.example.json`. The real file is per server and never committed
  (`/client-config.json` is in `.gitignore`). **No secrets in it.**

```json
{
  "flags":    { "cart": true, "behavior_tracking": false },
  "settings": { "brand_name": "…", "legal_name": "…", "currency": "EGP", "phone_country": "EG",
                "support_email": "…", "default_from_email": "…",
                "payment": { "instapay": "…", "wallet": "…", "instructions": "…" },
                "contact": { "phone": "…", "email": "…", "address": "…", "address_en": "…", "whatsapp": "…" } }
}
```

`settings.contact` (since v1.4.3) is what the student site shows in its footer, on its legal pages and behind its support
link. It is public. A key that is given wins over the value built into the site (`clients/<slug>/brand.ts`); an empty one
hides that line; a key that is left out changes nothing. Numbers: digits and spaces with an optional `+`. A built-in value
that is still a placeholder (a number that ends in eight zeros, an address at example.com) is never shown. django and worker
read the file when their container starts. **Before going back to a release older than v1.4.3, take `contact` out:** that
release does not know it and does not start.

Every key is optional; missing flags take the registry default. Validation (`backend/core/client_config.py`)
runs when Django starts and is strict. Each of these is a **startup error** (`ImproperlyConfigured`), so a typo
can never silently fall back to a default:

- unknown top-level key, unknown flag, unknown setting or `payment` key;
- a flag that is not `true`/`false`, a setting that is not a string;
- the path is not a file. A missing bind-mount source becomes an empty directory, so a missing file is
  caught too;
- invalid JSON;
- any of the old env switches still set: `FEATURE_PARENT_DASHBOARD`, `FEATURE_BEHAVIOR_TRACKING`,
  `FEATURE_CONTENT_PROTECTION`, `FEATURE_STUDENT_TRACKS`. The error names the flag that replaces each.

`settings` override the old `CLIENT_*` / `PAYMENT_*` env keys, which still work as a fallback for now
(`backend/project/settings.py`, `_setting()`); they will be removed once every server has a config file.

## Using a flag

**Backend (source of truth).** Put `requires_flag` first, so a feature that is off answers 404 for anonymous callers as well as authenticated ones:

```python
from core.feature_flags import is_enabled, requires_flag

class ParentDashboardView(APIView):
    permission_classes = [requires_flag('parent_dashboard'), IsParent]

if is_enabled('cart'): ...
```

An unknown name raises `KeyError`: at import time for `requires_flag`, at call time for `is_enabled`.

**Public endpoint.** `GET /api/client-config/` returns `flags`: every flag whose `apps` include `student` or
`dashboard`, with this server's values. (The old `features` block is gone.)

**Student app / staff dashboard.**

```tsx
import { useFlag } from '@/lib/flags'
const cartOn = useFlag('cart')                       // hide UI
<Route path="/cart" element={<FlagRoute flag="cart">…</FlagRoute>} />   // hide a route
```

Values come from `/api/client-config/`. Until it answers, or if it fails, the registry defaults apply
(`src/lib/flags.gen.ts`). `FlagName` is a union of the registry names, so a typo does not type-check.

## Adding a flag

1. Add it to `backend/core/flags.py` with a description, `default=False` and the right `apps`.
2. `python3 scripts/flags.py gen`: regenerates `frontend/src/lib/flags.gen.ts` and `dashboard/src/lib/flags.gen.ts`.
3. Enforce it in the backend (`requires_flag` / `is_enabled`), then hide the UI (`useFlag` / `FlagRoute`).
4. Tests for on **and** off: backend in `backend/core/tests_flags.py` (`with flags(name=False): …`), student
   app in `frontend/src/lib/flags.test.tsx`, dashboard in `dashboard/src/lib/flags.test.tsx`. The frontend
   files fail if a registry flag of that app is not covered.
5. Add a row to the table above.

**CI** (blocking job "feature flags registry"): `python3 scripts/flags.py check` fails when:
- a flag used in code is not in the registry;
- a frontend uses a flag whose `apps` do not include it;
- the backend enforces a flag without `backend` in its `apps`;
- the generated files are stale.

It also lists registry flags nothing reads. A test line that deliberately uses an unknown name carries the
comment `flag-check: ignore`.

## Migration from the old switches (values as of 2026-11-26)

| Old switch | New flag | Captain English (live) | Mahmoud El-Saeed (not deployed) |
|---|---|---|---|
| `FEATURE_CONTENT_PROTECTION` env (unset = on) + `brand.features.contentProtection` | `content_protection` | `true` | `true` (was unset = on) |
| `brand.features.blockDevtools` | `block_devtools` | `true` | `true` (was unset = on) |
| `FEATURE_BEHAVIOR_TRACKING` env | `behavior_tracking` | `true` (owner decision 2026-11-26) | `true` (old default) |
| `FEATURE_PARENT_DASHBOARD` env + `brand.features.parentDashboard` (UI never read it) | `parent_dashboard` | `true` | `true` |
| `brand.features.cart` (never read) | `cart` | `true` | `true` |
| `brand.features.landingNewYearPromo` (never read; the pop-up always showed) | `landing_new_year_promo` | `true` | `false` (his landing has no promo) |
| `FEATURE_STUDENT_TRACKS=SCHOOL,IG,ADULT` (exposed, never enforced) | `registration_track_school` / `_ig` / `_adult` | `true` / `true` / `true` | `true` / `true` / `true` |

`brand.features` is removed from `clients/brand.types.ts` and every `clients/*/brand.ts`.

### Rolling it out to a server (Captain English: completed 2026-11-27, runbook deploy log at `77b30ee`)

1. Write the server's config file (next to `docker-compose.prod.yml`, `chmod 644`, owned by root) with the
   values in the table. For Captain English that is every flag `true`.
2. Remove the `FEATURE_*` lines from `backend/.env.prod`; Django refuses to start while one is present.
3. Deploy as usual, then confirm `GET /api/client-config/` → `flags` shows the expected values.

First rollout on a server whose payment values are not final: put only `flags` in the file, no `settings`, so `backend/.env.prod` stays the source.

### Release note: `staff_ui_v2` default flipped to ON (22 Dec 2026)

From the first release after v1.3.1, the staff dashboard shows the redesigned screens on every server whose
`client-config.json` does not set `staff_ui_v2` (Captain English, Awaad). The file is never overwritten by a deploy, so
nothing else changes: `"staff_ui_v2": false` in that file keeps the previous screens for a client that is not ready,
and El-Saeed's hand-set `true` stays valid. The student app is not affected (`ui_v2` stays off). If the staff config
request fails, the dashboard still falls back to the previous screens. Put this paragraph in that release's notes
under "Visible to an existing client".
