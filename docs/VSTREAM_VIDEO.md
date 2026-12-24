# VStream video hosting

Status: PR-V1 of `LMS_VSTREAM_DESIGN` (catalog, config, module row). Nothing is visible to students or staff yet.

## What exists

- Signed feature `vstream_video` (`backend/core/features.py`): OFF by default, `released=False` (so
  `features_sign.py sign --all` never enables it), requires `lecture_studio`, `gated_since` empty. The control plane
  switches it on per client in the signed file (`docs/FEATURES_SIGNING.md`). Its key is generated into
  `features.gen.ts` of both apps (`scripts/flags.py gen`).
- Module row `vstream_video` in `backend/core/modules.py` (gated per view with `requires_feature`).
- App `backend/vstream/`: `factory.py` (`get_client()`), a placeholder `POST /api/vstream/webhook/` (name
  `vstream-webhook`). No models, no migrations, no UI, no seed.
- With the feature OFF the webhook answers 404 to everybody; the rest of the platform is unchanged.

## Feature versus config

The FEATURE says whether a client may use VStream; the CONFIG says whether this server has library credentials.
Feature ON but config incomplete: the endpoints answer 503 `{code: 'not_configured'}`. Feature OFF: 404.

## Environment (server `backend/.env`, all EMPTY by default, never in git or chat)

| Name | Meaning |
| --- | --- |
| `VSTREAM_API_KEY` | library-scoped key (scopes videos:read, videos:write, playback:sign, analytics:read) |
| `VSTREAM_LIBRARY_UUID` | the client's library |
| `VSTREAM_SIGNING_KEY_ID` | signing key id (playback tokens) |
| `VSTREAM_SIGNING_SECRET` | signing secret (playback tokens) |
| `VSTREAM_WEBHOOK_SECRET` | `whsec_*` of the library (webhook verification) |
| `VSTREAM_API_BASE` | optional API base override |

`vstream.factory.get_client()` returns `None` unless the first five are all set (and the Real client, from PR-V2's `vstream/client.py`, when they are; until V2 merges it returns `None` always). `VSTREAM_MODE=demo` selects the Demo client, honoured only with DEBUG on and no `DEPLOY_CLIENT_SLUG`; empty by default. Secrets are never logged or
serialised; the client object hides them from `repr`.

## Provisioning (one library per client)

1. The owner creates the library and its scoped key in the VStream dashboard (library settings: signed URLs on,
   allowed domain, webhook URL `https://<client-api-host>/api/vstream/webhook/`, events video.ready/failed/uploaded/
   deleted). Basic DRM (`aes128_signed`) by default.
2. With that key, read `GET /libraries/{lib}/signing-credentials` once: signing key id, signing secret, webhook secret.
3. The owner types the values into that client's server `.env` (rotation yearly, by the owner).
4. The control plane signs `vstream_video` for that client.

## Later PRs

V2 client, fakes and signing; V3 models, webhook, reconcile, usage snapshots; V4 staff upload; V5 student playback;
V6 tracking and library list; V7 usage screen; V8 release switch.
