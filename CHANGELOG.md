# Changelog

Proposed first release. Captain already has the historical project migrations below. Verify its actual pending plan before switching.

## v1.0.0 (unreleased baseline)

This release introduces a shared backend image, per-client web images, runtime API origin configuration, version reporting on detailed health, offline image deployment, and the expand/contract migration policy. The image transition introduces no project migrations relative to Captain's deployed `3e415c8`.

### Changes

- 789e970 Merge pull request #18 from motazramadan8/security/soon-deps
- 5d5c739 Merge pull request #17 from motazramadan8/docs/captain-deploy-3e415c8
- 3e415c8 Merge pull request #16 from motazramadan8/feat/health-endpoint
- a308401 Merge pull request #15 from motazramadan8/feat/client-text
- 554f41f Merge pull request #14 from motazramadan8/feat/client-assets
- 2c81a7e Merge pull request #13 from motazramadan8/docs/deploy-log-2026-11-27
- 77b30ee Merge pull request #12 from motazramadan8/chore/untrack-local-files
- f5c0716 Merge pull request #11 from motazramadan8/feat/runtime-flags
- 1d03f05 Merge pull request #10 from motazramadan8/security/must-fix-deps
- 7ef1804 Merge pull request #9 from motazramadan8/fix/nginx-protected-media-cors
- 3fd84b0 Merge pull request #8 from motazramadan8/docs/ops-hardening-2026-11-26
- f420211 Merge pull request #7 from motazramadan8/ops/log-limits-backups
- a6d4854 Merge pull request #6 from motazramadan8/docs/platform-handbook
- 913876f Merge pull request #5 from motazramadan8/docs/ops-2026-11-26
- 3079c91 Merge pull request #4 from motazramadan8/docs/deploy-2026-11-26
- 7f52ca2 Merge pull request #3 from motazramadan8/fix/brand-theming
- 3f871f0 Merge pull request #2 from motazramadan8/discovery/multi-client
- 09928a9 Merge pull request #1 from motazramadan8/client/mahmoud-elsaeed
- 57055a5 Merge branch 'feat/academics-protection-payments' into main
- df667fd Merge branch 'feat/i18n-video-protection' into main
- ff949ff Merge branch 'feat/uat-2026-11-24' into main
- 752dcdd feat: student suspension, staff & permissions management, registration validation, dashboard UX
- decb079 docs(deploy): production deploy procedure, required env keys, nginx, rollback
- 10d00b7 fix(deploy): backend healthcheck sends an allowed Host and X-Forwarded-Proto
- 51329e9 fix(students): Django-admin approval goes through approve_student(); backfill command
- b4f1e01 fix(auth): count only failed logins; key by (phone, IP) with a per-phone ceiling
- e57b9bb ci: run backend (Py3.13/Postgres17/DEBUG=False) and both SPAs on this branch
- ccd72af test: add coureses testing
- b64b667 feat: remediation program (security, content library, media, white-label)
- c3102cc feat: add checkout page and order management
- 04bdefa feat: implement legal pages for Terms and Conditions and Return Policy
- 44a3843 remove: 3d sections
- f69d0b2 fix: correct ignoreDeprecations value in dashboard tsconfig for TS 6.0
- 5bab33f feat: add module image upload and course thumbnail mutation
- bba17d2 Add Docker configuration and implement ModuleDetail component
- 4e9228b feat: light mode
- 782ded3 feat: fluency package in grades
- b785173 feat: scrollytelling hero section & rearrange landing section
- 97c1b0d remove: the logo from the header hero
- 88d24ae feat: the hero section
- ecd9f76 fix: typo issue
- 9ea3801 fix: ignoreDeprecations
- cc47774 feat: parent dashboard
- 35636e2 feat: courses management in frontend, backend
- 414d553 feat: courses module
- 99b41b8 feat: light/dark mode
- 29e3afe feat: add frontend for auth, the backend auth, architecture
- 0df2aba add shadcn/ui config & install Radix UI components with utility dependencies
- 2963105 add overflow-hidden to desktop nav container to prevent GooeyNav visual overflow
- 21e753a add responsive mobile hamburger menu to Navbar, lock body scroll when open & hide desktop GooeyNav on small screens
- 5f7ae03 reformat NewYearModal & Ballpit with Prettier - switch quotes, add pointer-events-none to ballpit container & fix touch event handling
- e974bbc switch Arabic fonts from Alexandria/Playfair to Noto Sans/Naskh Arabic & remove italic styling from gold text spans
- 9e91201 fix FallingText re-trigger on scroll & prevent wheel event blocking for native page scroll
- da57858 reduce hero headline backdrop opacity & border visibility for cleaner glass effect
- 1601ec4 refine hero layout - center 3D canvas, add frosted glass backdrop to headline, adjust opacity & spacing
- d463dff add sniper scope reticle to crosshair, refine scroll stack card heights & remove global Lenis for native scroll
- 858db1a replace particle globe with detailed ship's helm wheel, add compass rose backdrop & atmospheric glow, refine lighting & materials
- 71b2b1c refine hero 3D canvas & layout - sharper particles, better composition, responsive fixes
- 4f53b35 first commit & landing page

### Project migrations introduced

- `backend/accounts/migrations/0001_initial.py`
- `backend/accounts/migrations/0002_alter_user_options.py`
- `backend/accounts/migrations/0003_legacy_staff_roles.py`
- `backend/accounts/migrations/0004_user_suspension.py`
- `backend/accounts/migrations/0005_user_full_name.py`
- `backend/core/migrations/0001_demorecord.py`
- `backend/courses/migrations/0001_initial.py`
- `backend/courses/migrations/0002_add_parent_to_module.py`
- `backend/courses/migrations/0003_assessmentattempt.py`
- `backend/courses/migrations/0004_add_module_image.py`
- `backend/courses/migrations/0005_course_price.py`
- `backend/courses/migrations/0006_content_library_schema.py`
- `backend/courses/migrations/0007_content_library_data.py`
- `backend/courses/migrations/0008_lecture_hls_streaming.py`
- `backend/courses/migrations/0009_attempt_teacher_review.py`
- `backend/courses/migrations/0010_lectureprogress.py`
- `backend/courses/migrations/0011_questiontopic_settings.py`
- `backend/media_access/migrations/0001_initial.py`
- `backend/payments/migrations/0001_initial.py`
- `backend/payments/migrations/0002_alter_enrollment_course.py`
- `backend/payments/migrations/0003_order_payment_proof.py`
- `backend/settings_app/migrations/0001_initial.py`
- `backend/settings_app/migrations/0002_ensure_base_nationalities.py`
- `backend/settings_app/migrations/0003_full_nationality_list.py`
- `backend/settings_app/migrations/0004_notecategory.py`
- `backend/students/migrations/0001_initial.py`
- `backend/students/migrations/0002_parentstudentlink.py`
- `backend/students/migrations/0003_backfill_parent_links.py`
- `backend/students/migrations/0004_national_id_optional_for_foreigners.py`
- `backend/students/migrations/0005_studentnote.py`
- `backend/students/migrations/0006_notecategory_fk.py`
- `backend/students/migrations/0007_studentnote_visible_to_family.py`
- `backend/tracking/migrations/0001_initial.py`
- `backend/tracking/migrations/0002_content_protection.py`
