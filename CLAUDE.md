# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Captain English is an English learning platform for Egyptian secondary school (الثانوية العامة) students. It features a registration/approval workflow, student profile management, and a visually rich landing page with 3D and animation-heavy components.

## Commands

### Frontend (`/frontend`)
```bash
npm run dev       # Start Vite dev server (http://localhost:5173)
npm run build     # Type-check + build production bundle
npm run lint      # Run ESLint
npm run preview   # Serve production build locally
```

### Backend (`/backend`)
```bash
# Activate virtualenv first
source venv/bin/activate

python manage.py runserver          # Start Django dev server (http://127.0.0.1:8000)
python manage.py migrate            # Apply migrations
python manage.py makemigrations     # Create new migrations
python manage.py createsuperuser    # Create admin user
python manage.py shell              # Django shell
```

## Architecture

This is a fullstack monorepo with a separate React frontend and Django backend — they are not coupled by a build system, they communicate only via REST API.

### Frontend (`frontend/src/`)
- **Framework:** React 19 + TypeScript + Vite, Tailwind CSS v4, shadcn/ui (New York style, Zinc palette)
- **State/Data:** Redux Toolkit + RTK Query. The store (`store/index.ts`) registers `baseApi` which all API slices (`authApi`, `studentsApi`, `settingsApi`) extend via `injectEndpoints`.
- **API base:** `baseApi.ts` handles JWT auth automatically — attaches `Bearer` token to every request, and retries once with a refreshed token on 401. Tokens are stored in `localStorage`.
- **Routing:** React Router v7. Routes are defined in `router/index.tsx`: `/` (landing), `/login`, `/register`, `/pending-approval`, `*` (404).
- **Path alias:** `@/*` maps to `src/*` (configured in `vite.config.ts` and `tsconfig.app.json`).
- **RTL:** The app uses `dir="rtl"` for Arabic content.
- **Heavy UI libs:** Three.js/React Three Fiber, GSAP, Lenis (smooth scroll), Matter.js, and Spline are used in landing page components. These live in `components/landing/` and `components/reactbits/`.

### Backend (`backend/`)
- **Framework:** Django 6 + Django REST Framework, JWT via `djangorestframework-simplejwt`
- **Apps:**
  - `accounts` — Custom user model with `phone_number` as `USERNAME_FIELD`. User types: STUDENT, TEACHER, ADMIN.
  - `students` — `GeneralSecondaryStudent` model with full academic/contact profile, linked via FK to settings tables.
  - `settings_app` — Lookup/reference tables: `Nationality`, `Governorate`, `EducationSystem`, `ContactTimeSlot`, `EnglishLevel`.
  - `core` — Shared mixins, utilities, constants used across apps.
- **API routes:** `/api/auth/`, `/api/students/`, `/api/settings/`, `/admin/`, `/media/`
- **JWT config:** Access token = 1 day, Refresh token = 30 days. Header: `Authorization: Bearer <token>`.
- **Pagination:** 20 items/page (custom paginator in `project/pagination.py`).
- **Localization:** `LANGUAGE_CODE = 'ar'`, `TIME_ZONE = 'Africa/Cairo'`.
- **Database:** SQLite (`db.sqlite3`) in development. Media uploads go to `/media/`.
- **Environment:** Uses `python-decouple`. Expects `backend/.env` (gitignored): create it with `cp backend/.env.example backend/.env`. `docker compose up` (dev) also needs it.

### Auth Flow
1. User registers → POST `/api/auth/` → account created with `is_active=False` (pending approval)
2. User is redirected to `/pending-approval`
3. Admin approves in Django admin (`/admin/`) by setting `is_active=True`
4. User logs in → POST `/api/auth/login/` → receives JWT access + refresh tokens
5. `baseApi.ts` stores tokens in `localStorage` and handles silent refresh on expiry

### Frontend → Backend Connection
- `VITE_API_URL=http://127.0.0.1:8000` set in `frontend/.env.local`
- `baseApi.ts` reads this env var as the `baseUrl`
- CORS is fully open in development (`django-cors-headers` with `CORS_ALLOW_ALL_ORIGINS = True`)

## Key Conventions

- **Feature-based structure:** New API endpoints → add a slice in `services/`, inject into `baseApi`. New pages → add under `pages/<feature>/`, register in `router/index.tsx`.
- **Client landings with WebGL / canvas effects (standing rule):** wrap every such effect (Three.js, React Three
  Fiber, Spline, Matter.js, any `<canvas>` work) in an error boundary and skip it when WebGL is unavailable
  (no context, disabled GPU, old device), so a failed effect never blanks the page. The Captain English landing
  blanked completely in headless Chrome when its Ballpit effect could not create a WebGL context
  (see docs/WHITE_LABEL_CONFIGURATION.md).
- **shadcn/ui components** live in `components/ui/` and are generated via the shadcn CLI — don't edit them manually unless necessary.
- **Django app structure:** Each app follows the standard pattern: `models.py`, `serializers.py`, `views.py`, `urls.py`, `admin.py`, `choices.py`, `constants/`, `migrations/`.
- **Postman collection** for backend API testing: `backend/captain_english_postman_collection.json`.
