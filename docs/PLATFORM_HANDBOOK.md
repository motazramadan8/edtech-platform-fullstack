# دليل المنصة (Platform Handbook)

للـ `ops` والسيرفرات بلغة بسيطة، اقرأ [دليل التشغيل](OPERATIONS_GUIDE_AR.md).
> اللقطة الأصلية من 2026-11-26 عند `913876f`. آخر مراجعة للتناقضات: **2026-12-02**.
> حالة السيرفر في §7 بتاريخ آخر فحص أو deploy مسجّل لكل بند.
> الملف ده توثيق بس، مفيش فيه تغيير كود.

**مفتاح الحالة:**
✅ شغال ومتجرب · ⚠️ شغال جزئياً (مكتوب إيه الناقص) · ❌ مش متبني لسه

---

## 1. القصة: إيه اللي اتعمل، بالترتيب

كل خطوة: **إيه** اتعمل، **ليه**، و**إزاي**، مع الـ commits.

### 1.1 نقل الريبو (repo migration) ✅

- **إيه:** عملنا ريبو واحد هو المصدر الوحيد للحقيقة: `edtech-platform-fullstack`. فيه كل تاريخ `captain-english-fullstack`
  لحد `57055a5`، وفوقه الـ client بتاع محمود السعيد كفولدر.
- **ليه:** كان فيه ريبوهين بيتفرعوا عن بعض. أي fix كان لازم يتعمل مرتين، ونسخة محمود كان فيها backend قديم.
- **إزاي:** اتعمل push للـ `main` المحلي (`57055a5`) بالتاريخ كامل، ومعاه الـ tag `remediation-v1` (`b64b667`)
  والفرع `discovery/multi-client`. الفرع ده اتدمج في PR #2 (`3f871f0`). الريبوهين القدام بقوا archived يوم 2026-11-26.
  التفاصيل في `docs/REPO_MIGRATION.md:32-46`، والـ checklist في `docs/REPO_MIGRATION.md:152-160`.

### 1.2 فولدر محمود السعيد (client folder) ✅ (⚠️ بيانات التواصل لسه placeholder)

- **إيه:** `clients/mahmoud-elsaeed/` فيه `brand.ts` و `Landing.tsx` و `landing/`، وأصوله في `clients/mahmoud-elsaeed/public/student/` (الـ app) و `public/dashboard/` (الـ favicon بتاع الـ dashboard).
- **ليه:** موديل الريبو: كل معلم فولدر على `main`، مش branch.
- **إزاي:** commit `95fc6c8`، ودخل في PR #1 (`09928a9`). اتنقلت ملفات الـ client والأصول بس، مش الـ backend القديم
  (`docs/REPO_MIGRATION.md:100-106`).
- ⚠️ بيانات التواصل لسه وهمية: `clients/mahmoud-elsaeed/brand.ts:8-9` (`TODO(client)`).

### 1.3 إصلاح الـ dedupe ✅

- **إيه:** `resolve.dedupe` في `frontend/vite.config.ts:37` (وفي الـ dashboard `dashboard/vite.config.ts:24`).
- **ليه:** فولدرات الـ clients برا `frontend/`، فلما الـ landing بتاع محمود عمل `import "motion/react"` الـ build وقع
  بـ `failed to resolve import`. الـ `node_modules` موجودة جوا `frontend/` بس.
- **إزاي:** الـ dedupe بيخلي المكتبات المشتركة تتحل من الـ `node_modules` بتاعة التطبيق. commit `0fb3b02`.
  القاعدة: أي مكتبة الـ client بيستخدمها لازم تكون في `frontend/package.json` **وكمان** في الـ `dedupe`
  (`docs/REPO_MIGRATION.md:121-123`).

### 1.4 Tailwind source plugin (ليه Option B) ✅

- **إيه:** plugin اسمه `clientTailwindSource` موجود في `frontend/vite.config.ts:12-24`.
- **ليه:** Tailwind v4 بيدوّر على الـ classes جوا `frontend/` بس، فـ landing محمود كان طالع من غير ستايل.
  - **Option A:** `@source` ثابت على `clients/` كلها. المشكلة إن كل build هياخد classes كل الـ clients.
  - **Option B (اللي اخترناه):** plugin يضيف `@source` على **فولدر الـ client المختار بس**. كده classes الـ clients
    التانيين عمرها ما تدخل build مش بتاعها، والكود مفيهوش أي اسم client (التعليق في `frontend/vite.config.ts:13-15`).
- **إزاي:** الـ plugin بيقارن الـ id من غير الـ query string، وبيحوّل الـ path لـ forward slashes (`frontend/vite.config.ts:17,22`).
  commit `56463bd`.
- الـ staff dashboard مفيهوش الـ plugin ده (`dashboard/vite.config.ts:13`). ⚠️ لو أي client عمل components للـ dashboard
  هيحتاج نفس الـ plugin (`docs/REPO_MIGRATION.md:182`).

### 1.5 الـ theming tokens وإثبات إن Captain English متغيرش ولا pixel ✅ (للتطبيق بتاع الطالب)

- **إيه:** كل لون في الـ student app بقى CSS variable، وقيمته الـ default موجودة في `frontend/src/index.css`
  (`:root` في `:54`، `.dark` في `:123`، والتعليق في `:19-21`). الـ client يقدر يغيّر أي variable من
  `colors.theme` (`clients/brand.types.ts:45-75`).
- **ليه:** قبلها لو بنيت بـ `VITE_CLIENT=mahmoud-elsaeed` الـ landing بس كان بألوانه، وباقي التطبيق كان navy/silver بتاع Captain.
- **إزاي:**
  - `clients/vite-brand-plugin.ts:28-42` (`themeCss`) بيكتب `<style id="brand-theme">` في `index.html` بتاع الطالب **بس**
    (`clients/vite-brand-plugin.ts:51`).
  - `cssValue` بيرفض أي قيمة فيها `< > { } ;` (`clients/vite-brand-plugin.ts:11-14`).
  - tokens جديدة:
    - `--sidebar` (`frontend/src/index.css:79`)
    - `--input-border` (`frontend/src/index.css:78`)
    - `--status-*` (`frontend/src/index.css:117`)
    - `--color-cover-1..3` (`frontend/src/index.css:14-16`)
  - الخطوط: `--font-body` / `--font-display` من `brand.fonts` (`clients/vite-brand-plugin.ts:31-32`).
  - Commits:
    - `12fb2c9`, `6cf54d7`, `e953323`, `0ca2fe5`, `73ba1ff`: tokens الـ theme والـ components اللي بتستخدمها.
    - `c838fc6`: Captain بيعلن نفس قيمه الحالية بالظبط.
    - `1986ecc`: الـ theme بتاع محمود.
  - كله في PR #3 (`7f52ca2`).
- **الإثبات:**
  - Headless Chrome على 1440×900، قبل (`3f871f0`) وبعد التغيير.
  - النتيجة: **0 pixel متغير** و computed styles متطابقة لكل عنصر في 12 صفحة/وضع
    (landing، login، register، dashboard، course، account؛ light و dark).
  - شريط واحد من رسم الـ activity في الـ dashboard اتغطى (mask)، لأنه demo data بتتغير مع كل login.
  - الـ build النهائي byte-identical، والـ CSS اللي على السيرفر sha256 بتاعه نفس الـ build المتجرب (PR #3 description).
  - ⚠️ ملفات الـ screenshots والسكريبتات كانت على الجهاز المحلي (scratchpad) ومش في الريبو، يعني الإثبات مش قابل للإعادة من الريبو لوحده.

### 1.6 فحص الألوان اللي بيوقف الـ CI (blocking colour check) ✅

- **إيه:** `scripts/check-hardcoded-colors.mjs` كـ job اسمه `hard-coded colours (frontend)` (`.github/workflows/ci.yml:57-66`).
- **ليه:** عشان محدش يرجّع لون ثابت (hex) في الـ student app ويكسر الـ theming للـ clients التانيين.
- **إزاي:** بيفشل لو لقى أي حاجة من دول (`scripts/check-hardcoded-colors.mjs:24-29`):
  - hex أو `rgb()` / `hsl()`؛
  - classes بأسماء Captain (`chosen-blue`، `concrete-white`، `maya`)؛
  - ألوان Tailwind غير ألوان الحالة.

  الاستخدامات القديمة متجمدة بعدد أقصى لكل ملف، ولكل واحدة سبب مكتوب (`scripts/hardcoded-colors.allowlist.mjs:14-57`). commit `cd08533`.

### 1.7 إصلاح الـ scroll الأفقي في landing محمود ✅

- **إيه:** `relative overflow-x-clip` على section الـ testimonials (`clients/mahmoud-elsaeed/landing/Sections.tsx:101`).
- **ليه:** كان فيه 1px scroll أفقي في كل المقاسات (375 و 768 و 1440 و 1920). السبب `h2` واخد `sr-only` جوا section مش positioned.
- **إزاي:** الإصلاح جوا فولدر الـ client، والـ core متلمسش. commit `afdfa79`.

### 1.8 الـ fallback بتاع "CE" في الـ header ✅

- **إيه:** الـ avatar بقى بياخد آخر رقمين من التليفون، أو أول حرف من الاسم، أو أيقونة `UserRound`
  (`frontend/src/components/dashboard/DashboardHeader.tsx:35-36,81`).
- **ليه:** الأحرف "CE" (Captain English) كانت مكتوبة ثابتة في الـ core، فكانت بتظهر لأي client. ده كسر للقاعدة الذهبية.
- **إزاي:** commit `cd28aa5` (PR #3).

### 1.9 Deploy Captain English من الريبو الجديد ✅

- **إيه:** السيرفر انتقل من `57055a5` لـ `7f52ca2` يوم 2026-11-26.
- **ليه:** عشان السيرفر يتبع المصدر الوحيد.
- **إزاي:**
  - backup الأول (`/root/backups/predeploy-20261126-153216`).
  - الكود اتبعت كـ git bundle، لأن السيرفر مفيهوش GitHub credential.
  - الـ `origin` اتغير للريبو الجديد من غير token.
  - اتعمل recreate للـ `frontend` و `dashboard` بس، وخد 3 ثواني.
  - السجل في صفّ النشر الأول يوم ٢٦ نوفمبر في سجل النشر، والـ commit `290d4a9` (PR #4، `3079c91`).

### 1.10 الـ nginx catch-all ✅ (متأكد منه على السيرفر 2026-11-26)

- **إيه:** `/etc/nginx/sites-available/00-default-deny` شغال كـ `default_server`:
  - على port 80 بيرد `444` (بيقفل الاتصال من غير رد)؛
  - على 443 فيه `ssl_reject_handshake on`.
- **ليه:** كان فيه حوالي 600 `DisallowedHost` في اليوم من scanners بيضربوا الـ IP على طول، والطلبات دي كانت بتوصل Django.
- **إزاي:** backup `/root/backups/nginx-20261126-155446`، وبعدين `nginx -t` وبعدين reload. بعد التغيير: 0 `DisallowedHost`.
  السجل في صفّ متابعة النشر يوم ٢٦ نوفمبر في سجل النشر، والـ commit `28b5afd` (PR #5، `913876f`).

### 1.11 تغيير الـ SECRET_KEY ✅ (متأكد منه على السيرفر 2026-11-26)

- **إيه:** `SECRET_KEY` جديد طوله 64 حرف (`token_urlsafe`) ومفيهوش `$`.
- **ليه:** القديم كان فيه `$` من غير escape، فـ Compose كان بيشيل حتتين منه، والطول الفعلي كان 39 بس
  (الملاحظة في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3.1).
- **إزاي:**
  - backup الأول (`/root/backups/secretkey-20261126-155522`).
  - recreate للـ `django` و `worker`، والـ API رجع بعد حوالي 15 ثانية.
  - **التأثير:** كل المستخدمين اتعملهم logout مرة واحدة. مفيش بيانات متخزنة معتمدة على المفتاح، لأن مفاتيح الـ HLS عشوائية لكل فيديو.
  - السجل في صفّ متابعة النشر يوم ٢٦ نوفمبر في سجل النشر.

### 1.12 صلاحيات الـ backups ✅ (اتعمل النهارده 2026-11-26)

- **إيه:** بقت `700` لكل الفولدرات و `600` لكل الملفات جوا `/root/backups`.
- **ليه:** كان فيه 66 حاجة صلاحياتها مفتوحة (53 ملف `644` و 13 فولدر `755`)، وفيهم نسخ من `.env.prod` القديمة.
- **إزاي:** `find -type d` / `-type f` + `chmod`. الـ 3 symlinks اللي بتشاور على nginx الحي فضلت زي ما هي.
  ملفات `/etc/nginx` نفسها لسه `644`، و `nginx -t` نجح.

---

## 2. إزاي المنصة شغالة

### 2.1 موديل الريبو ✅

- **الـ clients فولدرات، مش branches.** كل معلم = `clients/<slug>/` (`docs/REPO_MIGRATION.md:8`).
- **`main` فيه الـ core وكل الـ clients.** الـ release بيتبني من tag، وكل سيرفر بيشغّل الصور بتاعة نسخته (`scripts/release.py`، `plan`).
  إعدادات كل سيرفر بتشمل:
  - قيمة `CLIENT_SLUG` في `.env`؛
  - الـ `.env` بتاع السيرفر نفسه (secrets و hosts). وكمان `client-config.json` للـ flags والإعدادات.
- الـ branches قصيرة العمر وللمراجعة بس: `client/<slug>`، `feat/...`، `fix/...` (`docs/REPO_MIGRATION.md:14-16`).
- **Stack واحد لكل client:** `docker-compose.prod.yml:1` = "one stack per client". يعني لكل معلم:
  - DB خاصة بيه (`pgdb`، `docker-compose.prod.yml:4-17`)؛
  - media خاصة بيه (`./backend/media`، `docker-compose.prod.yml:39`).

| المعلم | الفولدر | `CLIENT_SLUG` | السيرفر |
|---|---|---|---|
| Mohamed Awad (Captain English) | `clients/captain-english/` | `captain-english` | VPS `/opt/captain-english` ✅ |
| Mahmoud El-Saeed | `clients/mahmoud-elsaeed/` | `mahmoud-elsaeed` | ❌ مفيش سيرفر لسه |

### 2.2 رحلة `VITE_CLIENT` من الأول للآخر

```mermaid
flowchart TD
  A["server .env: CLIENT_SLUG"] --> K
  R["release: clients/slug/build.json"] --> B["scripts/release.py: plan<br/>build args VITE_CLIENT, VITE_API_URL"]
  B --> C["docker/frontend/Dockerfile.prod:12,16-17<br/>COPY ./clients /clients<br/>ENV VITE_CLIENT"]
  B --> C2["docker/dashboard/Dockerfile.prod:16-17"]
  C --> D["frontend/vite.config.ts:8-10<br/>clientDir = ../clients/VITE_CLIENT<br/>import BRAND from brand.ts"]
  C2 --> D2["dashboard/vite.config.ts:8-10"]
  D --> E["alias @client → clientDir<br/>frontend/vite.config.ts:40"]
  D --> F["clientTailwindSource<br/>@source selected client only<br/>frontend/vite.config.ts:18-24"]
  D --> G["brandHtml(BRAND, 'student')<br/>clients/vite-brand-plugin.ts:44-64"]
  D2 --> G2["brandHtml(BRAND, 'admin')<br/>no brand-theme style"]
  E --> H["import LandingPage from @client/Landing<br/>frontend/src/router/index.tsx:2"]
  E --> I["import BRAND from @client/brand<br/>siteConfig.ts, AuthLogo, Sidebar, Guards…"]
  G --> J["index.html: lang, title, favicon, description,<br/>brand-tokens + brand-theme styles"]
  H & I & F & J --> K["dist/ static bundle → nginx:alpine container<br/>127.0.0.1:8080 (frontend) / 8081 (dashboard)"]
  A -.->|"DEPLOY_CLIENT_SLUG"| L["backend/project/settings.py: CLIENT, FLAGS"]
  N["client-config.json"] --> L
  L --> M["GET /api/client-config/<br/>backend/core/views.py:9-20"]
```

ملاحظات:
- الـ brand بيتحدد وقت بناء الصورة. على السيرفر، Compose بيختار الصورة الجاهزة باسم الـ client والـ version.
- لو `VITE_CLIENT` مش موجود، الـ default هو `captain-english` (`frontend/vite.config.ts:8`، `dashboard/vite.config.ts:8`).
- الـ backend بياخد الـ slug من `.env` بتاع Compose: `docker-compose.prod.yml` بيبعته لـ Django كـ `DEPLOY_CLIENT_SLUG`.
  `CLIENT_SLUG` في `backend/.env.prod` مش محتاجينه؛ لو موجود ومختلف، Django بيرفض يشتغل (`backend/project/settings.py`).
- التطبيقين بيقروا الـ flags من `/api/client-config/` عن طريق `useFlag` في `src/lib/flags.ts`. الـ healthcheck بيروح لـ `/api/health/` (`backend/healthcheck.py`، `URL`).

### 2.3 كل field في `brand.ts` وبيستخدم فين

> **تحديث (Epic B):** `brand.features` اتشال من `brand.ts`. الـ features بقت runtime flags (`docs/FEATURE_FLAGS.md`).

العقد (contract) موجود في `clients/brand.types.ts:6-43`.

| Field | تعريفه | بيستخدم فين | الحالة |
|---|---|---|---|
| `name.primary` / `name.accent` | `:9` | `frontend/src/constants/siteConfig.ts:13`، `frontend/src/components/auth/AuthLogo.tsx:13,17`، `frontend/src/components/dashboard/DashboardHeader.tsx:43`، `DashboardSidebar.tsx:66`؛ dashboard: `dashboard/src/components/layout/Sidebar.tsx:78`، `dashboard/src/pages/auth/LoginPage.tsx:120-121,157,308` | ✅ |
| `legalName` / `legalNameEn` | `:11,13` | `frontend/src/constants/siteConfig.ts:10-12` (بيتغير مع اللغة) | ✅ |
| `contact.phone` / `email` | `:14` | `siteConfig.ts:14-15`، `clients/mahmoud-elsaeed/landing/Footer.tsx:23-27` | ✅ |
| `contact.address` / `addressEn` | `:14` | `siteConfig.ts:16-18` | ✅ |
| `contact.whatsapp` | `:14` | لينك واتساب في الصفحات القانونية وفوتر الـ template ومحمود، وبديل للدعم في سايدبار الطالب | ✅ |
| `social` | `:16` | الروابط اللي متحددة بتظهر في الصفحات القانونية وفوتر الـ template ومحمود. فوتر Captain لسه فيه روابط ثابتة | ✅ |
| `supportUrl` | `:18` | لينك الدعم في الصفحات القانونية وسايدبار الطالب | ✅ |
| `meta.title` / `adminTitle` | `:17` | `clients/vite-brand-plugin.ts:49,54` | ✅ |
| `meta.description` | `:17` | `clients/vite-brand-plugin.ts:58` | ✅ |
| `meta.lang` | `:17` | `clients/vite-brand-plugin.ts:53` | ✅ |
| `meta.dir` | `:17` | `clients/_template/Landing.tsx:11` بس. الـ `dir` الحقيقي بيتحدد من اللغة (`frontend/src/i18n/index.ts:32`) | ⚠️ الـ core مش بيقراه |
| `assets.favicon` | `clients/brand.types.ts` | `brandHtml` في `clients/vite-brand-plugin.ts` للتطبيقين، ومحمود عنده `public/dashboard/favicon.svg` | ✅ |
| `assets.logoDark` | `:19` | `frontend/src/components/dashboard/DashboardSidebar.tsx:65` | ✅ |
| `assets.iconmark` | `:19` | `frontend/src/components/auth/AuthLogo.tsx:12` | ✅ |
| `colors.primary` / `secondary` / `accent` | `:25` | `--color-atlantic` / `--color-astral` / `--color-gold` في `brand-tokens` (`clients/vite-brand-plugin.ts:59-61`)، ودول variables مستخدمة في `frontend/src/index.css:9-12` | ✅ (student app) |
| `colors.theme` | `:25,70-75` | `clients/vite-brand-plugin.ts:28-42`، للـ student app بس | ✅ |
| `fonts.body` / `display` | `:27` | `--font-body` / `--font-display` (`vite-brand-plugin.ts:31-32`) | ✅ (student app) |
| `fonts.googleFontsHref` | `:29` | الـ plugin بيضيف لينك Google Fonts في تطبيق الطالب لو متحدد. الـ dashboard ليه خطوطه (Alexandria وMarion)، فلينك خطوط الـ brand كان هيحمّل خطوط مش بيستخدمها | ✅ |
| `currency.code` / `symbolAr` | `:31` | أسعار الطالب وتعليمات الدفع بتعرض الرمز بالعربي والكود بالإنجليزي، وصفحة طلبات الـ dashboard بتعرض الكود | ✅ |
| `copy.teamName` | `:40` | `frontend/src/pages/dashboard/CheckoutPage.tsx:106`، `OrdersPage.tsx:70` | ✅ |
| `copy.rightsYear` | `:41` | `DashboardSidebar.tsx:128`، `clients/mahmoud-elsaeed/landing/Footer.tsx:41` | ✅ |

### 2.4 الـ staff dashboard بيتبع إيه من الـ brand ⚠️

الـ dashboard بياخد من الـ brand الحاجات دي بس:
- الاسم: `dashboard/src/components/layout/Sidebar.tsx:78` و `dashboard/src/pages/auth/LoginPage.tsx:120-121,157,308`؛
- كود العملة في صفحة الطلبات؛
- العنوان `adminTitle`، والـ favicon، و `lang`، والـ description: من الـ plugin بـ `variant "admin"` (`clients/vite-brand-plugin.ts:49-58`).

اللي مش بيتبعه:
- **مفيش `brand-theme`** في الـ dashboard (`clients/vite-brand-plugin.ts:50-51`).
- الـ `brand-tokens` بيتكتبوا، بس مفيش ولا ملف في `dashboard/src` بيقرا `--color-atlantic`.
- الـ dashboard ليه design system خاص بـ Captain (`dashboard/src/index.css:6,23`)، وفيه ألوان ثابتة كتير
  (مثلاً `#C9A227` في `dashboard/src/pages/auth/LoginPage.tsx:121`).

النتيجة: dashboard محمود هيطلع بالاسم بتاعه، بس **بألوان Captain** (`docs/REPO_MIGRATION.md:177-180`).

### 2.5 القاعدة الذهبية وسلّم القرار

**القاعدة الذهبية:** الـ core عمره ما يعرف أسماء الـ clients. مفيش `if client == ...` في أي كود مشترك (`docs/REPO_MIGRATION.md:216`).

سلّم القرار: اختار **أقل** مستوى يحل الطلب (`docs/REPO_MIGRATION.md:204-220`).

| المستوى | نوع الطلب | يروح فين | موجود النهارده؟ |
|---|---|---|---|
| 1 | هوية: landing، ألوان، لوجو، نصوص | `clients/<slug>/` | ✅ |
| 2 | قيمة المعلم يغيرها بنفسه | setting في الـ DB، يتعدل من الـ dashboard | ⚠️ بعض الإعدادات بس |
| 3 | تشغيل/قفل feature موجودة | flag في config الـ client | ✅ registry واحد في `backend/core/flags.py` |
| 4 | feature جديدة | في الـ core، ورا flag **مقفول by default** | ✅ (§6) |
| 5 | حاجة خاصة بمعلم واحد بس | extension: الواجهة في `clients/<slug>/`، والـ backend في `extensions/<slug>/` | ❌ مفيش extension point ولا فولدر `extensions/` |

---

## 3. إضافة client جديد النهارده (قبل الـ control plane)

⚠️ تجهيز فولدر المعلم لسه يدوي؛ تجهيز مستخدم العمليات والـ deploy ليهم سكريبتات في `scripts/server/`.

**أ) في الريبو (على جهازك):**

```bash
git checkout main && git pull --ff-only
git checkout -b client/<slug>
cp -r clients/_template clients/<slug>
```

1. عدّل `clients/<slug>/brand.ts`، كل field:
   - `name` و `legalName` و `contact` و `social` و `supportUrl` و `currency` و `meta`؛
   - `assets` و `colors` و `colors.theme` و `fonts`؛
   - `copy`. الـ flags بتتظبط في ملف السيرفر (§6).

   كل قيم الـ template placeholders محايدة ("Your Brand"، `example.com`، أرقام أصفار)، فلازم تغير كل قيمة.
   النصوص الخاصة بالـ client (زي نصوص الـ landing) تتحط في `clients/<slug>/i18n/{ar,en}.json`، مش في `frontend/src/i18n/locales/`.
2. الـ landing: إما تسيب `Landing.tsx` بتاع الـ template (generic)، أو تعمل landing خاص جوا `clients/<slug>/`.
3. الأصول (logo و favicon و صور):
   - بدّل الـ placeholders اللي في `clients/<slug>/public/student/` (الـ app) و `clients/<slug>/public/dashboard/favicon.svg` (الـ dashboard)؛
   - الملفات بتتخدم من أول الموقع (`public/student/logo.svg` ← `/logo.svg`)، والـ build بيفشل لو مسار في `brand.assets` ملوش ملف.
4. أي مكتبة الـ landing بيعملها import لازم تكون في `frontend/package.json` وفي `dedupe` (`frontend/vite.config.ts:37`).
5. اتأكد محلياً:

   ```bash
   cd frontend && VITE_CLIENT=<slug> npm run dev       # شوف الـ landing والتطبيق light/dark
   VITE_CLIENT=<slug> npx vite build
   npx tsc -b && npm test
   cd .. && node scripts/check-hardcoded-colors.mjs
   cd dashboard && VITE_CLIENT=<slug> npx vite build
   ```
6. افتح PR، واستنى الـ CI يبقى أخضر، وبعدين merge.
   الـ CI بيعمل type-check وbuild للتطبيقين لكل client، وبيفحص عزل الأصول (`.github/workflows/ci.yml`، `web`).

> **تحديث (Epic F):** `DEPLOY.md` بقى بيشاور على عقد السيرفر. مواصفات السيرفر الجديد في `docs/SERVER_CONTRACT.md`، واللي المعلم يشتريه في `docs/VPS_SPEC.md`. الخطوات اللي تحت هي الطريقة القديمة (build على السيرفر)، ولـ `DEPLOY.md` القديم: `git show 3cad9ec:DEPLOY.md`.

**ب) السيرفر (VPS جديد لكل معلم):** اتبع `docs/SERVER_CONTRACT.md` §§1–9. المثال اللي تحت سجل للطريقة القديمة قبل صور الـ release.
- نقل الكود بالـ deploy key أو git bundle موجود في القسم التاريخي من الـ runbook.

```bash
# DNS: A records للـ @ و dashboard و api، و CNAME للـ www (DEPLOY.md:20-31)
apt update && apt upgrade -y && apt install -y ufw nginx certbot python3-certbot-nginx git
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw enable
curl -fsSL https://get.docker.com | sh
mkdir -p /opt/<slug> && cd /opt/<slug> && git clone <repo-url> .
cp .env.prod.example .env                     # DB_* و PUBLIC_API_URL و CLIENT_SLUG=<slug>
cp backend/.env.prod.example backend/.env.prod
# backend/.env.prod: SECRET_KEY (من غير '$'، أو اكتب كل '$' كـ '$$')، ALLOWED_HOSTS، CORS_ALLOWED_ORIGINS،
#   CSRF_TRUSTED_ORIGINS، NUM_PROXIES=1، CLIENT_SLUG=<slug>، CLIENT_BRAND_NAME، CLIENT_LEGAL_NAME، PAYMENT_*، FEATURE_*
#   (القائمة كاملة في docs/TESTING_AND_DEPLOYMENT_GUIDE.md §3.1)
docker compose -f docker-compose.prod.yml config --quiet   # لو فيه تحذير عن متغير فاضي يبقى فيه '$' مش متعمله escape
docker compose -f docker-compose.prod.yml build
chown -R 1000:1000 backend/media backend/staticfiles
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml exec django python manage.py createsuperuser
# nginx: انسخ deploy/nginx/*.conf وغيّر /opt/lms لـ /opt/<slug> والـ domains (docs/TESTING_AND_DEPLOYMENT_GUIDE.md §3.2)
# وركّب الـ catch-all من deploy/nginx/00-default-deny.conf (خطوات الـ bootstrap في docs/SERVER_CONTRACT.md §8.2)
nginx -t && systemctl reload nginx
certbot --nginx -d <domain> -d www.<domain> -d dashboard.<domain> -d api.<domain>
# بعد كده شغّل الـ post-deploy checks (دليل النشر §٤) بالـ domains الجديدة
```

للـ VPS الجديد اتبع سياسة SSH والـ backup المحلي والخارجي في عقد السيرفر §§2، 9.

---

## 4. عملية الـ deploy النهارده ومخاطرها

يوم 2026-12-02 كابتن شغّل أول إصدار بالصور، `v1.0.0` من `48ea963`. الخطوات بالتفصيل في الـ runbook §4.

1. قارن الإصدار والـ migrations وحالة العلب والمساحة، وسجّل أعداد الصفوف والملفات قبل التبديل.
2. خُد نسخة في `/root/backups/imagedeploy-<stamp>`، وافحص القاعدة والـ media. انقل ملف القاعدة بس لجهاز المالك وقارن البصمة.
3. ركّب سكربت النشر وملف Compose من التاج، وراجع البصمات وإعدادات الموقع.
4. على ماك المالك اسحب الصور التلاتة بالبصمة من GHCR، وانقلها بـ `docker save` و`docker load`. راجع البصمة والـ labels على السيرفر.
5. شغّل `/usr/local/lib/edtech/deploy.sh` بالتاج، الأول `--dry-run` وبعدين النشر. مع الصور المحلية دخله من `/dev/null`.
6. راجع النتيجة وصحة العلب والموقعين والـ API والفيديو والسجلات، وقارن أعداد الصفوف والملفات.
7. بعد نجاح الفحص، لو سكربت النسخ اتغير ركّب نسخة التاج وشغّلها مرة. سجّل النتيجة في صف جديد في سجل النشر.
   التشغيلة دي كمان بتمسح النسخ القديمة حسب قاعدة الاحتفاظ: على كابتن مسحت `predeploy-20261127-101541` (و`nightly-20261126-194341`). الفولدرات اللي اسمها `imagedeploy-*` عمرها ما بتتمسح.

**مخاطر التشغيل:**

| الخطر | التفاصيل | الحالة |
|---|---|---|
| تشغيل النشر | المالك بيبدأ السكربت؛ حساب `edtech-ops` مش متركّب والـ control plane لسه متعملش | ⚠️ |
| downtime | في أول تبديل الـ API وقف حوالي ١٨ ثانية والموقعين حوالي ٥ ثواني. القاعدة وRedis فضلوا شغّالين | ⚠️ |
| الـ migrations | السكربت بيفحص التوافق وبيطبّق التغييرات قبل التبديل؛ راجع كود الخروج | ⚠️ |
| استرجاع الـ DB | لو اضطرينا نرجّع الـ dump، أي داتا اتكتبت بعده بتضيع. رجوع الكود لوحده بيسيب الـ DB زي ما هي (§5) | ⚠️ |
| مفيش staging | مفيش بيئة تجربة قبل الـ production | ❌ |
| الـ CI مش إجباري | الريبو private على plan مجاني، والـ branch protection مش متاح (GitHub رد 403 في فحص 2026-11-26). "merge لما الـ CI يبقى أخضر" اتفاق بس، مش قاعدة مفروضة | ⚠️ |
| `$` في الـ env | Compose بيشيله من غير ما يقول (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3.1) | ⚠️ بيتكشف بـ `config --quiet` |
| nginx بيتعدل باليد | الملفات managed by Certbot، فمتعملهاش overwrite من الـ template (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3.2) | ⚠️ |
| SSH | السيرفر بيعمل reset للاتصالات لو فيه logins كتير ورا بعض؛ اعمل batch للأوامر في connection واحدة (صفّ النشر الأول يوم ٢٦ نوفمبر في سجل النشر) | ⚠️ |

---

## 5. التحديثات بتوصل للـ clients إزاي، والـ migrations، والـ rollback

**التحديثات:** الـ merge بيدخل `main`؛ المعلم بياخد التغيير لما السيرفر ينزّل release فيها التغيير (عقد السيرفر §7).
- ⚠️ مفيش push تلقائي.
- ⚠️ مفيش مكان واحد يقولك كل سيرفر شغال على أنهي commit. الـ deploy log بيغطي Captain بس (سجل النشر في الـ runbook).
- آخر إصدار على كابتن `v1.0.0`، والنسخة الحالية متسجّلة في `.deploy/current_version`.

**الـ migrations:**
- كل client عنده DB خاصة بيه (`docker-compose.prod.yml:4-17`)، فكل سيرفر بيعمل migrate لوحده قبل التبديل عن طريق `deploy.sh`.
- الـ CI بيتأكد إن الـ migrations كاملة (`.github/workflows/ci.yml:49`)، وبيشغل الـ tests على PostgreSQL 17 بـ `DEBUG=False` (`:47`).
- الـ CI بيفحص الـ migrations الجديدة، وقبل التبديل `deploy.sh` بيشغّل `release_gate` على الـ DB (راجع `docs/MIGRATION_POLICY.md`).

**الـ rollback:** في نشر بعد أول إصدار، لو التبديل فشل والسكربت رجّع الصورة السابقة واتأكد إنها سليمة، بيخرج بـ20. كود 21 معناه مفيش نسخة سابقة أو محاولة الرجوع فشلت.
أول نشر لكابتن ملوش إصدار صور سابق. الـ runbook §5 فيه خطوات استخدام علامات `:rollback-3e415c8` وملف Compose القديم وملف `.env` من النسخة اليدوية، ونقل `.deploy` على جنب ثم `up -d --no-build`.

- النسخ القديمة بصيغة db.sql.gz (قبل 2026-11-26) اتمسحت كلها. كل النسخ الحالية db.dump، واسترجاعها بـ deploy/restore.sh بموافقة المالك الصريحة بس (§5).
- الـ media عمرها ما بتتمسح في الـ deploy. `deploy/restore.sh` موجود لو الملفات باظت (الـ runbook، «Historical rollback»).
- ⚠️ أي داتا اتكتبت بعد الـ deploy (طلبات، دفع، تقدم طلاب) **بتضيع** لو المالك وافق بشكل منفصل على استرجاع الـ DB من الـ dump.

---

## 6. الـ features لكل client النهارده

> **تحديث (Epic B):** الـ switches دي اتنقلت لـ runtime flags في ملف config لكل سيرفر، والـ backend بيطبقها. صفوف الـ flags في الجدول تحت بتحكي الحالة **قبل** Epic B؛ الحالة الجديدة في `docs/FEATURE_FLAGS.md`.

قبل Epic B كان فيه **مكانين** للـ flags، ومكانوش مربوطين ببعض:
1. `brand.features` في الواجهة (`clients/brand.types.ts:29-37`)؛
2. `FEATURE_*` في `backend/.env.prod` (`backend/project/settings.py:267-273`).

| Feature | مكان الـ flag | بيتطبق فين | الحالة |
|---|---|---|---|
| Content protection (الواجهة): ad blocker و download manager و blur | `brand.features.contentProtection` | `frontend/src/components/ContentProtectionGuard.tsx:22,34` | ✅ |
| Content protection (الـ backend): رفض طلبات HLS اللي مش جاية من الـ player | `FEATURE_CONTENT_PROTECTION` | `backend/tracking/protection.py:26` | ✅ |
| Block DevTools | `brand.features.blockDevtools` | `frontend/src/components/DevtoolsGuard.tsx:19` | ✅ |
| Parent dashboard | `FEATURE_PARENT_DASHBOARD` (الـ backend) | `backend/accounts/parent_views.py:35` بيرجّع قائمة فاضية | ⚠️ الواجهة مش بتخفي الصفحة (`frontend/src/router/index.tsx:157`)، و `brand.features.parentDashboard` مش مستخدم |
| Behavior tracking | `FEATURE_BEHAVIOR_TRACKING` | `backend/tracking/views.py:39` | ✅ (كانت `false` قبل الـ hardening؛ سجل 2026-11-26 أكد تشغيلها وتسجيل أحداث فعلية) |
| Student tracks (SCHOOL / IG / ADULT) | `FEATURE_STUDENT_TRACKS` | بيترجع في `backend/core/views.py:18` بس | ⚠️ مش بيتطبق: التسجيل مش بيقراه |
| Cart | `brand.features.cart` | مفيش | ⚠️ متعرف ومش مستخدم، والـ cart دايماً شغال |
| New Year promo في الـ landing | `brand.features.landingNewYearPromo` | مفيش | ⚠️ متعرف ومش مستخدم |
| تعليمات الدفع (InstaPay / wallet) | `settings.payment` أو `PAYMENT_*` | `backend/payments/serializers.py`، `OrderSerializer.get_payment_details` | ⚠️ مفاتيح Captain اتضافت فاضية في الـ hardening يوم 2026-11-26 |
| العملة | `CLIENT_CURRENCY` و `brand.currency` | الـ API بيرجّعها (`backend/core/views.py:14`)، والطالب وطلبات الـ dashboard بياخدوا العملة من الـ brand. أسعار الكورسات وبعض نصوص الـ dashboard لسه ثابتة | ⚠️ |
| بلد التليفون | `CLIENT_PHONE_COUNTRY` | `backend/core/phone.py:38,55` | ✅ |
| `CLIENT_SUPPORT_EMAIL` و `DEFAULT_FROM_EMAIL` | `backend/project/settings.py:259,266` | مفيش كود بيقراهم | ⚠️ متعرفين ومش مستخدمين |
| Error tracking (Sentry) | `SENTRY_DSN` (+ `SENTRY_ENVIRONMENT`، `SENTRY_TRACES_SAMPLE_RATE`) | `backend/core/error_tracking.py` | ⚠️ الكود جاهز و `sentry-sdk` في الـ requirements (G4)، بس مقفول لحد ما `SENTRY_DSN` يتحط. يوم 2026-12-02 المفتاح مكنش موجود على كابتن (§7) |

---

## 7. الـ Ops النهارده (Captain English VPS، حسب آخر فحص مسجّل)

الفحص الأصلي يوم 2026-11-26 حوالي 18:09 UTC. تحديثات كابتن من فحوصات ١ و٢ ديسمبر و[صف ٢ ديسمبر في سجل النشر](TESTING_AND_DEPLOYMENT_GUIDE.md#deploy-log). كل بند ليه تاريخ آخر فحص.

| البند | الحالة وتاريخها | التقييم |
|---|---|---|
| **الـ containers** | 2026-12-02 — الست علب healthy، والـ worker جاهز والموقعين فتحوا من غير أخطاء. | ✅ |
| **الإصدار والكود** | 2026-12-02 — الإصدار الشغّال `v1.0.0` من `48ea963`. الـ checkout القديم عند `3e415c8`؛ ملف Compose وسكربت النسخ متعدّلين و`.deploy/` خارج git. | ✅ |
| **الـ backups: موجودة** | 2026-12-02 — في `/root/backups`، والاحتفاظ اتطبّق: ٧ ليلي و٣ قبل النشر. النسخة اليدوية خارج التنضيف. الديسك 193 GB، فاضي حوالي 174 GB. | ✅ |
| **الـ backups: صلاحيات** | 2026-11-26 18:09 UTC — بقت `700` / `600` (§1.12) | ✅ |
| **الـ backups: تلقائية** | 2026-11-26 — `/etc/cron.d/lms-backup` الساعة 03:00 بتوقيت السيرفر، ومعاه logrotate. أول dump اتفحص بـ `pg_restore --list` واتجرّب في DB مؤقتة (90/90 مستخدم و64/64 migration)، والـ media كانت 113/113 ملف. | ✅ |
| **الـ backups: برا السيرفر** | 2026-12-02 — ملف القاعدة بتاع النسخة اليدوية اتنقل للماك وبصمته اتراجعت. النسخ الدوري بـ restic لسه مش متظبط. | ❌ |
| **الـ backups: secrets جواها** | 2026-11-26 18:09 UTC — 11 نسخة من `.env` / `.env.prod`، فيها المفتاح القديم وباسوردات الـ DB. محمية بـ `600` | ⚠️ |
| **Monitoring: health** | 2026-12-02 — الفحص الداخلي رجّع `v1.0.0`، القاعدة وRedis سليمين وصفر migrations معلّقة. | ✅ |
| **Monitoring: uptime من برا** | 2026-11-26 18:09 UTC — مفيش متابعة uptime من برا. | ❌ |
| **Error tracking** | 2026-12-02 — `SENTRY_DSN` مش موجود. | ❌ |
| **Logs** | من فولدر كابتن شوف الـ logs بـ `PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml logs`، وبتشمل gunicorn access/error والـ logger اللي اسمه `security`. | ✅ |
| **Logs: rotation** | 2026-11-26 — اتطبّق حد 5 ملفات × 10 MB لكل container من الستة (`json-file`). | ✅ |
| **TLS** | 2026-11-26 18:09 UTC — Certbot timer شغال؛ الشهادة `awaad-english.com` بتنتهي 2027-01-30 (فاضل 64 يوم) | ✅ |
| **Nginx** | 2026-12-01 — الـ catch-all بيأدي نفس وظيفة الـ template؛ الفرق تعليقات وسطرين IPv6، وnginx مش بيسمع على IPv6. النشر سابه زي ما هو. | ✅ |
| **Firewall** | 2026-11-26 — في فحص 18:09 كان المسموح OpenSSH وNginx Full بس. بعده اتطبّق `ufw limit OpenSSH`. | ✅ |
| **Secrets: SECRET_KEY** | 2026-11-26 18:09 UTC — اتغير، 64 حرف (§1.11) | ✅ |
| **Secrets: HSTS** | 2026-12-02 — فحص النشر طلع W004. مفتاح `SECURE_HSTS_SECONDS` موجود وقيمته ما اتقرتش. ترويسة HSTS لسه ناقصة على موقعي الطالب والفريق (C12). | ⚠️ |
| **Access: SSH key** | 2026-11-26 — مفتاح الـ load test اتشال من root؛ الدخول بالمفتاح شغال لـ `deploy`. | ✅ |
| **Access: password** | 2026-11-26 — دخول root بالـ SSH مقفول (`PermitRootLogin no`). الباسورد مقفول بصفة عامة، والاستثناء لـ `deploy` بس؛ الـ sudo بيطلب باسورده. | ✅ |
| **Access: brute force** | 2026-11-26 — fail2ban شغال بـ jail اسمه `sshd`، مع `mode = aggressive` و `bantime.increment`. | ✅ |
| **Updates** | 2026-11-26 18:09 UTC — `unattended-upgrades` active | ✅ |

**الـ backups وقت فحص 2026-11-26 حوالي 18:09 UTC، قبل الـ hardening:**

| الفولدر | الحجم | التاريخ (توقيت السيرفر +01:00) | فيه إيه |
|---|---|---|---|
| `predeploy-20261120-140757` | 68M | 2026-11-20 14:08 | `db.sql.gz` (plain SQL)، `media.tgz`، `.env`، `.env.prod`، nginx، `README` |
| `predeploy-20261122-114656` | 68M | 2026-11-22 11:47 | `db.dump`، `media.tgz`، env، nginx، `previous_commit` = `51329e9` |
| `predeploy-20261124-195537` | 98M | 2026-11-24 19:55 | نفس اللي فوق، و `previous_commit` = `752dcdd` |
| `predeploy-20261125-175250` | 175M | 2026-11-25 17:53 | نفس اللي فوق، و `previous_commit` = `df667fd` |
| `predeploy-20261126-153216` | 175M | 2026-11-26 15:33 | نفس اللي فوق، و `previous_commit` = `57055a5` (`LATEST`) |
| `nginx-20261126-155446` | 36K | 2026-11-26 15:54 | `conf.d`، `sites-available`، `sites-enabled` (فيها 3 symlinks) |
| `secretkey-20261126-155522` | 8K | 2026-11-26 15:55 | `.env.prod` القديم (فيه المفتاح القديم) |

بعد الفحص، أول نسختين في الجدول اتمسحوا بعد تجربة الـ restore (سجل الـ hardening يوم 2026-11-26). الـ `media.tgz` في نسخة 25 و 26 بنفس الحجم بالظبط (182,416,485 byte).

---

## 8. جدول الـ gaps المفتوحة

الحجم: S = ساعات · M = يوم لكام يوم · L = أسبوع أو أكتر.

| Gap | التأثير | بيوقف أنهي client | الحجم |
|---|---|---|---|
| بيانات تواصل محمود placeholder (`clients/mahmoud-elsaeed/brand.ts:8-9`) | رقم وإيميل وهميين في الموقع | محمود | S |
| مفيش سيرفر لمحمود | مش live | محمود | M |
| الـ staff dashboard مش بيتبع الـ theme (§2.4) | dashboard محمود بألوان Captain | محمود (شكل) | L |
| مفيش branch protection (plan مجاني) | ممكن merge والـ CI أحمر | الكل | S (upgrade للـ plan) |
| مفيش extension point للـ backend (§2.5) | المستوى 5 لسه مش متاح | أي طلب خاص | L |
| أسماء tokens بأسماء Captain (`chosen-blue`، `maya`…) | تسمية بس، القيم بتتغير عادي | — | M (cosmetic) |
| النسخة الدورية برا السيرفر لسه مش متظبطة حسب سجل 2026-12-02 (§7) | لو الديسك ضاع، النسخ المحلية تضيع معاه | Captain | S |
| المراقبة المستمرة من برّه مكنتش شغّالة في فحص ٢٦ نوفمبر، وSentry لسه مقفول يوم ٢ ديسمبر | الأعطال ممكن توصلنا من المستخدمين؛ الـ SDK موجود في `backend/requirements.txt` وبيشتغل لما نضبط `SENTRY_DSN` (§6) | Captain | S |
| مفيش staging، وآخر deploy مسجّل لـ Captain بدأه المالك بـ `deploy.sh` | المخاطرة في كل deploy | الكل | L |
| استرجاع الـ DB من backup قديم | الداتا اللي اتكتبت بعده بتضيع لو المالك وافق على الـ restore (§5) | الكل | M |
| تعليمات الدفع `PAYMENT_*` مش متظبطة على Captain | الطالب مش شايف يحوّل فين | Captain | S |
| إثبات الـ pixel مش قابل للإعادة من الريبو | محتاج تعيد بناء السكريبتات علشان تثبت تاني | — | M |
| الـ lint بتاع مؤثرات الـ landing القديمة و `npm audit` الكامل (بأدوات التطوير) تقارير مش بتوقف الـ CI (باقي الـ lint إجباري في `.github/workflows/ci.yml`، `web`). من SEC-4: `pip-audit` و `npm audit --omit=dev --audit-level=high` (الكود اللي بيتشحن) بيوقفوا الـ CI | جودة وأمان | الكل | M |
| الجنيه لسه ثابت عن قصد في `dashboard/src/pages/courses/CoursesPage.tsx:145,204` و `dashboard/src/pages/courses/CourseBuilderPage.tsx:585`، وفي `dashboard/src/i18n/locales/{en,ar}.json` (تسميات `priceEgp`، وأخبار الطلبات والإيرادات)، وفي نص الشروط في `frontend/src/pages/legal/TermsAndConditions.tsx:31,98` | لو العملة اتغيّرت، `brand.currency` بتتطبق بس على أسعار الطالب وتعليمات الدفع ومبالغ صفحة طلبات الموظفين (`OrdersPage`) | أي client بعملة غير الجنيه | متأجل عن قصد |
| عدّاد الكويز بيبدأ من الأول لو الطالب عمل reload؛ ده موجود على `main` (`AssessmentPage.tsx`، `useTimer`) | الطالب ممكن ياخد وقت زيادة. الحل إن السيرفر يسجّل وقت بداية المحاولة في field جديد بـ expand/contract migration، والـ API يرجّع الوقت الباقي، والواجهة تكمّل منه. **قرار المالك 2026-12-01:** الكويزات تدريب بس دلوقتي؛ نرجعلها قبل أي استخدام بدرجات (Owner decision 2026-12-01: quizzes are practice for now; revisit before any graded use.) | أي client عنده كويز بوقت | M |

---

## 9. أسئلة متكررة (FAQ)

**س: عايز أعمل fix لمعلم واحد بس. أعمل branch ليه؟**
لأ. لو الـ fix في الهوية يبقى جوا `clients/<slug>/`. لو في الـ core يبقى لكل الناس.
مفيش branch طويل لأي client (`docs/REPO_MIGRATION.md:14-16`).

**س: ينفع أربط سلوك في الـ core باسم فولدر الـ client؟**
لأ، دي القاعدة الذهبية (`docs/REPO_MIGRATION.md:216`). اعمل field في `brand.ts` أو flag.

**س: غيّرت `CLIENT_SLUG` على السيرفر ومفيش حاجة اتغيرت. ليه؟**
الـ brand جوّه الصورة من وقت الـ build. في نشر الصور، لازم تختار صور الـ client الصح وتشغّلها بـ `deploy.sh` (§2.2).
الـ backend بياخد نفس القيمة من `.env` (§2.2)؛ لو `backend/.env.prod` فيه `CLIENT_SLUG` قديم، شيله أو غيّره، وإلا Django مش هيشتغل.

**س: ضفت مكتبة في landing الـ client والـ build وقع بـ `failed to resolve import`.**
ضيفها في `frontend/package.json` وفي `dedupe` (`frontend/vite.config.ts:37`).

**س: الـ classes بتاعة Tailwind في الـ landing مش شغالة.**
اتأكد إنك بتبني بـ `VITE_CLIENT=<slug>`. الـ plugin بيعمل scan للـ client المختار بس (`frontend/vite.config.ts:18-24`).

**س: الـ CI وقع في "hard-coded colours".**
استخدم variable أو semantic class (`bg-background`، `bg-sidebar`، `border-input-border`…). لو اللون جديد، ضيفه token
في `frontend/src/index.css` و `clients/brand.types.ts`. متعليش الأرقام في الـ allowlist غير بسبب مكتوب.

**س: الـ dashboard بتاع المعلم الجديد بألوان Captain. ده bug؟**
لأ، ده gap معروف (§2.4، §8).

**س: Captain English شغال على أنهي commit؟**
كابتن شغّال على صور `v1.0.0` من `48ea963` حسب [صف ٢ ديسمبر في سجل النشر](TESTING_AND_DEPLOYMENT_GUIDE.md#deploy-log).

**س: إزاي أرجع deploy؟**
راجع الـ runbook §5. لأول نشر على كابتن، نسخة الرجوع اليدوية هي `/root/backups/imagedeploy-20261202-071818`. نسخة السكربت منفصلة ومسارها في `/root/backups/LATEST`.

**س: ينفع أمسح الـ backups القديمة؟**
نسختين قدام اتمسحوا بعد تجربة الاسترجاع (§7). قبل ما تمسح، اتأكد إن فيه نسخة برا السيرفر.

**س: ينفع أبعت قيمة من الـ `.env` في الشات؟**
لأ. قارن أسماء المفاتيح بس: `cut -d= -f1 backend/.env.prod` (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3.1).

**س: ليه الكل اتعمله logout يوم 2026-11-26؟**
عشان الـ `SECRET_KEY` اتغير (§1.11). ده حصل مرة واحدة ومقصود.
