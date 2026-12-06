# Signing a features file (interim, owner's computer only)

Each server switches its paid features on from one small signed file. This guide covers making that file by hand
with `scripts/features_sign.py`. **Phase 3 of the control plane replaces this script**: the control plane will then
sign and deliver files itself, and this guide will be retired.

Background: [FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md). Server side: the deployment guide,
[§4.1 Signed features file](TESTING_AND_DEPLOYMENT_GUIDE.md#41-signed-features-file-captain).

## The private key is the company stamp

Whoever has the private key can switch on any feature for any client. So:

- Keep it **on your own computer**, plus **one copy in your password manager** (as a secure note or attachment).
- **Never** put it on a server, in the repository, in CI, in a chat, an email or a ticket.
  **Never paste it into Claude Code** (or any AI tool).
- If you think it leaked: make a new key, put the new public key on every server, re-sign every client's file.

The **public key** is not secret. It goes into each server's `backend/.env.prod` as `FEATURES_PUBLIC_KEY`.

The script protects you where it can: it refuses to write the key (or a signed file) inside any git checkout, never
overwrites a key, writes it with mode 600, and never prints it. `.gitignore` blocks key file names, and a test fails
if a private key is ever tracked.

## One time: make the key

Run it with Python that has the `cryptography` package, such as the backend's virtualenv
(`source backend/venv/bin/activate`). From the repository folder:

```bash
python3 scripts/features_sign.py keygen --out ~/edtech-signing
```

It writes `~/edtech-signing/features-signing-ed25519.pem` and prints one line: the public key. Copy the `.pem` file
into your password manager now. Put the printed public key in each server's `backend/.env.prod`:

```
FEATURES_PUBLIC_KEY=<the printed line>
```

The server reads it at the next deploy (or when `django` and `worker` are recreated).

## Each time: sign a file for one client

Pick the features by name (the list is `backend/core/features.py`), or use `--all` for every released feature:
today `interactive_questions`, `lecture_chapters`, `lecture_studio` and the six platform modules `exams`,
`online_sales`, `parent_portal`, `student_tracking`, `student_notes` and `reports`
([design](design/all-modules-behind-flags.md); nothing checks the module keys yet, so naming them changes nothing
until a release gates a module). `--all` never switches on `suspended_mode`; that is only ever switched on by
naming it.

Some features need others: `payment_gateway` needs `online_sales`, and `ai_speaking` needs `exams`. The script
refuses an `--enable` list that names one without what it needs (`incomplete --enable: …`); `--all` is always
complete.

```bash
python3 scripts/features_sign.py sign \
  --key ~/edtech-signing/features-signing-ed25519.pem \
  --client <slug> \
  --version 2 \
  --enable lecture_chapters interactive_questions lecture_studio \
  --previous ~/edtech-signed/<slug>/features.json \
  --out ~/edtech-signed/<slug>/features.json --force
```

`--force` is needed because `--out` replaces the last file (which `--previous` has just read). Without it the
script refuses to replace any existing file. It never writes over the signing key (by path, symbolic link or hard
link, even with `--force`), never writes through a symbolic link, and never reads a key that sits inside a git
repository.

- `--client` is the client's folder name in `clients/`. A file for one client is refused by every other server.
- `--version` must be higher than every file you signed before for this client. Pass the last file as `--previous`
  and the script refuses a version that is not higher. Servers refuse a lower version too.
- `--expires-days` defaults to 365. Sign a new one well before it expires: `features_status` warns from 10 days
  before (`WARNING`) and again from 3 days (`CRITICAL`). After expiry the server keeps the file's features for a
  7-day grace (CRITICAL log line, `features_status` exit 4), then switches every feature OFF.
- Unknown feature names are refused.

Keep the signed files (`~/edtech-signed/<slug>/`): the last one is your `--previous` next time.

## Copy it to the server yourself

The file is not secret, but it is checked before it is used. From your computer:

```bash
shasum -a 256 ~/edtech-signed/<slug>/features.json
scp ~/edtech-signed/<slug>/features.json deploy@<server>:features.json
```

On the server, in the root shell, compare `sha256sum /home/deploy/features.json` with your hash, then install it as
in [§4.1](TESTING_AND_DEPLOYMENT_GUIDE.md#41-signed-features-file-captain) (`/etc/edtech/features/features.json`,
root:root 644, atomic `mv`).

## Check it with `features_status`

From the app directory on the server:

```bash
PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status
```

You should see `signature:  valid`, your client, your version, the features you enabled, the expiry, and
`verdict: VALID`. Exit `1` means the server rejected the file and every feature is OFF: the line says why
(wrong key, another client, expired, older version). Exit `2` means it is valid but expires within 10 days
(`WARNING`) or 3 days (`CRITICAL`). Exit `4` (`GRACE`) means the file has expired and is in its 7-day grace period:
its features stay ON until the date shown, then every feature is OFF; sign and install a new version now. A
`requires:` line means the file enables a feature without one it needs (only a hand-made file can; this script
refuses it); the server keeps that feature OFF.

## Taking features away

Sign a new, higher version with fewer features. To switch every signed feature off, remove the file on the
server (`rm /etc/edtech/features/features.json`): within a few seconds the server has none.
