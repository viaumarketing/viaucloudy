# Installing ViauCloudy on a NAS

ViauCloudy runs as five small Docker containers that start together:

| Container | What it does |
|---|---|
| `server` | Media server: scans your folders, streams and transcodes video, accounts and subscriptions |
| `web` | The website: storefront, web player, admin dashboard |
| `db` | PostgreSQL database (not reachable from your network) |
| `caddy` | The single entrance on port **8080**; also does HTTPS for your own domain |
| `cloudflared` | Optional: Cloudflare Tunnel for access from the internet without opening ports |

You need a NAS (or Linux PC) with **Docker and Docker Compose v2**, **2 GB of RAM or more** (4 GB+
recommended), and SSH access. Your media folder is mounted **read-only**: ViauCloudy never changes or deletes
your files.

- [1. Install](#1-install) · [2. First start](#2-first-start) · [3. Hardware transcoding](#3-hardware-transcoding)
- [4. Access from the internet](#4-access-from-the-internet) · [5. Backups](#5-backups) · [6. Updates](#6-updates)
- [7. Troubleshooting](#7-troubleshooting) · [Files and settings](#files-and-settings)

## 1. Install

The installer asks a few questions (folder, media folder, port, address, user ids, time zone, hardware
transcoding), each with a sensible default you can accept with Enter, creates
`.env` with a random database password and starts ViauCloudy. Running it again later is safe: it never
overwrites your `.env`.

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | bash
```

Run it as root (see your NAS below). Prefer to do it by hand? Download `viaucloudy-<version>.zip` from the
[Releases page](https://github.com/viaumarketing/viaucloudy/releases) and unzip it into one folder on the NAS (or copy
the `deploy/` folder of the repository), rename `.env.example` to `.env`, fill in the three required values at the
top, then run `docker compose up -d` in that folder.

### Synology (DSM 7.2)

1. **Package Center** → install **Container Manager**.
2. **Control Panel → Terminal & SNMP** → tick **Enable SSH service** → **Apply**.
3. Find your user and group id: **Control Panel → User & Group** shows the names; the ids come from SSH in step 4
   (`id yourname`, typically `uid=1026` and `gid=100`).
4. On your computer open a terminal (Windows: PowerShell) and run `ssh yourname@<NAS-IP>`, then `sudo -i`.
5. Run the install command above. Accept the folder `/volume1/docker/viaucloudy`; the media folder is usually
   `/volume1/video`.
6. If the Synology firewall is on: **Control Panel → Security → Firewall → Edit Rules** → allow port **8080**.

The containers appear in **Container Manager → Container**, where you can see their status and stop / start them.
For logs use the commands in [Troubleshooting](#7-troubleshooting).
Hardware transcoding works on Intel models (e.g. DS224+, DS423+, DS920+): answer `intel` in the installer.

### QNAP (QTS / QuTS hero)

1. **App Center** → install **Container Station** and open it once.
2. **Control Panel → Network & File Services → Telnet / SSH** → enable SSH → **Apply**.
3. `ssh admin@<NAS-IP>` from your computer, then run the install command. Folder: `/share/Container/viaucloudy`,
   media for example `/share/Multimedia`. Use `PUID=1000`/`PGID=100` or the ids from `id <user>`.

### Unraid (6.12 / 7)

1. **Apps** → install **Docker Compose Manager** (adds `docker compose`).
2. Open the terminal (**>_** icon, top right) and run the install command. Folder:
   `/mnt/user/appdata/viaucloudy`, media for example `/mnt/user/Media`, `PUID=99`, `PGID=100`.
3. Keep `appdata` on a cache pool (Shares → appdata → Primary storage: Cache) - the database is much faster there.

Intel GPUs need the **Intel GPU TOP** plugin, NVIDIA GPUs the **Nvidia-Driver** plugin (see section 3).

### TrueNAS SCALE (24.10 or newer)

1. **Apps** → **Configuration → Choose Pool** (this starts Docker).
2. **Datasets** → create a dataset for ViauCloudy, e.g. `tank/apps/viaucloudy` (Dataset Preset: Apps).
3. Make sure the media dataset can be read by the user you will use (the `apps` user is uid/gid **568**).
4. **System → Shell**, then `sudo -i` and run the install command with
   `--dir /mnt/tank/apps/viaucloudy` added at the end (`... | bash -s -- --dir /mnt/tank/apps/viaucloudy`).
   The folder is required on TrueNAS: the system disk is replaced on every TrueNAS update.

ViauCloudy runs next to the TrueNAS app catalog (it does not appear under **Apps**); it starts again
automatically after a reboot.

### Any Linux server

Install Docker Engine (<https://docs.docker.com/engine/install/>), then run the install command with `sudo`.
Default folder: `/opt/viaucloudy`.

### Without questions (scripts, automation)

```bash
sudo ./install.sh --yes --dir /volume1/docker/viaucloudy --media /volume1/video \
  --port 8080 --public-url http://192.168.1.10:8080 --puid 1026 --pgid 100 --tz Europe/Amsterdam --hw intel
```

`./install.sh --help` lists every option (`--tunnel-token`, `--version`, `--no-start`, ...).

## 2. First start

1. Open **http://\<NAS-IP\>:8080**. The first account you create becomes the **owner** (administrator).
2. **Admin → Libraries** → add your folders. Your media folder is visible inside ViauCloudy as `/media`, so a
   NAS folder `/volume1/video/Movies` becomes `/media/Movies`. File naming tips:
   [MEDIA_NAMING.md](https://github.com/viaumarketing/viaucloudy/blob/main/docs/MEDIA_NAMING.md).
3. **Admin → Settings** → enter a TMDB API key (free at themoviedb.org) for posters and descriptions, and
   optionally TheTVDB, Stripe (payments) and e-mail (SMTP).
4. Stripe: in the Stripe dashboard add the webhook endpoint `<PUBLIC_URL>/api/v1/billing/webhook`.
5. TVs sign in with a code at `<PUBLIC_URL>/activate`.

Need another media folder (for example on a second volume)? Create `docker-compose.override.yml` next to
`docker-compose.yml`:

```yaml
services:
  server:
    volumes:
      - /volume2/Anime:/media2:ro
    environment:
      - MEDIA_ROOTS=/media,/media2
```

and add it to `COMPOSE_FILE` in `.env` (e.g. `COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml`).

## 3. Hardware transcoding

Transcoding converts videos a device cannot play directly. A GPU does this far faster than the CPU and lets
several people watch at once. All add-ons are switched on in `.env` with `COMPOSE_FILE`, followed by
`docker compose up -d`.

**Intel / AMD** (most NAS with an Intel Celeron, Pentium, Core or N100 CPU; AMD Ryzen with Radeon graphics):

1. Check over SSH that the NAS has a GPU device: `ls -l /dev/dri` must list `renderD128`.
2. In `.env`: `COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml`
3. `docker compose up -d`. In **Admin → Settings → Transcoding** choose **VAAPI** (Intel and AMD) or
   **Quick Sync** (Intel, often faster) - or set `HW_ACCEL=qsv` in `.env`.
4. Check: `docker compose exec server vainfo --display drm --device /dev/dri/renderD128` lists the supported
   codecs. The server log says `GPU /dev/dri/renderD128 is available for hardware transcoding`.

**NVIDIA**: install the NVIDIA driver and container toolkit first (Unraid: Nvidia-Driver plugin; TrueNAS: Apps →
Configuration → Settings → Install NVIDIA Drivers; Linux: NVIDIA Container Toolkit). Check with `nvidia-smi`, then
set `COMPOSE_FILE=docker-compose.yml:docker-compose.nvidia.yml` and run `docker compose up -d`.
`docker compose exec server nvidia-smi` must show the GPU.

**Transcoding in RAM** (8 GB+ RAM): add `docker-compose.tmpfs.yml` to `COMPOSE_FILE` (combine with `:`, e.g.
`docker-compose.yml:docker-compose.vaapi.yml:docker-compose.tmpfs.yml`), then run
`docker compose up -d --renew-anon-volumes` once.

## 4. Access from the internet

Pick one. Afterwards set `PUBLIC_URL` in `.env` to the new address and run `docker compose up -d`.

**A. Cloudflare Tunnel** - no open ports, works behind any router.

1. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**, give it a name.
2. Copy the token (the long text after `--token` in the install command shown).
3. **Public Hostname** tab → add e.g. `watch.example.com`, Service **Type HTTP**, **URL `caddy:8090`**
   (8090, not 8080: this entrance exists only inside Docker and trusts the visitor address Cloudflare passes on,
   so sign-in limits apply to each visitor instead of to all of them together).
4. In `.env`: `TUNNEL_TOKEN=<token>`, `COMPOSE_PROFILES=tunnel`, `PUBLIC_URL=https://watch.example.com`.
5. `docker compose up -d`

Cloudflare's terms limit how much video may be served through their network. For a busy service, use B.

**B. Your own domain with automatic HTTPS** (needs a public IP address and port forwarding):

1. DNS: an `A` record for `watch.example.com` pointing at your public IP address.
2. In `.env`: `SITE_ADDRESS=watch.example.com, :8080`, `PUBLIC_URL=https://watch.example.com`,
   `COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml`.
3. Router: forward TCP 80 and TCP+UDP 443 to the NAS. If the NAS itself uses 80/443 (Synology, QNAP), set
   `HTTP_REDIRECT_PORT=8081` and `HTTPS_PORT=8443` and forward router port 80 → 8081, 443 → 8443.
4. `docker compose up -d`. The certificate is issued within a minute (`docker compose logs caddy`).

**C. Tailscale** - private access for family and friends only: install Tailscale on the NAS and on their devices,
then use `http://<nas-tailscale-name>:8080`.

**Already using another reverse proxy?** (Synology **Login Portal → Advanced → Reverse Proxy**, Nginx Proxy Manager,
Traefik, Tailscale Serve.) Point it at `http://<NAS-IP>:8080` and tell ViauCloudy which address the proxy connects
from, so it sees each visitor's own address: in `.env` set `TRUSTED_PROXIES` to the proxy's IP address, or, for a
proxy running on the NAS itself, `TRUSTED_PROXIES=172.16.0.0/12` (Docker's internal network; only if your home
network does not use 172.16.x - 172.31.x addresses). Never put your whole home network there: anyone in it could
then pretend to be someone else and get around the sign-in attempt limit.

## 5. Backups

```bash
sudo /volume1/docker/viaucloudy/scripts/backup.sh --dest /volume1/backup/viaucloudy --keep 14
```

Each backup is a folder `viaucloudy-YYYYMMDD-HHMMSS` with the database, the settings/artwork folder and your
`.env` (it contains passwords - keep backups private). ViauCloudy keeps running meanwhile. Your media files are
not part of it. Schedule it daily:

- **Synology**: Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script. General: user
  `root`. Schedule: daily 03:00. Task Settings → Run command:
  `bash /volume1/docker/viaucloudy/scripts/backup.sh --dest /volume1/backup/viaucloudy`
- **Unraid**: User Scripts plugin → Add New Script → paste the command → schedule Daily.
- **TrueNAS**: System → Advanced → Cron Jobs → Add (user root, daily).
- **QNAP / Linux**: a cron entry, e.g. `0 3 * * * /share/Container/viaucloudy/scripts/backup.sh`
  (QNAP: add it to `/etc/config/crontab`, then run
  `crontab /etc/config/crontab && /etc/init.d/crond.sh restart`).

Restore (replaces the current database and settings; asks for confirmation):

```bash
sudo ./scripts/restore.sh latest                         # newest backup in ./backups
sudo ./scripts/restore.sh /volume1/backup/viaucloudy/viaucloudy-20260101-030000
```

Moving to a new NAS: install ViauCloudy there, copy the backup folder over, run `restore.sh <folder>`.

## 6. Updates

```bash
sudo /volume1/docker/viaucloudy/scripts/update.sh
```

It makes a backup, downloads the new version, restarts and removes the old images. Database changes are applied
automatically. To stay on or move to a specific release: `update.sh --version 1.2.0`.

## 7. Troubleshooting

All commands run in the ViauCloudy folder (`cd /volume1/docker/viaucloudy`).

| Problem | Fix |
|---|---|
| `POSTGRES_PASSWORD is not set` / `MEDIA_PATH is not set` / `PUBLIC_URL is not set` | Fill in the three values at the top of `.env`. |
| Page does not load | `docker compose ps` - all should be `Up` (`healthy`). Port taken? Change `HTTP_PORT`. Firewall? Allow the port. |
| `server` keeps restarting | `docker compose logs server`. A database password error means `POSTGRES_PASSWORD` was changed after the first start - put the old one back. |
| `... is not writable by 1026:100` | `PUID`/`PGID` do not match the owner of the data folder: `sudo chown -R <PUID>:<PGID> data/config data/transcode`. |
| `/config is mounted read-only` | Only the media folder may end in `:ro` in `docker-compose.yml` / your override file. |
| Library is empty / folder not found | The media folder must be readable by `PUID`; paths inside ViauCloudy start with `/media`. |
| `GPU /dev/dri/renderD128 ... not accessible` | Run `sudo chmod 666 /dev/dri/renderD128` on the NAS (again after each reboot), or set `PUID=0`. |
| HTTPS certificate fails | Ports 80/443 must reach the NAS from the internet and DNS must point at your IP: `docker compose logs caddy`. If it says `permission denied`: `sudo chown -R root:root data/caddy`. |
| Everyone gets "too many attempts" when signing in | All visitors arrive from one address: Cloudflare Tunnel must use `caddy:8090`; another reverse proxy needs `TRUSTED_PROXIES` (see [section 4](#4-access-from-the-internet)). |

Logs: `docker compose logs -f server` (also `web`, `caddy`, `db`). Restart everything: `docker compose restart`.

## Files and settings

```
viaucloudy/
├── README.md                     this guide
├── .env                          your settings (every option explained in .env.example)
├── docker-compose.yml            the stack - no need to edit
├── docker-compose.*.yml          add-ons: vaapi, nvidia, tmpfs, https, build
├── caddy/Caddyfile               reverse proxy configuration
├── scripts/                      install.sh, backup.sh, restore.sh, update.sh
├── data/                         everything ViauCloudy stores (DATA_PATH)
│   ├── postgres/                 database
│   ├── config/                   secret key, artwork, image cache
│   ├── transcode/                temporary transcodes (safe to delete)
│   └── caddy/                    HTTPS certificates
└── backups/                      created by backup.sh
```

Building the images yourself or developing: see [deploy/docker/README-dev.md](https://github.com/viaumarketing/viaucloudy/blob/main/deploy/docker/README-dev.md).
