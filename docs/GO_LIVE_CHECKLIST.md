# Go-live checklist (before real students use a client's server)

Every item is checked by the owner on the client's live server and ticked in that client's deploy log.
Items come from owner decisions; add new ones here, never remove one without a decision.

## Accounts
- [ ] **Reset the password of every UAT account** (staff, test students, test parents created during user
      acceptance testing), or deactivate the account. Record who did it and when. *(Owner decision, 2026-12-06.)*
- [ ] No live account uses a password that ever appeared in this repository's history (old local database,
      old seed command defaults). Admin accounts that were ever used locally get a new password.
- [ ] No account with the old seed-command default phone number exists, or it has a new password and is needed.

## Secrets
- [ ] The live `SECRET_KEY` is a fresh random value: not a `django-insecure-` key and not any value from this
      repository's history. Check without printing it (a True/False check). Rotating it signs everyone out.
      *(Then merge the "refuse an insecure SECRET_KEY in production" change.)*

## Repository (public)
- [ ] GitHub → Settings → Actions → fork pull request workflows: **require approval for all external
      contributors**.

## Known, accepted for now (owner decisions, 2026-12-06)
- Parent accounts sign in with their phone number as the password (business requirement). Per-phone and
  per-IP throttling and security logging stay on. See docs/SECURITY_REMEDIATION_REPORT.md §2.
- The behaviour tracker (when `behavior_tracking` is on) records the first 100 characters of copied text.
