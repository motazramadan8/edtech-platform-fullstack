# e2e: the student journey, end to end

One Playwright test (`smoke.spec.ts`) on a throwaway local stack that `run.sh` starts and stops:

1. a new general-track student registers (the public API the form posts to);
2. login before approval lands on *pending approval*; staff approve (staff API);
3. the student buys the e2e course in the app: *buy now*, InstaPay, *confirm*, payment proof uploaded;
4. staff accept the payment (staff API) and the course opens;
5. the lecture plays as **encrypted HLS** (master playlist and AES key requested) and the **in-video question**
   at 2 s is answered correctly;
6. the **exam** is taken to full marks;
7. the **parent** (created at registration) logs in and sees the result.

```bash
cd e2e && npm ci                     # @playwright/test only; it drives the system Chrome (H.264), no download
PYTHON=../backend/venv/bin/python ./run.sh
```

`run.sh` needs the backend's Python dependencies, Node 22.18+, Chrome (`CHROME_PATH` for another binary) and
ffmpeg/ffprobe (the lecture is transcoded by the backend's own HLS task). It creates everything in `E2E_WORK` (a new
temp folder by default): SQLite, media, and a throwaway feature-signing key that turns every released feature on
(`manage.py features_dev`). Data: `seed_demo --days 14` (staff accounts) and `seed_e2e` (the course: HLS lecture,
in-video question, auto-graded exam). Ports: `E2E_API_PORT` (8231) and `E2E_WEB_PORT` (4231); client:
`E2E_CLIENT` (captain-english). On failure, the trace (with its screencast) and screenshot are in `$E2E_WORK/artifacts`
(`E2E_ARTIFACTS`). CI: the "e2e smoke" job (`.github/workflows/ci.yml`).
