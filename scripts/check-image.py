#!/usr/bin/env python3
"""No secrets in a release image (CI, every image, before push). Standard library only.

  docker save IMAGE -o image.tar && check-image.py image.tar

Reads the `docker save` archive itself, so it sees EVERY layer, including files a later layer deleted
(a secret added then removed is still shipped). Prints the image's environment variable NAMES (never values),
labels and each layer with the build step that made it, then fails on:

  * a sensitive file name anywhere: .env / .env.*, client-config.json, SSH keys (id_rsa, id_ed25519, ...),
    .netrc, .npmrc, .pypirc, .git-credentials, .docker/config.json, *.p12 / *.pfx / *.jks / *.keystore,
    a .git directory, SQLite databases;
  * credential content in any file outside OS package directories: a PEM/OpenSSH private key with key data,
    GitHub tokens, AWS access key ids, Slack tokens, Google API keys;
  * an environment variable whose name says secret (PASSWORD, SECRET, TOKEN, ...) and has a value, or whose
    value looks like a credential;
  * the same credential patterns, or a secret-named build argument with a value, in the build history.

OS package directories (usr/lib, lib, usr/bin, ... from Debian/Alpine packages, never from our build context)
are checked by file name only: system libraries embed PEM test vectors that are not secrets. Everything we
copy (/app, /usr/share/nginx/html, /etc, /docker-entrypoint.d, /entrypoint.sh, home directories) and every
pip/npm-installed package gets the full content check.
"""
import json
import re
import sys
import tarfile
from pathlib import PurePosixPath

CREDENTIAL = re.compile(
    rb'-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\r?\n(?:[A-Za-z0-9-]+: [^\n]*\r?\n)*\r?\n?[A-Za-z0-9+/=]{48,}'
    rb'|(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}'
    rb'|AKIA(?![A-Z0-9]{9}EXAMPLE)[A-Z0-9]{16}|xox[abprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{35})(?![A-Za-z0-9_])'
)
SECRET_NAME = re.compile(r'(PASSWORD|PASSWD|SECRET|TOKEN|PRIVATE_KEY|API_KEY|ACCESS_KEY|CREDENTIAL)', re.I)
SECRET_ARG = re.compile(r'(?:^|\s)([A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY|ACCESS_KEY)[A-Z0-9_]*)=(\S+)')
BAD_NAMES = {'client-config.json', '.netrc', '.npmrc', '.pypirc', '.git-credentials', 'id_rsa', 'id_dsa',
             'id_ecdsa', 'id_ed25519', 'db.sqlite3', 'credentials.json', 'secrets.json'}
BAD_SUFFIXES = ('.p12', '.pfx', '.jks', '.keystore', '.sqlite3')
OS_DIRS = ('usr/lib/', 'usr/lib64/', 'lib/', 'lib64/', 'usr/bin/', 'usr/sbin/', 'bin/', 'sbin/', 'usr/libexec/',
           'usr/share/', 'var/lib/dpkg/', 'var/lib/apt/', 'lib/apk/', 'usr/include/', 'etc/ssl/certs/')
OS_DIR_EXCEPTIONS = ('usr/share/nginx/html/',)


def bad_name(path: PurePosixPath) -> str | None:
    name = path.name
    if name == '.env' or name.startswith('.env.'):
        return '.env file'
    if name in BAD_NAMES or name.startswith(('id_rsa', 'id_ed25519', 'id_ecdsa')) or name.endswith(BAD_SUFFIXES):
        return 'sensitive file name'
    if '.git' in path.parts:
        return 'git metadata'
    if path.parts[-2:] == ('.docker', 'config.json'):
        return 'docker credentials file'
    return None


def content_checked(path: str) -> bool:
    return path.startswith(OS_DIR_EXCEPTIONS) or not path.startswith(OS_DIRS)


def scan_stream(stream) -> bool:
    overlap = b''
    while chunk := stream.read(1 << 20):
        if CREDENTIAL.search(overlap + chunk):
            return True
        overlap = chunk[-4096:]
    return False


def main(archive_path: str) -> int:
    errors = []
    scanned = 0
    with tarfile.open(archive_path) as archive:
        (manifest,) = json.load(archive.extractfile('manifest.json'))
        config = json.load(archive.extractfile(manifest['Config']))
        cfg = config.get('config', {})
        print('labels:', json.dumps(cfg.get('Labels') or {}, sort_keys=True))
        for entry in cfg.get('Env') or []:
            name, _, value = entry.partition('=')
            print('env', name)
            if (value and SECRET_NAME.search(name)) or CREDENTIAL.search(value.encode()):
                errors.append(f'env {name}: secret-looking variable baked into the image')
        steps = [h for h in config.get('history', []) if not h.get('empty_layer')]
        for h in config.get('history', []):
            created = h.get('created_by', '')
            if CREDENTIAL.search(created.encode()):
                errors.append('build history: credential pattern in a build step')
            for name, _ in SECRET_ARG.findall(created):
                errors.append(f'build history: secret-named build argument {name} has a value')
        for index, layer in enumerate(manifest['Layers']):
            step = steps[index].get('created_by', '?') if index < len(steps) else '?'
            print(f'layer {index}: {layer.split("/")[-1][:19]} <- {step.strip()[:110]}', flush=True)
            with tarfile.open(fileobj=archive.extractfile(layer), mode='r|*') as files:
                for member in files:
                    path = PurePosixPath(member.name.lstrip('./'))
                    if path.name.startswith('.wh.'):
                        continue  # whiteout marker: the deleted file itself was checked in its own layer
                    reason = bad_name(path)
                    if reason:
                        errors.append(f'layer {index}: {path}: {reason}')
                    if member.isfile() and content_checked(str(path)):
                        scanned += 1
                        if scan_stream(files.extractfile(member)):
                            errors.append(f'layer {index}: {path}: credential content')
    print(f'content-checked files: {scanned}')
    if errors:
        print('\n'.join(sorted(set(errors))), file=sys.stderr)
        return 1
    print('no secrets found')
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
