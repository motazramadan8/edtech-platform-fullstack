"""Inspect a docker-save archive, including files removed by later layers."""
import hashlib
import json
import re
import sys
import tarfile
from pathlib import PurePosixPath

# Require actual PEM payload and standalone token boundaries. Libraries contain
# header literals and encoded fonts contain coincidental token-like substrings.
secret = re.compile(
    rb"-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=]{48,}"
    rb"|(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{80,}|"
    rb"AKIA(?![A-Z0-9]{9}EXAMPLE)[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{20,})(?![A-Za-z0-9_])"
)
sensitive = re.compile(r"(?:PASSWORD|SECRET|PRIVATE_KEY|API_KEY|ACCESS_KEY|TOKEN)$", re.I)
errors = set()
with tarfile.open(sys.argv[1]) as archive:
    manifest, = json.load(archive.extractfile("manifest.json"))
    config = json.load(archive.extractfile(manifest["Config"]))
    for entry in config["config"].get("Env", []):
        name, _, value = entry.partition("=")
        print("env", name)
        if (value and sensitive.search(name)) or secret.search(value.encode()):
            errors.add("sensitive env: " + name)
    for line in config.get("history", []):
        if secret.search(line.get("created_by", "").encode()):
            errors.add("credential signature in build history")
    for layer in manifest["Layers"]:
        print("layer", layer, flush=True)
        with tarfile.open(fileobj=archive.extractfile(layer), mode="r|*") as files:
            for member in files:
                path = PurePosixPath(member.name)
                name = path.name
                if (name == ".env" or name.startswith(".env.") or name in
                    {"client-config.json", ".netrc", ".npmrc", "id_rsa", "id_ed25519"} or name.endswith((".p12", ".pfx", ".key"))):
                    errors.add("sensitive path: " + str(path))
                if member.isfile():
                    stream = files.extractfile(member)
                    # Debian gnutls28 3.8.9-3+deb13u4 contains public PEM material.
                    # Permit only the byte-for-byte upstream amd64 object, including path.
                    upstream = str(path) == "usr/lib/x86_64-linux-gnu/libgnutls.so.30.40.3"
                    digest = hashlib.sha256() if upstream else None
                    matched = False
                    overlap = b""
                    while chunk := stream.read(1024 * 1024):
                        if digest is not None:
                            digest.update(chunk)
                        if secret.search(overlap + chunk):
                            matched = True
                            if not upstream:
                                break
                        overlap = chunk[-256:]
                    if matched and (digest is None or digest.hexdigest() !=
                                    "4b14edde42e7cbeefd8a6d88d035e096f2e6412a535388bb1d073a1c196e2822"):
                        errors.add("credential signature: " + str(path))
if errors:
    sys.exit("\n".join(sorted(errors)))
