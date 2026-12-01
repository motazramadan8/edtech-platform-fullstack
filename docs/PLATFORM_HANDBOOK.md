# دليل المنصة (Platform Handbook)

> آخر تحديث: **2026-11-26**. الريبو: `edtech-platform-fullstack`، فرع `main` عند `913876f`.
> كل معلومة هنا متراجعة على الكود (`file:line`) أو على السيرفر **النهارده** (2026-11-26، مكتوب جنبها).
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
  - السجل في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:212`، والـ commit `290d4a9` (PR #4، `3079c91`).

### 1.10 الـ nginx catch-all ✅ (متأكد منه على السيرفر 2026-11-26)

- **إيه:** `/etc/nginx/sites-available/00-default-deny` شغال كـ `default_server`:
  - على port 80 بيرد `444` (بيقفل الاتصال من غير رد)؛
  - على 443 فيه `ssl_reject_handshake on`.
- **ليه:** كان فيه حوالي 600 `DisallowedHost` في اليوم من scanners بيضربوا الـ IP على طول، والطلبات دي كانت بتوصل Django.
- **إزاي:** backup `/root/backups/nginx-20261126-155446`، وبعدين `nginx -t` وبعدين reload. بعد التغيير: 0 `DisallowedHost`.
  السجل في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:213`، والـ commit `28b5afd` (PR #5، `913876f`).

### 1.11 تغيير الـ SECRET_KEY ✅ (متأكد منه على السيرفر 2026-11-26)

- **إيه:** `SECRET_KEY` جديد طوله 64 حرف (`token_urlsafe`) ومفيهوش `$`.
- **ليه:** القديم كان فيه `$` من غير escape، فـ Compose كان بيشيل حتتين منه، والطول الفعلي كان 39 بس
  (الملاحظة في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:72`).
- **إزاي:**
  - backup الأول (`/root/backups/secretkey-20261126-155522`).
  - recreate للـ `django` و `worker`، والـ API رجع بعد حوالي 15 ثانية.
  - **التأثير:** كل المستخدمين اتعملهم logout مرة واحدة. مفيش بيانات متخزنة معتمدة على المفتاح، لأن مفاتيح الـ HLS عشوائية لكل فيديو.
  - السجل في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:213`.

### 1.12 صلاحيات الـ backups ✅ (اتعمل النهارده 2026-11-26)

- **إيه:** بقت `700` لكل الفولدرات و `600` لكل الملفات جوا `/root/backups`.
- **ليه:** كان فيه 66 حاجة صلاحياتها مفتوحة (53 ملف `644` و 13 فولدر `755`)، وفيهم نسخ من `.env.prod` القديمة.
- **إزاي:** `find -type d` / `-type f` + `chmod`. الـ 3 symlinks اللي بتشاور على nginx الحي فضلت زي ما هي.
  ملفات `/etc/nginx` نفسها لسه `644`، و `nginx -t` نجح.

---

## 2. إزاي المنصة شغالة

### 2.1 موديل الريبو ✅

- **الـ clients فولدرات، مش branches.** كل معلم = `clients/<slug>/` (`docs/REPO_MIGRATION.md:8`).
- **`main` فيه الـ core وكل الـ clients، وكل معلم بيعمل deploy من نفس الـ `main`** (`docs/REPO_MIGRATION.md:9-13`).
  الفرق بين سيرفر وتاني حاجتين بس:
  - قيمة `CLIENT_SLUG` في `.env`؛
  - الـ `.env` بتاع السيرفر نفسه (secrets و hosts).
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
  A["server .env<br/>CLIENT_SLUG=captain-english"] --> B["docker-compose.prod.yml:82,95<br/>build arg VITE_CLIENT"]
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
  A -.->|"backend/.env.prod CLIENT_SLUG, CLIENT_*, FEATURE_*"| L["backend/project/settings.py:253-273<br/>settings.CLIENT"]
  L --> M["GET /api/client-config/<br/>backend/core/views.py:9-20"]
```

ملاحظات:
- الاختيار بيحصل **وقت الـ build** بس. تغيير `CLIENT_SLUG` من غير rebuild ملوش أي تأثير على الواجهة.
- لو `VITE_CLIENT` مش موجود، الـ default هو `captain-english` (`frontend/vite.config.ts:8`، `dashboard/vite.config.ts:8`).
- الـ backend بياخد الـ slug من `.env` بتاع Compose: `docker-compose.prod.yml` بيبعته لـ Django كـ `DEPLOY_CLIENT_SLUG`.
  `CLIENT_SLUG` في `backend/.env.prod` مش محتاجينه؛ لو موجود ومختلف، Django بيرفض يشتغل (`backend/project/settings.py`).
- ⚠️ الـ endpoint `/api/client-config/` شغال (اتجرب النهارده، رجع `slug: captain-english`)، **بس ولا SPA بتقراه**:
  مفيش أي ذكر لـ `client-config` في `frontend/src` أو `dashboard/src`. الـ healthcheck بس هو اللي بيستخدمه (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:219`).

### 2.3 كل field في `brand.ts` وبيستخدم فين

> **تحديث (Epic B):** `brand.features` اتشال من `brand.ts`. الـ features بقت runtime flags (`docs/FEATURE_FLAGS.md`).

العقد (contract) موجود في `clients/brand.types.ts:6-43`.

| Field | تعريفه | بيستخدم فين | الحالة |
|---|---|---|---|
| `slug` | `brand.types.ts:7` | مفيش كود بيقراه (الفولدر هو اللي بيحدد الـ client) | ⚠️ للتوثيق بس |
| `name.primary` / `name.accent` | `:9` | `frontend/src/constants/siteConfig.ts:13`، `frontend/src/components/auth/AuthLogo.tsx:13,17`، `frontend/src/components/dashboard/DashboardHeader.tsx:43`، `DashboardSidebar.tsx:66`؛ dashboard: `dashboard/src/components/layout/Sidebar.tsx:78`، `dashboard/src/pages/auth/LoginPage.tsx:120-121,157,308` | ✅ |
| `legalName` / `legalNameEn` | `:11,13` | `frontend/src/constants/siteConfig.ts:10-12` (بيتغير مع اللغة) | ✅ |
| `contact.phone` / `email` | `:14` | `siteConfig.ts:14-15`، `clients/mahmoud-elsaeed/landing/Footer.tsx:23-27` | ✅ |
| `contact.address` / `addressEn` | `:14` | `siteConfig.ts:16-18` | ✅ |
| `contact.whatsapp` | `:14` | مفيش حد بيقراه | ⚠️ متعرف ومش مستخدم |
| `social` | `:15` | مفيش. Footer بتاع Captain فيه روابط ثابتة (`frontend/src/components/landing/Footer.tsx:5`) | ⚠️ متعرف ومش مستخدم |
| `supportUrl` | `:16` | مفيش | ⚠️ متعرف ومش مستخدم |
| `meta.title` / `adminTitle` | `:17` | `clients/vite-brand-plugin.ts:49,54` | ✅ |
| `meta.description` | `:17` | `clients/vite-brand-plugin.ts:58` | ✅ |
| `meta.lang` | `:17` | `clients/vite-brand-plugin.ts:53` | ✅ |
| `meta.dir` | `:17` | `clients/_template/Landing.tsx:11` بس. الـ `dir` الحقيقي بيتحدد من اللغة (`frontend/src/i18n/index.ts:32`) | ⚠️ الـ core مش بيقراه |
| `assets.favicon` | `:19` | `clients/vite-brand-plugin.ts:55` (الاتنين apps) | ⚠️ الـ dashboard مفيهوش أصول لمحمود (§8) |
| `assets.logoDark` | `:19` | `frontend/src/components/dashboard/DashboardSidebar.tsx:65` | ✅ |
| `assets.iconmark` | `:19` | `frontend/src/components/auth/AuthLogo.tsx:12` | ✅ |
| `assets.logo` | `:19` | مفيش كود بيقراه | ⚠️ متعرف ومش مستخدم |
| `colors.primary` / `secondary` / `accent` | `:25` | `--color-atlantic` / `--color-astral` / `--color-gold` في `brand-tokens` (`clients/vite-brand-plugin.ts:59-61`)، ودول variables مستخدمة في `frontend/src/index.css:9-12` | ✅ (student app) |
| `colors.cta` | `:25` | بيتكتب كـ `--brand-cta` (`vite-brand-plugin.ts:61`)، بس مفيش CSS بيقرا `--brand-*` | ⚠️ متعرف ومش مستخدم |
| `colors.theme` | `:25,70-75` | `clients/vite-brand-plugin.ts:28-42`، للـ student app بس | ✅ |
| `fonts.body` / `display` | `:27` | `--font-body` / `--font-display` (`vite-brand-plugin.ts:31-32`) | ✅ (student app) |
| `fonts.googleFontsHref` | `:27` | **مش** بيتحقن في `index.html`. خطوط محمود جاية من `@import` (`clients/mahmoud-elsaeed/landing/landing.css:2-4`) | ⚠️ |
| `currency.code` / `symbolAr` | `:28` | مفيش. السعر مكتوب ثابت: `ج.م` / `EGP` في `frontend/src/i18n/locales/ar.json:106`، و `EGP` في الـ dashboard (`dashboard/src/pages/orders/OrdersPage.tsx:34`) | ⚠️ متعرف ومش مستخدم |
| `features.parentDashboard` | `:30` | الواجهة مش بتقراه (الـ route `/parent-dashboard` دايماً موجود، `frontend/src/router/index.tsx:157`). الـ backend عنده flag منفصل (§6) | ⚠️ |
| `features.cart` | `:31` | الواجهة مش بتقراه (الـ route `/cart` دايماً موجود، `frontend/src/router/index.tsx:123`) | ⚠️ متعرف ومش مستخدم |
| `features.landingNewYearPromo` | `:32` | مفيش كود بيقراه | ⚠️ متعرف ومش مستخدم |
| `features.blockDevtools` | `:34` | `frontend/src/components/DevtoolsGuard.tsx:19` (في الـ production بس) | ✅ |
| `features.contentProtection` | `:36` | `frontend/src/components/ContentProtectionGuard.tsx:22,34` | ✅ |
| `copy.teamName` | `:40` | `frontend/src/pages/dashboard/CheckoutPage.tsx:106`، `OrdersPage.tsx:70` | ✅ |
| `copy.rightsYear` | `:41` | `DashboardSidebar.tsx:128`، `clients/mahmoud-elsaeed/landing/Footer.tsx:41` | ✅ |

### 2.4 الـ staff dashboard بيتبع إيه من الـ brand ⚠️

الـ dashboard بياخد من الـ brand الحاجات دي بس:
- الاسم: `dashboard/src/components/layout/Sidebar.tsx:78` و `dashboard/src/pages/auth/LoginPage.tsx:120-121,157,308`؛
- العنوان `adminTitle`، والـ favicon، و `lang`، والـ description: من الـ plugin بـ `variant "admin"` (`clients/vite-brand-plugin.ts:49-58`).

اللي مش بيتبعه:
- **مفيش `brand-theme`** في الـ dashboard (`clients/vite-brand-plugin.ts:50-51`).
- الـ `brand-tokens` بيتكتبوا، بس مفيش ولا ملف في `dashboard/src` بيقرا `--color-atlantic` أو `--brand-*`.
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
| 3 | تشغيل/قفل feature موجودة | flag في config الـ client | ⚠️ شوية flags متفرقة (§6)، مفيش نظام flags موحد |
| 4 | feature جديدة | في الـ core، ورا flag **مقفول by default** | ⚠️ مفيش نظام flags يدعم ده لسه |
| 5 | حاجة خاصة بمعلم واحد بس | extension: الواجهة في `clients/<slug>/`، والـ backend في `extensions/<slug>/` | ❌ مفيش extension point ولا فولدر `extensions/` |

`docs/REPO_MIGRATION.md:220`: نظام الـ flags والـ extension point **مش متبنيين لسه**.

---

## 3. إضافة client جديد النهارده (قبل الـ control plane)

⚠️ كله يدوي. مفيش أداة ولا سكريبت بيعمل ده.

**أ) في الريبو (على جهازك):**

```bash
git checkout main && git pull --ff-only
git checkout -b client/<slug>
cp -r clients/_template clients/<slug>
```

1. عدّل `clients/<slug>/brand.ts`، كل field:
   - `slug` و `name` و `legalName` و `contact` و `meta`؛
   - `assets` و `colors` و `colors.theme` و `fonts`؛
   - `features` و `copy`.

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
   ⚠️ الـ CI بيعمل build للـ `_template` بس (`.github/workflows/ci.yml:86-87`)، **مش** لكل client. يعني client مكسور ممكن يعدي من الـ CI.

> **تحديث (Epic F):** `DEPLOY.md` اتشال. مواصفات السيرفر الجديد في `docs/SERVER_CONTRACT.md`، واللي المعلم يشتريه في `docs/VPS_SPEC.md`. الخطوات اللي تحت هي الطريقة القديمة (build على السيرفر)، ولـ `DEPLOY.md` القديم: `git show 3cad9ec:DEPLOY.md`.

**ب) السيرفر (VPS جديد لكل معلم):** اتبع `DEPLOY.md` §1-§8، بس خد بالك من الحاجات دي:
- `DEPLOY.md` مكتوب لـ Captain، وفيه خطوات قديمة. الملف نفسه بيقول كده (`DEPLOY.md:6-7`).
- **متستخدمش** token في الـ clone (`DEPLOY.md:63`). استخدم deploy key (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:113-115`) أو git bundle.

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
#   (القائمة كاملة في docs/TESTING_AND_DEPLOYMENT_GUIDE.md:63-88)
docker compose -f docker-compose.prod.yml config --quiet   # لو فيه تحذير عن متغير فاضي يبقى فيه '$' مش متعمله escape
docker compose -f docker-compose.prod.yml build
chown -R 1000:1000 backend/media backend/staticfiles
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml exec django python manage.py createsuperuser
# nginx: انسخ deploy/nginx/*.conf وغيّر /opt/lms لـ /opt/<slug> والـ domains (docs/TESTING_AND_DEPLOYMENT_GUIDE.md:96-108)
# وضيف default_server catch-all زي 00-default-deny (§1.10)
nginx -t && systemctl reload nginx
certbot --nginx -d <domain> -d www.<domain> -d dashboard.<domain> -d api.<domain>
# بعد كده شغّل الـ post-deploy checks (docs/TESTING_AND_DEPLOYMENT_GUIDE.md:158-175) بالـ domains الجديدة
```

بعد التشغيل: اقفل الدخول بالـ password في SSH، وفعّل الـ nightly backup بنسخة برا السيرفر (§7).

---

## 4. عملية الـ deploy النهارده ومخاطرها

الـ runbook الرسمي: `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:119-179`. الخطوات:

1. **قبل ما تبدأ:** الـ CI أخضر على الـ commit، وهو على `main`، وكله `--ff-only` (`:121-122`).
2. **Backup:** DB (`pg_dump --format=custom`، وتتأكد منه بـ `pg_restore --list`)، و media (`tar`)، والـ `.env`، و nginx،
   و `previous_commit`، و `LATEST` (`:129-135`).
3. **الكود:** git bundle من جهازك (`:139-142`)، لأن السيرفر مفيهوش credential (`:113-115`).
4. **الـ config:** قارن **أسماء** المفاتيح بس، وبعدين `docker compose config --quiet` (`:145-146`).
5. **Build وبعدين `up -d`.** الـ web entrypoint بيعمل `migrate` و `collectstatic` تلقائي (`docker/backend/entrypoint.sh:6-7`).
   فيه حوالي دقيقة downtime (`:148-152`).
6. **Nginx:** بس لو اتغير، بـ `nginx -t && systemctl reload nginx` (`:154-155`).
7. **Post-deploy checks:** curl من جهازك، وبعدين `ps` و `DisallowedHost`، وبعدين تجربة يدوي (`:158-175`).
8. **سجّل** الـ deploy في الـ deploy log (`:206-213`).

**المخاطر المعروفة:**

| الخطر | التفاصيل | الحالة |
|---|---|---|
| كله يدوي | مفيش CD. كل سيرفر بيتعمله deploy باليد | ⚠️ |
| downtime | حوالي دقيقة مع كل `up -d` للـ backend (`:148`)؛ container واحد لكل service ومفيش rolling | ⚠️ |
| الـ migrations تلقائية | بتشتغل أول ما الـ web يبدأ (`entrypoint.sh:6`). migration بايظة = API واقع | ⚠️ |
| الـ rollback بيمسح الداتا الجديدة | الـ rollback بيرجّع الـ dump بتاع قبل الـ deploy، فأي داتا اتكتبت بعده بتضيع (§5) | ⚠️ |
| مفيش staging | مفيش بيئة تجربة قبل الـ production | ❌ |
| الـ CI مش إجباري | الريبو private على plan مجاني، والـ branch protection مش متاح (GitHub رد 403 النهارده). "merge لما الـ CI يبقى أخضر" اتفاق بس، مش قاعدة مفروضة | ⚠️ |
| الـ CI بيبني `_template` بس | build لـ `captain-english` أو `mahmoud-elsaeed` مش بيتجرب في الـ CI (`.github/workflows/ci.yml:86-87`) | ⚠️ |
| `$` في الـ env | Compose بيشيله من غير ما يقول (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:72`) | ⚠️ بيتكشف بـ `config --quiet` |
| nginx بيتعدل باليد | الملفات managed by Certbot، فمتعملهاش overwrite من الـ template (`:99-101`) | ⚠️ |
| `DEPLOY.md` قديم | الملف نفسه بيقول كده (`DEPLOY.md:6-7`) | ⚠️ |
| SSH | السيرفر بيعمل reset للاتصالات لو فيه logins كتير ورا بعض؛ اعمل batch للأوامر في connection واحدة (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:212`) | ⚠️ |

---

## 5. التحديثات بتوصل للـ clients إزاي، والـ migrations، والـ rollback

**التحديثات:** أي merge على `main` بيوصل **لكل** معلم، بس **في الـ deploy الجاي بتاعه** (`docs/REPO_MIGRATION.md:15`).
- ⚠️ مفيش push تلقائي.
- ⚠️ مفيش مكان واحد يقولك كل سيرفر شغال على أنهي commit. الـ deploy log بيغطي Captain بس (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:206-213`).
- النهارده (2026-11-26) Captain شغال على `7f52ca2`. الـ `main` عند `913876f`، والفرق بينهم docs بس (PR #4 و PR #5).

**الـ migrations:**
- كل client عنده DB خاصة بيه (`docker-compose.prod.yml:4-17`)، فكل سيرفر بيعمل migrate لوحده وقت الـ deploy (`docker/backend/entrypoint.sh:6`).
- الـ CI بيتأكد إن الـ migrations كاملة (`.github/workflows/ci.yml:49`)، وبيشغل الـ tests على PostgreSQL 17 بـ `DEBUG=False` (`:47`).
- ⚠️ مفيش فحص إن الـ migration تقدر ترجع (backward-compatible). الـ rollback معتمد على restore للـ DB.

**الـ rollback** (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:181-204`):
1. `stop django worker`.
2. `git checkout` على `previous_commit`.
3. رجّع الـ `.env` و `.env.prod`.
4. `pg_restore --clean` من `db.dump`.
5. رجّع nginx، وبعدين `up -d --build`.

- لو الـ backup قديم وفيه `db.sql.gz` (plain SQL)، بيترجع بطريقة تانية (`:193`).
- الـ media عمرها ما بتتمسح في الـ deploy. `deploy/restore.sh` موجود لو الملفات باظت (`:203`).
- ⚠️ أي داتا اتكتبت بعد الـ deploy (طلبات، دفع، تقدم طلاب) **بتضيع** مع الـ restore.

---

## 6. الـ features لكل client النهارده

> **تحديث (Epic B):** الـ switches دي اتنقلت لـ runtime flags في ملف config لكل سيرفر، والـ backend بيطبقها. الجدول تحت هو الحالة **قبل** Epic B؛ الحالة الجديدة في `docs/FEATURE_FLAGS.md`.

فيه **مكانين** للـ flags، ومش مربوطين ببعض:
1. `brand.features` في الواجهة (`clients/brand.types.ts:29-37`)؛
2. `FEATURE_*` في `backend/.env.prod` (`backend/project/settings.py:267-273`).

| Feature | مكان الـ flag | بيتطبق فين | الحالة |
|---|---|---|---|
| Content protection (الواجهة): ad blocker و download manager و blur | `brand.features.contentProtection` | `frontend/src/components/ContentProtectionGuard.tsx:22,34` | ✅ |
| Content protection (الـ backend): رفض طلبات HLS اللي مش جاية من الـ player | `FEATURE_CONTENT_PROTECTION` | `backend/tracking/protection.py:26` | ✅ |
| Block DevTools | `brand.features.blockDevtools` | `frontend/src/components/DevtoolsGuard.tsx:19` | ✅ |
| Parent dashboard | `FEATURE_PARENT_DASHBOARD` (الـ backend) | `backend/accounts/parent_views.py:35` بيرجّع قائمة فاضية | ⚠️ الواجهة مش بتخفي الصفحة (`frontend/src/router/index.tsx:157`)، و `brand.features.parentDashboard` مش مستخدم |
| Behavior tracking | `FEATURE_BEHAVIOR_TRACKING` | `backend/tracking/views.py:39` | ✅ (على Captain النهارده: `false`، حسب `/api/client-config/` العام) |
| Student tracks (SCHOOL / IG / ADULT) | `FEATURE_STUDENT_TRACKS` | بيترجع في `backend/core/views.py:18` بس | ⚠️ مش بيتطبق: التسجيل مش بيقراه |
| Cart | `brand.features.cart` | مفيش | ⚠️ متعرف ومش مستخدم، والـ cart دايماً شغال |
| New Year promo في الـ landing | `brand.features.landingNewYearPromo` | مفيش | ⚠️ متعرف ومش مستخدم |
| تعليمات الدفع (InstaPay / wallet) | `PAYMENT_*` في `backend/.env.prod` | `backend/payments/serializers.py:65-72` | ⚠️ على Captain النهارده **مفيش** مفاتيح `PAYMENT_*` في `.env.prod` (اتراجعت الأسماء بس)، فالتعليمات بتطلع فاضية |
| العملة | `CLIENT_CURRENCY` و `brand.currency` | الـ API بيرجّعها (`backend/core/views.py:14`)، بس الواجهة مكتوب فيها `EGP` ثابت | ⚠️ |
| بلد التليفون | `CLIENT_PHONE_COUNTRY` | `backend/core/phone.py:38,55` | ✅ |
| `CLIENT_SUPPORT_EMAIL` و `DEFAULT_FROM_EMAIL` | `backend/project/settings.py:259,266` | مفيش كود بيقراهم | ⚠️ متعرفين ومش مستخدمين |
| Error tracking (Sentry) | `SENTRY_DSN` | `backend/project/settings.py:294-299` | ❌ على Captain: المفتاح مش موجود، والـ `sentry_sdk` مش متسطب في الـ image (اتراجع النهارده) |

---

## 7. الـ Ops النهارده (Captain English VPS، اتراجع 2026-11-26 حوالي 18:09 UTC)

| البند | الحالة النهارده | التقييم |
|---|---|---|
| **الـ containers** | `django` (healthy)، و `pgdb` و `redis` (healthy، up 6 days)، و `worker` و `frontend` و `dashboard` كلهم up | ✅ |
| **الكود** | HEAD `7f52ca2`، مفيش tracked changes، و `origin` = الريبو الجديد من غير token | ✅ |
| **الـ backups: موجودة** | `/root/backups` = 581M. الديسك مستخدم 17G من 193G (9%) | ✅ |
| **الـ backups: صلاحيات** | بقت `700` / `600` النهارده (§1.12) | ✅ |
| **الـ backups: تلقائية** | `crontab -l` بيقول "no crontab for root"، ومفيش backup في `/etc/cron.d` ولا `/etc/cron.daily`. `deploy/backup.sh` موجود بس مش متفعل (`deploy/backup.sh:3`) | ❌ مفيش nightly backup |
| **الـ backups: برا السيرفر** | مفيش `OFFSITE_CMD` (`deploy/backup.sh:21`)، وكل النسخ على نفس السيرفر | ❌ |
| **الـ backups: secrets جواها** | 11 نسخة من `.env` / `.env.prod`، فيها المفتاح القديم وباسوردات الـ DB. محمية دلوقتي بـ `600` | ⚠️ |
| **Monitoring: health** | healthcheck للـ `django` (`docker-compose.prod.yml:51-56`) | ✅ |
| **Monitoring: uptime من برا** | مفيش (مقترح في `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:220`) | ❌ |
| **Error tracking** | Sentry مش متفعل (§6) | ❌ |
| **Logs** | `docker compose logs` (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:217`)؛ gunicorn access و error على stdout (`docker/backend/entrypoint.sh:8-9`)؛ logger اسمه `security` (`backend/project/settings.py:278`) | ✅ |
| **Logs: rotation** | الـ driver هو `json-file` ومفيش `/etc/docker/daemon.json`، فمفيش حد أقصى لحجم الـ logs | ⚠️ |
| **TLS** | Certbot timer شغال؛ الشهادة `awaad-english.com` بتنتهي 2027-01-30 (فاضل 64 يوم) | ✅ |
| **Nginx** | catch-all شغال (§1.10) | ✅ |
| **Firewall** | `ufw` active: OpenSSH و Nginx Full بس | ✅ |
| **Secrets: SECRET_KEY** | اتغير النهارده، 64 حرف (§1.11) | ✅ |
| **Secrets: HSTS** | `SECURE_HSTS_SECONDS` لسه `0` عن قصد؛ `check --deploy` بيطلع W004 بس (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:78`) | ⚠️ |
| **Access: SSH key** | فيه 2 keys في `authorized_keys` | ✅ |
| **Access: password** | `sshd -T` بيقول `permitrootlogin yes` و `passwordauthentication yes`، يعني **root يقدر يدخل بالباسورد**. ده عكس الـ runbook (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:116`) | ⚠️ لازم يتقفل |
| **Access: brute force** | `fail2ban` inactive | ⚠️ |
| **Updates** | `unattended-upgrades` active | ✅ |

**الـ backups الموجودة النهارده (2026-11-26):**

| الفولدر | الحجم | التاريخ (توقيت السيرفر +01:00) | فيه إيه |
|---|---|---|---|
| `predeploy-20261120-140757` | 68M | 2026-11-20 14:08 | `db.sql.gz` (plain SQL)، `media.tgz`، `.env`، `.env.prod`، nginx، `README` |
| `predeploy-20261122-114656` | 68M | 2026-11-22 11:47 | `db.dump`، `media.tgz`، env، nginx، `previous_commit` = `51329e9` |
| `predeploy-20261124-195537` | 98M | 2026-11-24 19:55 | نفس اللي فوق، و `previous_commit` = `752dcdd` |
| `predeploy-20261125-175250` | 175M | 2026-11-25 17:53 | نفس اللي فوق، و `previous_commit` = `df667fd` |
| `predeploy-20261126-153216` | 175M | 2026-11-26 15:33 | نفس اللي فوق، و `previous_commit` = `57055a5` (`LATEST`) |
| `nginx-20261126-155446` | 36K | 2026-11-26 15:54 | `conf.d`، `sites-available`، `sites-enabled` (فيها 3 symlinks) |
| `secretkey-20261126-155522` | 8K | 2026-11-26 15:55 | `.env.prod` القديم (فيه المفتاح القديم) |

مفيش حاجة اتمسحت. الـ `media.tgz` في نسخة 25 و 26 بنفس الحجم بالظبط (182,416,485 byte).

---

## 8. جدول الـ gaps المفتوحة

الحجم: S = ساعات · M = يوم لكام يوم · L = أسبوع أو أكتر.

| Gap | التأثير | بيوقف أنهي client | الحجم |
|---|---|---|---|
| بيانات تواصل محمود placeholder (`clients/mahmoud-elsaeed/brand.ts:8-9`) | رقم وإيميل وهميين في الموقع | محمود | S |
| مفيش سيرفر لمحمود | مش live | محمود | M |
| الـ staff dashboard مش بيتبع الـ theme (§2.4) | dashboard محمود بألوان Captain | محمود (شكل) | L |
| مفيش branch protection (plan مجاني) | ممكن merge والـ CI أحمر | الكل | S (upgrade للـ plan) |
| flags متعرفة ومش مستخدمة (`cart`، `parentDashboard`، `landingNewYearPromo`، `STUDENT_TRACKS`، العملة) | المعلم يطلب يقفل feature ومنقدرش من غير كود | أي client عايز يقفل feature | M |
| مفيش نظام flags موحد ولا extension point (`docs/REPO_MIGRATION.md:220`) | مستوى 4 و 5 من السلّم مش متاحين | أي طلب خاص | L |
| `/api/client-config/` الواجهة مش بتقراه | config الـ backend والواجهة ممكن يختلفوا | الكل | M |
| `colors.cta` و `--brand-*` مش مستخدمين | field ملهوش تأثير | — | S |
| `googleFontsHref` مش بيتحقن | خطوط محمود معتمدة على `@import` في الـ landing؛ لو اتعمل code-split هتختفي (`docs/REPO_MIGRATION.md:172-174`) | محمود | S |
| أسماء tokens بأسماء Captain (`chosen-blue`، `maya`…) | تسمية بس، القيم بتتغير عادي | — | M (cosmetic) |
| مفيش nightly backup ولا نسخة برا السيرفر | لو السيرفر وقع، الداتا كلها ممكن تضيع | Captain (ولأي client جديد) | S |
| SSH بالباسورد لـ root مفتوح | خطر اختراق | Captain | S |
| مفيش uptime monitoring ولا Sentry | الأعطال بنعرفها من المستخدمين | الكل | S |
| الـ Docker logs من غير rotation | الديسك ممكن يتملي مع الوقت | Captain | S |
| مفيش staging، والـ deploy يدوي | المخاطرة في كل deploy | الكل | L |
| الـ rollback بيمسح الداتا الجديدة | داتا ضايعة لو رجعنا | الكل | M |
| تعليمات الدفع `PAYMENT_*` مش متظبطة على Captain | الطالب مش شايف يحوّل فين | Captain | S |
| `DEPLOY.md` قديم ومكتوب لـ Captain | سهل تمشي على خطوة غلط | أي سيرفر جديد | S |
| فيه 22 ملف media متخزنين في git (`git ls-files backend/media`) | حجم الريبو، وملفات Captain جوا كل clone | — | S |
| إثبات الـ pixel مش قابل للإعادة من الريبو | محتاج تعيد بناء السكريبتات علشان تثبت تاني | — | M |
| CI soft failures: lint، و `pip-audit` (136 ثغرة معروفة في 8 packages)، و `npm audit` (`docs/REPO_MIGRATION.md:196-202`) | جودة وأمان | الكل | M |

---

## 9. أسئلة متكررة (FAQ)

**س: عايز أعمل fix لمعلم واحد بس. أعمل branch ليه؟**
لأ. لو الـ fix في الهوية يبقى جوا `clients/<slug>/`. لو في الـ core يبقى لكل الناس.
مفيش branch طويل لأي client (`docs/REPO_MIGRATION.md:14-16`).

**س: ينفع أكتب `if (BRAND.slug === "mahmoud-elsaeed")`؟**
لأ، دي القاعدة الذهبية (`docs/REPO_MIGRATION.md:216`). اعمل field في `brand.ts` أو flag.

**س: غيّرت `CLIENT_SLUG` على السيرفر ومفيش حاجة اتغيرت. ليه؟**
الاختيار بيحصل وقت الـ build. لازم `docker compose build frontend dashboard` وبعدين `up -d`.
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
النهارده (2026-11-26): `7f52ca2`. لو عايز تتأكد: `git rev-parse --short HEAD` في `/opt/captain-english`.

**س: إزاي أرجع deploy؟**
`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:181-204`. الـ backup بتاع آخر deploy مكتوب في `/root/backups/LATEST`.

**س: ينفع أمسح الـ backups القديمة؟**
لسه محدش مسح حاجة. قبل ما تمسح، اتأكد إن فيه نسخة برا السيرفر.

**س: ينفع أبعت قيمة من الـ `.env` في الشات؟**
لأ. قارن أسماء المفاتيح بس: `cut -d= -f1 backend/.env.prod` (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:65-66`).

**س: ليه الكل اتعمله logout يوم 2026-11-26؟**
عشان الـ `SECRET_KEY` اتغير (§1.11). ده حصل مرة واحدة ومقصود.
