# Target Architecture

Evolution, not rewrite: same stack (Django 6 + DRF + SimpleJWT, React 19 + RTK Query, PostgreSQL), same
three apps, same URLs. Changes are additive layers with explicit responsibilities.

```mermaid
flowchart LR
  subgraph Browser
    FE["Student/Parent SPA<br/>(brand: clients/&lt;slug&gt;)"]
    DB["Staff dashboard SPA<br/>course builder · library · question bank"]
  end
  subgraph Server["One deployment per client"]
    NGX["Nginx<br/>TLS · limit_req · public media only · internal /protected-media/"]
    DJ["Django API (gunicorn)"]
    W["Celery worker<br/>video metadata"]
    R[("Redis<br/>throttle cache · broker")]
    PG[("PostgreSQL")]
    M[("Media: local disk (now)<br/>or private S3 (opt-in)")]
  end
  FE & DB -->|JWT| NGX --> DJ
  DJ --> PG & R
  W --> PG & R & M
  DJ -->|signed URL issued after authz| FE
  FE -->|signed URL| NGX -->|X-Accel| M
```

## Backend layers (new/changed)

| Module | Responsibility |
|---|---|
| `core/phone.py` | single phone normalization/validation/masking |
| `core/permissions.py`, `accounts/roles.py` | RBAC on Django groups/permissions; ownership rule for library content |
| `accounts/access.py` | approval enforcement, student profile resolution, parent permission |
| `accounts/backends.py`, `throttling.py`, `security_log.py` | login, throttles, security events |
| `students/services.py` | the only place that creates student/parent users; approval |
| `courses/question_types.py` | question-type registry (single source of truth) |
| `courses/grading.py` | the only grader |
| `courses/tree.py` | content tree read model + integrity-checked structural operations |
| `courses/video.py`, `courses/tasks.py` | explicit video source; async metadata |
| `media_access/` | storages, upload validation, signed delivery |
| `dashboard_api/library_*` | staff API for library, question bank, placements |

## Key decisions

| Decision | Chosen | Rejected (why) |
|---|---|---|
| Content structure | adjacency list `ContentPlacement`, shared module contents | MPTT/treebeard (single-parent trees, would force copies); per-course module structure (user chose shared) |
| Reuse vs copy | explicit *Add existing* (reference) and *Duplicate* (deep copy, bank questions shared) | implicit hybrid copies |
| Versioning | none (always-latest policy); attempts snapshot their own data | published snapshots (not required, complex) |
| Marks | on `AssessmentQuestion`; attempts store awarded/total | marks on `Question` (cannot vary per assessment) |
| Audience | `CourseAudience(system, grade)` rows | two independent multi-selects (invalid combinations) |
| RBAC | Django groups + model perms + ownership | custom role tables (second permission system) |
| Private media | signed URLs; Nginx X-Accel (local) / S3 pre-signed or CloudFront (opt-in) | auth-cookie media proxying through Django (ties up workers) |
| Video | progressive MP4 via signed URL; ffprobe metadata in Celery | HLS/MediaConvert/DRM (cost, unjustified now) |
| Background jobs | Celery + Redis (Redis also backs throttles) | cron/management commands (no retry, no on-commit triggers) |
| White-label | build-time `clients/<slug>` + runtime `CLIENT_*` env | runtime-configurable everything; multi-tenancy |
| Migration | additive; legacy columns kept read-only | replace models / drop columns |

## Compatibility

* Student API URLs and response shapes preserved (fields added). New: `/courses/<id>/tree/`, `/courses/question-types/`.
* Legacy dashboard endpoints preserved and synchronized with the new model; the old editor remains at
  `/courses/:id/legacy`.
* Breaking (intentional): see `TESTING_AND_DEPLOYMENT_GUIDE.md` §Breaking changes.
