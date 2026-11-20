# Deploying Captain English to the Contabo VPS

> **Read first.** This file covers **first-time** server setup only (DNS, VPS packages, Certbot).
> For every deploy, rollback and the required production env keys, follow
> [`docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §3–§5](docs/TESTING_AND_DEPLOYMENT_GUIDE.md#3-production-configuration-one-time-then-keep-in-sync).
> Several steps below are outdated: step 5's `.env.prod` lacks the CORS/CSRF keys, the "Redeploying"
> section skips backup and config checks, the server has no GitHub token any more, and CORS is no longer open.

Domain: **awaad-english.com** (Hostinger)
VPS IP: **161.97.114.96**
Deploy path on server: **/opt/captain-english**

Layout:
- `awaad-english.com` + `www.awaad-english.com` → frontend (landing + student area)
- `dashboard.awaad-english.com` → staff dashboard
- `api.awaad-english.com` → Django backend (API + `/admin`)

---

## 1. DNS records (Hostinger)

In Hostinger's DNS zone editor for `awaad-english.com`, add:

| Type  | Name        | Content            |
|-------|-------------|--------------------|
| A     | `@`         | `161.97.114.96`    |
| CNAME | `www`       | `awaad-english.com`|
| A     | `dashboard` | `161.97.114.96`    |
| A     | `api`       | `161.97.114.96`    |

Check propagation before continuing: `nslookup awaad-english.com`.

## 2. Base VPS setup

SSH in as root, then:

```bash
apt update && apt upgrade -y
apt install -y ufw nginx certbot python3-certbot-nginx git

ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw enable

curl -fsSL https://get.docker.com | sh
```

## 3. GitHub access token

The repo is private, so cloning needs a **classic personal access token**:

1. GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**
2. Check the top-level **`repo`** scope box, set an expiration, generate it
3. Copy the token (`ghp_...`)

**Never paste a real token into chat/Claude/Slack/etc. — only type it directly into the VPS terminal.** If a token is ever exposed anywhere else, revoke it immediately on GitHub and generate a new one.

## 4. Clone the repo

```bash
mkdir -p /opt/captain-english
cd /opt/captain-english
git clone https://ghp_YOUR_TOKEN@github.com/motazramadan8/captain-english-fullstack.git .
```

> **Gotcha:** `git clone <url> .` refuses to run if the target directory is *not completely empty* — even a single leftover file (e.g. an `.env` from a previous attempt) will trigger `fatal: destination path '.' already exists and is not an empty directory`. If that happens:
> ```bash
> mv .env /tmp/env.backup      # save anything worth keeping
> git clone https://ghp_YOUR_TOKEN@github.com/motazramadan8/captain-english-fullstack.git .
> mv /tmp/env.backup .env      # restore it
> ```

## 5. Create the secrets files

These are gitignored and must be created by hand on the server (never committed):

```bash
cd /opt/captain-english

cp .env.prod.example .env
nano .env   # set a strong DB_PASSWORD

cp backend/.env.prod.example backend/.env.prod
nano backend/.env.prod   # set SECRET_KEY
```

Generate a `SECRET_KEY` with:
```bash
python3 -c "import secrets; print(secrets.token_urlsafe(50))"
```

`backend/.env.prod` should end up looking like:
```
SECRET_KEY=<the generated value>
DEBUG=False
ALLOWED_HOSTS=api.awaad-english.com
```

## 6. Build and start the containers

```bash
cd /opt/captain-english
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

This builds and runs 4 containers: `pgdb` (Postgres), `django` (gunicorn, port 8000 on localhost only), `frontend` and `dashboard` (built static sites served by nginx, ports 8080/8081 on localhost only). Django auto-runs migrations + `collectstatic` on every start.

Create your admin user:
```bash
docker compose -f docker-compose.prod.yml exec django python manage.py createsuperuser
```

## 7. Host Nginx (reverse proxy + SSL termination)

```bash
cp deploy/nginx/frontend.conf  /etc/nginx/sites-available/awaad-english.com
cp deploy/nginx/dashboard.conf /etc/nginx/sites-available/dashboard.awaad-english.com
cp deploy/nginx/api.conf       /etc/nginx/sites-available/api.awaad-english.com

ln -s /etc/nginx/sites-available/awaad-english.com            /etc/nginx/sites-enabled/
ln -s /etc/nginx/sites-available/dashboard.awaad-english.com  /etc/nginx/sites-enabled/
ln -s /etc/nginx/sites-available/api.awaad-english.com        /etc/nginx/sites-enabled/

rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
```

Verify `http://awaad-english.com`, `http://dashboard.awaad-english.com`, `http://api.awaad-english.com/admin` all load over plain HTTP before adding SSL.

## 8. Enable HTTPS

```bash
certbot --nginx -d awaad-english.com -d www.awaad-english.com -d dashboard.awaad-english.com -d api.awaad-english.com
```

Certbot rewrites the Nginx configs in place and sets up auto-renewal (a systemd timer runs `certbot renew` — nothing further to do).

---

## Redeploying after future code changes

```bash
cd /opt/captain-english
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

This rebuilds only what changed, re-runs migrations, and restarts the affected containers. No downtime handling is set up (single VPS, single container per service) — a restart briefly drops connections during redeploy, which is fine at this scale.

## Common issues / notes

- **`ghp_...` in `docker compose` context**: not needed — build/run doesn't touch GitHub, only `git clone`/`git pull` do.
- **Frontend/dashboard show stale API behavior after a backend change**: `VITE_API_URL` is baked into the JS bundle at *build* time (see `docker-compose.prod.yml` build args). Changing backend env vars alone won't affect the frontend; you'd need to change the build arg and rebuild those images.
- **CORS is currently wide open** (`CORS_ALLOW_ALL_ORIGINS = True` in `backend/project/settings.py`). Acceptable at launch since auth is JWT-bearer (not cookie-based), but worth tightening to just the frontend/dashboard origins later.
- **Media/static files on disk**: `backend/media/` and `backend/staticfiles/` live at `/opt/captain-english/backend/...` on the host (bind-mounted into the `django` container). `deploy/nginx/api.conf` reads them straight from disk via `alias`. If you ever move the deploy path off `/opt/captain-english`, update those `alias` paths too.
- **Never paste real tokens/secrets into chat.** If one leaks (e.g. into a terminal paste shared elsewhere), revoke it on GitHub immediately and issue a new one.
