# Product Requirements Document
## Captain English — English Learning Platform

**Version:** 1.0  
**Date:** June 2026  
**Prepared for:** Client Review  
**Status:** Implemented & Live

---

## 1. Executive Summary

Captain English is a full-featured English learning platform built specifically for Egyptian secondary school students (الثانوية العامة), IG students, and adult learners. The platform provides a structured course delivery system, a live assessment engine, parent monitoring dashboards, and a comprehensive admin panel — all with native Arabic (RTL) support.

The system consists of three interconnected applications:

| App | Audience | URL |
|---|---|---|
| Student Portal | Students & Parents | `localhost:5173` |
| Admin Dashboard | Staff & Admins | `localhost:5174` |
| Backend API | Internal | `localhost:8000` |

---

## 2. User Roles

### 2.1 Student
Registers on the platform, browses courses assigned to their education system, watches lectures, downloads documents, and takes quizzes and exams. Students go through an approval workflow before gaining full access.

### 2.2 Parent (ولي الأمر)
Linked to their children by phone number. Has a dedicated monitoring dashboard to track course progress, attendance, quiz scores, and study behavior — without the ability to interact with course content.

### 2.3 Staff / Admin
Manages the full backend: approves student registrations, creates and organizes course content, manages staff accounts, and monitors platform-wide analytics and student behavior reports.

---

## 3. Student Types

The platform supports three distinct registration tracks, each with its own form, required documents, and profile fields:

| Type | Description |
|---|---|
| **General Secondary** (ثانوية عامة) | Main track. Captures full academic profile, family contacts, documents (national ID, birth certificate), and education system. |
| **IG Student** | International General Certificate track. Simpler profile with WhatsApp contact and identity documents. |
| **Adult Learner** | Non-school learners. Captures English level, learning goals, and occupation. |

---

## 4. Feature Specifications

---

### 4.1 Landing Page & Marketing

The public-facing landing page is designed to convert visitors into registered students. It includes:

- **Hero section** with 3D animated canvas (Three.js / React Three Fiber)
- **Skills section** showcasing platform capabilities
- **Vocabulary section** previewing content
- **Lecture section** highlighting sample course content
- **Grades section** with grade-card selection (primary and secondary levels)
- **Globe canvas** — interactive 3D world element
- **Hyperspeed section** — immersive animated transition
- **Call-to-action section** with registration prompt
- **Responsive navbar** with theme toggle (light/dark mode)
- **Footer** with navigation links

---

### 4.2 Registration & Approval Workflow

**Registration:**
- Multi-step form adapts based on selected student type
- Fields include: full name (4 parts), age, gender, nationality, governorate, academic grade, school name, education system, contact details (personal, father, mother), preferred contact time slot
- Document uploads: birth certificate, national ID, and (for non-Egyptian students) residence permit, passport copy, nationality document
- Parent accounts are automatically created and linked via father/mother phone numbers

**Approval Flow:**
1. Student submits registration → account created as `inactive`
2. Student is redirected to a "Pending Approval" status page
3. Admin reviews profile and uploaded documents in the dashboard
4. Admin clicks Approve or Reject
5. On approval, student gains full access to the platform

---

### 4.3 Authentication

- **Login identifier:** Phone number (not email)
- **User types:** Student and Parent have separate login tabs
- **Token-based auth:** JWT with 1-day access tokens and 30-day refresh tokens
- **Silent refresh:** Expired tokens are refreshed automatically in the background — users are never interrupted mid-session
- **Logout:** Token blacklisting on the server

---

### 4.4 Course System

Courses are organized in a tree structure: **Course → Modules → Sub-Modules → Content Items**

#### Course
- Title, description, thumbnail image
- English level assignment (Beginner / Intermediate / Advanced)
- Education system targeting (specific systems or "for all systems")
- Active/inactive flag and ordering

#### Module
- Nested modules supported (unlimited depth)
- Title and description per module
- Ordering control

#### Content Item Types

| Type | Details |
|---|---|
| **Lecture** | Title, description, duration (minutes), video source (YouTube embed, Vimeo embed, or uploaded MP4 file), external URL option |
| **Document** | Title, description, uploaded file (PDF, etc.) with download support |
| **Assessment** | Type: Exam or Quiz. Optional time limit. Full question bank. |

---

### 4.5 Assessment Engine

The assessment system supports timed exams and quizzes with four question types:

| Question Type | Description |
|---|---|
| **Single Choice** | One correct answer from a list |
| **True / False** | Binary answer |
| **Multiple Choice** | Multiple correct answers |
| **Rewrite** | Open-ended text response (manually reviewed) |

**Student Assessment Experience — 3 phases:**

**Phase 1 — Start Screen**
- Displays question count, time limit, and instructions before the student begins

**Phase 2 — Active Assessment**
- Sticky header with live countdown timer (turns red when < 2 minutes remain)
- Question grid sidebar for quick navigation and status overview
- Mark-for-review flag per question
- Navigation via previous/next buttons or grid clicks
- Progress bar showing answered vs. total
- Submit control with confirmation

**Phase 3 — Results Screen**
- Score displayed as percentage with visual ring indicator
- Pass/fail feedback
- Full answer review: correct answers highlighted, student's choices shown
- Option to retry or return to course

**Attempt Tracking:**
- Each submission stored with full question context (question text, choices, student answer, correct answer)
- Score, duration, and submission timestamp recorded per attempt
- History accessible via the parent dashboard

---

### 4.6 Student Dashboard

After login, students land on a personal dashboard showing:

- **Stat cards:** Completed courses, active courses, saved videos
- **Progress widget:** Circular progress indicator for overall completion
- **Activity chart:** Weekly bar chart comparing current week vs. last week
- **Suggested courses:** 3-course carousel with a link to the full course catalog

---

### 4.7 Course Browsing & Learning

**Courses Page:**
- Grid layout of all courses available to the student's education system
- Search by title or description
- Loading, error, and empty states handled gracefully

**Course Detail Page:**
- Course thumbnail, title, description, and badges (English level, education system, "for all systems")
- Full module tree with expand/collapse per module
- Content items listed within each module with type indicators
- Duration badge on lectures, file status on documents, type/time limit on assessments

**Lecture Page:**
- Video player supporting YouTube, Vimeo, and HTML5 video
- Lecture title, description, duration badge
- Breadcrumb navigation back to the course

**Document Page:**
- File viewer for course documents
- Download button

---

### 4.8 Parent Dashboard

Parents can monitor their children's activity in detail. If a parent has multiple children, they use a student selector at the top.

**Overview Cards:**
- Last login time
- Total sessions
- Courses visited
- Total watch time

**Lecture Progress:**
- Per-course breakdown of watched vs. unwatched lectures
- Visual progress bar with legend

**Course Progress:**
- Grid of enrolled courses with circular progress percentage and completion metrics per course

**Activity Charts:**
- **Weekly activity chart:** 7-day view with sessions vs. page views per day
- **Hourly heatmap:** 6am–midnight × last 30 days, showing peak engagement hours

**Assessment Results:**
- Tabs: All / Exams / Quizzes
- Per-attempt cards with: assessment name, score, date, duration
- Expandable answer review per attempt (student answer vs. correct answer)

---

### 4.9 Behavior Tracking & Analytics

Every student session is tracked transparently to generate accurate engagement data.

**Session-Level Tracking:**
- Session start and end timestamps
- Total idle time (seconds)
- Page views per session
- User agent and IP address

**Event-Level Tracking (20+ event types):**

| Category | Events |
|---|---|
| Navigation | `page_view`, `scroll` |
| Session | `session_start`, `session_end` |
| Idle | `idle_start`, `idle_end` |
| Video | `video_play`, `video_pause`, `video_seek`, `video_complete` |
| Assessment | `quiz_start`, `quiz_submit`, `exam_start`, `exam_submit` |
| Engagement | `click`, `tab_blur`, `tab_focus`, `copy_text` |
| Security | `screenshot_attempt`, `devtools_open`, `right_click` |

All events carry a metadata payload and are indexed for fast querying.

---

### 4.10 Admin Dashboard

The admin dashboard (`localhost:5174`) is staff-only and provides full platform control.

#### Overview Page
- **Key metrics:** Total students, pending approvals, active courses, sessions today, average idle time
- **Pending approvals list:** 6 most recent with name, grade, phone, and registration date
- Quick-action navigation buttons

#### Student Management
- Full list with filter by approval status (pending / approved / rejected)
- Student detail panel: full profile, academic info, contact details
- Document viewer: birth certificate, national ID, residence permit, passport
- Approve / Reject actions with confirmation

#### Course Management
- Create, edit, delete courses with thumbnail upload
- Module tree editor: add/reorder/delete parent and child modules
- Content management per module: lectures, documents, assessments
- Search across all courses

#### Assessment Management
- Full CRUD for assessments (exams and quizzes)
- Question builder supporting all 4 question types
- Image attachment per question
- Choice management with correct-answer flagging
- `max_selections` setting for multiple-choice questions

#### Staff Management
- Create and manage staff user accounts
- Active/inactive status per staff member

#### Reports
| Report | Description |
|---|---|
| **Idle Time Report** | Students ranked by highest idle time — flags disengaged users |
| **Exam Time Report** | Average time spent per assessment — identifies hard/easy assessments |
| **Watch Time Report** | Total video watch time per student |

#### Settings Management
Full CRUD for all reference data:
- Nationalities
- Governorates
- Education systems
- Contact time slots
- English levels

All settings have Arabic and English names, active flag, and ordering.

---

## 5. Technical Architecture

### Frontend (Student Portal)
- **Framework:** React 19 + TypeScript + Vite
- **Styling:** Tailwind CSS v4 + shadcn/ui (New York style)
- **State / Data:** Redux Toolkit + RTK Query
- **Routing:** React Router v7
- **3D / Animation:** Three.js, React Three Fiber, GSAP, Lenis (smooth scroll), Matter.js, Spline
- **Direction:** RTL (`dir="rtl"`) for Arabic content

### Frontend (Admin Dashboard)
- **Framework:** React + TypeScript + Vite
- **Styling:** Tailwind CSS + shadcn/ui
- **Port:** 5174

### Backend
- **Framework:** Django 6 + Django REST Framework
- **Auth:** `djangorestframework-simplejwt` (JWT)
- **Database:** SQLite (development) — production-ready for PostgreSQL
- **Media:** File uploads served from `/media/`
- **CORS:** Open in development; configurable per environment
- **Localization:** Arabic (`ar`), Cairo timezone (`Africa/Cairo`)
- **Pagination:** 20 items per page

### Security
- JWT token blacklisting on logout
- Admin-only endpoints enforced via DRF permissions
- Student approval gate before platform access
- Behavior event logging includes security events (devtools open, screenshot attempts, right-click, copy)

---

## 6. API Surface Summary

| Prefix | Description |
|---|---|
| `/api/auth/` | Login, token refresh, current user, logout |
| `/api/students/` | Student registration (3 types), approval |
| `/api/courses/` | Course listing, detail, modules, lectures, documents, assessments, submission |
| `/api/settings/` | Nationalities, governorates, education systems, time slots, English levels |
| `/api/tracking/` | Batch event submission, session and event listing |
| `/api/dashboard/` | Full CRUD for all content + analytics stats and reports |
| `/api/parent/` | Parent dashboard analytics endpoint |

---

## 7. Localization

- All UI labels, form fields, validation messages, and navigation are in Arabic
- Right-to-left layout applied globally
- Weekday names, date formatting, and system labels are in Arabic
- All reference data (nationalities, governorates, etc.) has both Arabic and English names
- Admin dashboard supports bilingual display

---

## 8. Delivered Modules Summary

| Module | Status |
|---|---|
| Landing page with 3D animations | ✅ Done |
| Registration (3 student types + document upload) | ✅ Done |
| Admin approval workflow | ✅ Done |
| JWT authentication (student + parent + admin) | ✅ Done |
| Course system (hierarchical modules + 3 content types) | ✅ Done |
| Assessment engine (4 question types, timer, scoring, review) | ✅ Done |
| Student personal dashboard | ✅ Done |
| Parent monitoring dashboard (progress + behavior) | ✅ Done |
| Behavior tracking (20+ event types, session analytics) | ✅ Done |
| Admin dashboard (full CRUD + reports) | ✅ Done |
| Light / Dark mode | ✅ Done |
| Arabic RTL support throughout | ✅ Done |

---

*Document prepared by the development team — Captain English v1.0*
