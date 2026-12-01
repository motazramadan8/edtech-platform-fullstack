# VPS spec: what a teacher must buy

One server per teacher. Give this page to the teacher (or buy it for them). The technical contract behind it is
[SERVER_CONTRACT.md](SERVER_CONTRACT.md).

## Must have

| Item | Minimum | Why |
| --- | --- | --- |
| CPU | **4 vCPU**, x86_64 (Intel/AMD). **Not ARM** (e.g. not Ampere/Graviton plans) | the platform's images are built for x86_64 only. 4 vCPU served about 100 students online at the same time in our load test |
| RAM | **8 GB** | database, web workers, background worker and Redis on one machine |
| Disk | **80 GB SSD or NVMe** (more for self-hosted video, see below) | system, database, uploads and 10 local backup copies |
| Operating system | **Ubuntu 24.04 LTS, 64-bit**, clean install (no control panel such as cPanel/Plesk, no pre-installed web server) | the only system we test on |
| Network | one public **IPv4** address; ports 22, 80 and 443 open at the provider; unmetered traffic or at least 10 TB/month | students stream video from this server |
| Access | root password or SSH key from the provider, and a web **console / rescue mode** in the provider's panel | needed once for setup and if SSH ever locks us out |
| Location | Europe (e.g. Germany, Netherlands, France) or the Middle East | low latency to Egypt |
| Domain | a domain the teacher owns, with access to its DNS settings | we add 4 names: `@`, `www`, `dashboard`, `api` |

## Strongly recommended

- **Provider snapshots or backups** switched on (paid add-on at most providers).
- **Two-factor login** on the hosting account.
- **Upload bandwidth** of at least 200 Mbit/s, stable. Video is limited by the server's upload speed: our first
  server measured 1.2–120 Mbit/s and that capped video at roughly 30–80 viewers at once.
- A place for the **off-site backup copy**: an S3-compatible bucket (e.g. Backblaze B2, Wasabi, Hetzner/Contabo
  Object Storage) or a small second server. About the size of the disk.

## Video and disk size

If the teacher uploads lectures to the platform (not YouTube/Vimeo links), plan disk for it:

```
disk ≥ 20 GB + (video and uploads) × 11 + 30 % free
```

The ×11 is the live copy plus up to 10 local backup copies. Example: 30 GB of video → 20 + 30 × 11 = 350 GB,
plus 30 % free ≈ **455 GB**. For a lot of video, ask us about object storage (S3) instead of a bigger disk.

## Examples that fit (check the provider's current offers)

| Provider | Plan | Notes |
| --- | --- | --- |
| Contabo | Cloud VPS with ≥ 4 vCPU / 8 GB | our first server; generous disk, variable upload speed |
| Hetzner | CPX31 or larger (x86, not the CAX ARM line) | stable network; add a volume for video |

## What to send us

- The provider, plan and server IP.
- That the root password was **changed** after the provider emailed it.
- Nothing else: we never ask for passwords. Setup follows
  [SERVER_INSPECTION_CHECKLIST.md](SERVER_INSPECTION_CHECKLIST.md) Part A, done by the owner.
