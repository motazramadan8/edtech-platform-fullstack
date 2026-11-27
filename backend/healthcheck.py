"""Container healthcheck for the backend (docker-compose.prod.yml).

It runs INSIDE the container against gunicorn on 127.0.0.1:8000, so it must look like a real request:
  * Host = the first entry of ALLOWED_HOSTS (ALLOWED_HOSTS is not loosened for this);
  * X-Forwarded-Proto: https, because the host Nginx terminates TLS and Django (SECURE_SSL_REDIRECT)
    would otherwise answer 301. Port 8000 is published on 127.0.0.1 only, so nothing public can use this.
It calls GET /api/health/ (core/health.py: database, Redis, pending migrations). From inside the container
(loopback, no proxy headers) that endpoint returns the detailed result, printed on failure so
`docker inspect` shows which check failed.
Exit 0 = healthy, 1 = unhealthy. Standard library only (no Django import: keep it fast and side-effect free).
"""
import os
import sys
import urllib.error
import urllib.request

URL = 'http://127.0.0.1:8000/api/health/'


def health_host(allowed_hosts):
    """Pick a concrete host name Django will accept from an ALLOWED_HOSTS value."""
    for entry in (allowed_hosts or '').split(','):
        entry = entry.strip()
        if entry == '*':
            return 'localhost'
        if entry.startswith('.'):  # '.example.com' matches the bare domain too
            entry = entry[1:]
        if entry:
            return entry
    return 'localhost'


def build_request():
    host = health_host(os.environ.get('ALLOWED_HOSTS', ''))
    return urllib.request.Request(URL, headers={'Host': host, 'X-Forwarded-Proto': 'https'})


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # a redirect means misconfiguration: report it, don't follow
        return None


def main(argv=()):
    """`--show` also prints the (detailed) health response: `docker compose exec -T django python /app/healthcheck.py --show`."""
    try:
        resp = urllib.request.build_opener(_NoRedirect).open(build_request(), timeout=8)
        if '--show' in argv:
            print(resp.read(4000).decode(errors='replace'))
        return 0 if resp.status == 200 else 1
    except urllib.error.HTTPError as exc:  # 503 = a check failed: show which one
        print(f'healthcheck failed: {exc} {exc.read(2000).decode(errors="replace")}', file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001 - any failure is "unhealthy"
        print(f'healthcheck failed: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
