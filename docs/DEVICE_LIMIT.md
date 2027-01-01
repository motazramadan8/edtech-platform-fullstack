# Devices per student

Signed feature `device_limit` ([FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md)): OFF by default and not released, so it
is signed for a client only by name, never by `--all`. OFF: sign-in, refresh and requests behave as without it, no device
row is written or read, and the staff routes answer 404. Code: `backend/devices/`.

## Rules

- Only students are counted, never parents or staff.
- **A device** is a random id (16 to 64 letters, digits, `-`, `_`) that the student app makes once, keeps in the browser's
  storage and sends at sign-in. No IP address, no fingerprint. It only tells browsers apart: it never gives access. It is
  never sent out again, to staff or to students. Without a usable id every sign-in is
  a new device: one shared "unknown" place would let any number of browsers in.
- **Settings** (staff, Settings > Student devices; needs the change permission of the settings tables): the number, 1 to 5
  or none (the state after switching on: nobody is limited until staff choose a number), and what happens over the limit:
  - *refuse the new device* (default): 403 `device_limit`, after the right password only; it is no failed attempt.
  - *sign out the device used longest ago*: as many as needed. A device with a running exam is skipped; when that leaves
    none, the sign-in is refused with 403 `device_limit_exam`.
- **A student's own number** (student page; needs the permission to change that student) replaces the academy's number.
- **Removing a device** ends its sessions at once: its refresh tokens are blacklisted and its next request gets
  401 `device_signed_out` with `reason` `removed` or `replaced`. Only the slot is freed. The row is kept
  (`removed_at`, `removed_reason`, `removed_by`), and so is every usage, sale and behaviour row. A video address that
  is already open works until it expires (at most 1 hour).
- A device not seen for 30 days (or the refresh token's lifetime, if longer) frees its slot by itself.
- **Students who are signed in when the feature goes on** stay signed in. Their device is counted at the next token
  refresh, also above the limit. An app that sends no id there is asked for it once (`device_id_wanted`); at the refresh
  after that it is counted as a device without an id, once per session. Lowering the number throws nobody out either.
- Signing out keeps the slot. A password change keeps the device and ends the other devices' sessions, as before.

Every change is written to the security log (ids only): `student_device_removed` (by staff or automatic),
`student_device_limit_changed`, `device_limit_settings_changed`.

## How it works

Both tokens carry the pk of a `StudentDevice` row (claim `device`). A browser that signs in again after its device was
removed gets a new row, so old tokens never come back to life. Sign-in, refresh and removal lock the student's account
row, so two sign-ins at the same moment cannot both take the last slot. With the feature on, a signed-in request of a
student costs one read by primary key (`devices/authentication.py`); staff, parents and the feature OFF cost none.

## Limits to tell the academy

Another browser on the same phone, private browsing or cleared site data is a new device, and Safari may clear a page's
storage after 7 days without a visit: 2 or more is the better number. It stops ordinary account sharing, not a skilled
person who copies the id. An app or browser that keeps no id takes a new place at each sign-in; the old ones go after 30 days or
when staff remove them.
