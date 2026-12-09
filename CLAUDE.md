# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This white-label EdTech platform serves students in `frontend/` and staff in `dashboard/`. Both Vite configs resolve `@client` to `clients/<slug>/` using `VITE_CLIENT` (local default `captain-english`).

## Commands

### React apps (run in `frontend/` or `dashboard/`)
```bash
npm run dev       # Start Vite dev server (student 5173, staff 5174)
npm run build     # Type-check + build production bundle
npm test          # Run Vitest
npm run lint      # Run ESLint
npm run preview   # Serve production build locally
```

### Backend (`/backend`)
```bash
# Use Python 3.13 (CI and docker/backend/Dockerfile.prod)
source venv/bin/activate

python manage.py runserver          # Start Django dev server (http://127.0.0.1:8000)
python manage.py test               # Run Django tests
python manage.py migrate            # Apply migrations
python manage.py makemigrations     # Create new migrations
python manage.py createsuperuser    # Create admin user
python manage.py shell              # Django shell
```

## Architecture

Both React apps call the Django REST API. Release builds package one backend image and two web images per configured client (`scripts/release.py`, `plan`).

### Frontend (`frontend/src/`)
- **Framework:** React 19 + TypeScript + Vite, Tailwind CSS v4, shadcn/ui (New York style, Zinc palette)
- **State/Data:** Redux Toolkit + RTK Query. The store (`store/index.ts`) registers `baseApi` which `authApi`, `studentsApi` and `settingsApi` extend via `injectEndpoints`.
- **API base:** `baseApi.ts` handles JWT auth automatically — attaches a `Bearer` token when signed in, and retries once with a refreshed token on 401. The access token lives in Redux, the refresh token in `localStorage` (`useLoginForm`, `baseQueryWithReauth`).
- **Routing:** React Router v7. `Router` in `router/index.tsx` covers the landing, auth, pending approval, legal pages, dashboard, results, courses and content, cart, checkout, orders, account, parent portal and 404.
- **Path alias:** `@/*` maps to `src/*` (configured in `vite.config.ts` and `tsconfig.app.json`).
- **RTL:** The app uses `dir="rtl"` for Arabic content.
- **Heavy UI libs:** Landing effects include Three.js/GSAP (`components/reactbits/Ballpit/Ballpit.tsx`), Matter.js (`FallingText.tsx`) and client-specific effects such as Lenis in Mahmoud’s `landing/fx/initLandingFx.ts`.

### Backend (`backend/`)
- **Framework:** Django 6 + Django REST Framework, JWT via `djangorestframework-simplejwt`
- **Apps include:**
  - `accounts` — Custom user model with `phone_number` as `USERNAME_FIELD`. User types: STUDENT, PARENT, ADMIN (`accounts/choices.py`, `USER_TYPE_CHOICES`).
  - `students` — `GeneralSecondaryStudent` model with full academic/contact profile, linked via FK to settings tables.
  - `settings_app` — Lookup/reference tables: `Nationality`, `Governorate`, `EducationSystem`, `ContactTimeSlot`, `EnglishLevel`.
  - `core` — Shared mixins, utilities, constants used across apps.
- **Routes:** `project/urls.py` (`urlpatterns`) mounts auth, students, settings, courses, payments, dashboard, tracking, parent, media, client-config and health under `/api/`, plus `/admin/`. Django serves public `/media/` prefixes in local-media debug mode.
- **JWT config:** Defaults in `project/settings.py` (`SIMPLE_JWT`): access 30 minutes, refresh 30 days with rotation and blacklisting. Header: `Authorization: Bearer <token>`.
- **Pagination:** 20 items/page by default (`project/pagination.py`, `StandardResultsSetPagination`); endpoints using `OptionalPagination` paginate on request.
- **Localization:** `LANGUAGE_CODE = 'ar'`, `TIME_ZONE = 'Africa/Cairo'`.
- **Database:** SQLite (`db.sqlite3`) by default outside Docker. Dev Compose injects PostgreSQL settings. Local uploads live in `backend/media/` (`project/settings.py`, `MEDIA_ROOT`).
- **Environment:** Uses `python-decouple`. Expects `backend/.env` (gitignored): create it with `cp backend/.env.example backend/.env`. `docker compose up` (dev) also needs it.

### Auth Flow
1. POST `/api/students/{general,ig,adult}/register/` for an enabled track. `students/services.py` (`register_student`) creates an active user with an unapproved profile. The app redirects to `/pending-approval`.
2. Login at `/api/auth/login/` returns JWTs. `useLoginForm` checks the profile and sends an unapproved student back to pending approval.
3. Staff approve the profile through `students/services.py` (`approve_student`).

### Frontend → Backend Connection
- `services/baseApi.ts` (`rawBaseQuery`) uses `VITE_API_URL`, falling back to `http://127.0.0.1:8000`.
- `project/settings.py` enables `CORS_ALLOW_ALL_ORIGINS` only with debug on and an empty `CORS_ALLOWED_ORIGINS` list.

## Key Conventions

- **Feature-based structure:** New API endpoints → add a slice in `services/`, inject into `baseApi`. New pages → add under `pages/<feature>/`, register in `router/index.tsx`.
- **Client landings with WebGL / canvas effects (standing rule):** wrap every such effect (Three.js, React Three
  Fiber, Spline, Matter.js, any `<canvas>` work) in an error boundary and skip it when WebGL is unavailable
  (no context, disabled GPU, old device), so a failed effect never blanks the page. The Captain English landing
  blanked completely in headless Chrome when its Ballpit effect could not create a WebGL context
  (see docs/WHITE_LABEL_CONFIGURATION.md).
- **Local demo data (owner rule):** every page and tab of a local demo shows made-up data, and each feature ships
  with its seed in the same PR: rows in `seed_demo`, a Probe in `backend/core/seed_coverage_map.py`, and
  `manage.py seed_coverage` reports zero empties (docs/LOCAL_DEMO_DATA.md). Local demos only, never a shared host.
- **shadcn/ui components** live in `components/ui/` and are generated via the shadcn CLI — don't edit them manually unless necessary.
- **Django app structure:** Common app files (vary by app): `models.py`, `serializers.py`, `views.py`, `urls.py`, `admin.py`, `choices.py`, `constants/`, `migrations/`.
- **Postman collection** for backend API testing: `backend/captain_english_postman_collection.json`.
