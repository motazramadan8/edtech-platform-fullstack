# Deploying

This file used to hold Captain English's first-time setup. It was outdated (token clone, build on the server, no
backup) and has been replaced. Use:

- **[docs/SERVER_CONTRACT.md](docs/SERVER_CONTRACT.md)**: what every client server must look like (OS, users,
  network, layout, env keys, images, backups, monitoring), and how Captain English differs today.
- **[docs/VPS_SPEC.md](docs/VPS_SPEC.md)**: what a teacher must buy.
- **[docs/DEPLOY_SCRIPT.md](docs/DEPLOY_SCRIPT.md)**: the deploy itself (`deploy.sh vX.Y.Z`), exit codes, rollback.
- **The runbook, [docs/TESTING_AND_DEPLOYMENT_GUIDE.md](docs/TESTING_AND_DEPLOYMENT_GUIDE.md)** §3–§5: env keys,
  nginx, the hand procedure for backups, nginx reloads and rollback, and the deploy log.

The old text is in git history: `git show 3cad9ec:DEPLOY.md`.
