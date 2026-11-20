# Engineering Remediation — Progress Log

Branch: `remediation/engineering-program` (not committed; working tree only).
Baseline: `main@c3102cc`. Assessment: `CAPTAIN_ENGLISH_TECHNICAL_DUE_DILIGENCE.md`.

Status legend: ✅ done & tested · 🟡 done, partially tested / needs manual verification · ⏳ not started · ⛔ blocked

## Phase 0 — Discovery & plan ✅

Re-verified against code (2026-11-20). All Critical/High findings of the assessment were confirmed still present
on `main@c3102cc`. Additional facts gathered:

| Fact | Value (local dev DB, not production) |
|---|---|
| Education systems | ثانوي عام / بكالوريا / أزهري (ids 1–3) |
| Academic grades | `'1'`, `'2'`, `'3'` (secondary years) — no "graduate" value exists |
| Lectures | 132 (0 with both `video_url` and `video_file`) |
| Sub-modules | 68 |
| Assessment attempts / enrollments | 8 / 0 |

### Product decisions

| Decision | Choice | Source |
|---|---|---|
| Parent password = phone number | **Preserved** (business requirement); mitigated, residual risk documented | Requirements §2.1 |
| Shared-content policy | **Always latest**; no versioning/snapshots | Content Update Policy |
| Module contents | **Shared**: a module's children belong to the library module; editing them updates every course using the module | User decision (2026-11-20) |
| Reuse vs copy | Two explicit operations: *Add existing* (reference) and *Duplicate* (deep copy) | Requirements §5 |

### Implementation backlog (dependency-ordered)

1. Settings hardening, logging, throttling, token blacklist (no deps)
2. Phone normalization, login security logging, parent link model (dep: 1)
3. RBAC via Django groups + data migration preserving existing staff access (dep: 1)
4. Assessment engine: canonical question types + data migration, grading service, answer-key protection (no deps)
5. Content library: placements, question bank, assessment-question marks, course audience (dep: 4)
6. Student content APIs on top of placements, approval enforcement (dep: 5)
7. Protected media delivery + S3-compatible storage + upload validation (dep: 6)
8. Dashboard APIs + UI for library/tree/question bank (dep: 5,7)
9. Student frontend updates (dep: 4,6,7)
10. White-label config (independent)
11. CI, backups, deployment docs (independent)

## Phase log

(updated as phases complete — see sections below)

### Phase 1 — Security baseline ✅
Settings hardening (fail-fast secret, DEBUG off by default, HTTPS/proxy, CORS/CSRF lists, logging), phone
normalization, login backend accepting any phone format, per-IP/per-phone throttles, security log, token
blacklist + rotation, JWT without phone, RBAC via groups (+ legacy staff → Administrator), staff escalation
blocked, answer keys removed, upload validation, private media with signed URLs. Parent phone-as-password
**preserved** (business requirement) — residual risk documented in SECURITY_REMEDIATION_REPORT.md §2.

### Phase 2 — LMS correctness ✅
Canonical question types + data migration, single server grader, review returned after submit, approval
enforced server-side, atomic registration, explicit ParentStudentLink, IG/Adult pending students visible in
dashboard (`/api/dashboard/pending-students/`), stats metric fixed, reports aggregated in DB.

### Phase 3 — Content library ✅
ContentPlacement tree (shared modules), question bank, AssessmentQuestion marks, CourseAudience, derived
counts, reuse/duplicate, protected deletion, legacy sync. Migrations tested forward/rollback/re-apply on a DB copy.

### Phase 4 — Dashboard & student UX 🟡
Dashboard: course builder, content library, question bank, assessment editor, role assignment, rotated-token
handling. Student app: canonical types, marks display, server-graded review, nested tree root items, strong
password rule. Verified by type-check, unit tests and builds; **not verified in a browser** (no manual UI QA).

### Phase 5 — Media (local now, S3-ready) ✅ / AWS ⛔ by decision
Local mode is the current decision (no S3). S3/CloudFront code paths exist but were **not exercised** against AWS.

### Phase 6 — White-label foundation 🟡
`clients/<slug>` brand config, template client (CI-built), HTML injection, backend CLIENT settings,
/api/client-config/. Remaining: ~130 inline hex colours, Arabic strings without i18n, student-track flag not
read by the registration UI.

### Phase 7 — Reliability 🟡
CI workflow, backup/restore scripts, healthcheck, Celery worker, Redis, non-root image, lockfile builds.
Not done: Sentry installed by default, uptime monitoring, Playwright E2E, load tests, git-history purge (manual).
