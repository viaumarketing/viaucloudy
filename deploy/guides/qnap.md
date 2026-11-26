# ViauCloudy on a QNAP NAS

Described for **QTS 5.1 / 5.2** (QuTS hero is the same) with **Container Station 3**. Menu names can differ
slightly in other versions. Allow about 20 minutes.

[1. Prepare the NAS](#1-prepare-the-nas) · [2. Get the ViauCloudy files](#2-get-the-viaucloudy-files) ·
[3. Create the application](#3-create-the-application-in-container-station) · [4. First start](#4-first-start) ·
[5. Hardware transcoding](#5-hardware-transcoding) · [6. Backups and updates](#6-backups-and-updates) ·
[Troubleshooting](#troubleshooting)

> **Port 8080 is taken on QNAP.** The QTS admin page itself uses port 8080, so this guide uses **8180** for
> ViauCloudy.

## 1. Prepare the NAS

1. **App Center** → search **Container Station** → **Install**, then open Container Station once. This creates
   the shared folder `Container`.
2. **Your media folder.** Shared folders are at `/share/<name>` on the NAS. The default media folder
   `Multimedia` is `/share/Multimedia`. Put movies and shows in separate subfolders, for example
   `Multimedia/Movies` and `Multimedia/TV Shows`.
3. **The user ViauCloudy runs as.** Create a user that can read your media:
   **Control Panel → Privilege → Users → Create → Create a User**. Name it `viaucloudy`, set a password, and
   under **Shared Folder Permission** give it **Read only** on `Multimedia` and **Read/Write** on `Container`.
4. **Turn on SSH:** **Control Panel → Network & File Services → Telnet / SSH** → tick **Allow SSH
   connection** → **Apply**.
5. **Connect:** on your computer, open PowerShell (Windows) or Terminal (macOS) and run (your NAS address):

   ```bash
   ssh admin@192.168.1.10
   ```

   QTS shows a **Console Management** menu: type `Q` and Enter, then `Y` and Enter to get to the command line.
   (If you log in with an administrator other than `admin`, put `sudo` in front of `bash` in the commands below.)
6. **Find the user and group id:**

   ```bash
   id viaucloudy
   ```

   Example result: `uid=1000(viaucloudy) gid=100(everyone) groups=100(everyone)`. Here **PUID = 1000** and
   **PGID = 100**. Use your numbers.

## 2. Get the ViauCloudy files

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | bash -s -- --no-start --port 8180
```

| Question | Answer |
|---|---|
| Install folder | press Enter for `/share/Container/viaucloudy` |
| Folder with your movies and TV shows | e.g. `/share/Multimedia` |
| Port for the website | press Enter for `8180` |
| Address people will use | press Enter (it suggests `http://<NAS-IP>:8180`) |
| PUID / PGID | the numbers from step 1.6 |
| Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
| Hardware transcoding | `intel` on Intel models with `/dev/dri` (see [step 5](#5-hardware-transcoding)), otherwise `none` |
| Cloudflare Tunnel token | press Enter to skip |

It ends with `Files are ready in /share/Container/viaucloudy`. Now see which compose files your choice needs:

```bash
grep '^COMPOSE_FILE=' /share/Container/viaucloudy/.env
```

No output means only `docker-compose.yml`. `COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml` means
both files.

## 3. Create the application in Container Station

1. **Container Station → Applications → Create**.
2. **Application name:** `viaucloudy`. Use exactly this name: the backup and update scripts look for it.
3. Paste this into the YAML editor. It loads the ViauCloudy files from the folder you just prepared, so all your
   settings stay in `.env`:

   ```yaml
   # ViauCloudy - the real configuration is in /share/Container/viaucloudy (settings: .env)
   include:
     - path:
         - /share/Container/viaucloudy/docker-compose.yml
         # Hardware transcoding (Intel): remove the # at the start of the next line
         #- /share/Container/viaucloudy/docker-compose.vaapi.yml
   ```

   List the same files as the `COMPOSE_FILE` line from step 2. Indentation matters: use spaces, not tabs.
4. Click **Validate**, then **Create**. Container Station downloads ViauCloudy (a few minutes the first time)
   and starts it.
5. **Containers** should list `viaucloudy-db-1`, `viaucloudy-server-1`, `viaucloudy-web-1` and
   `viaucloudy-caddy-1`. If the names start differently, add `COMPOSE_PROJECT_NAME=<prefix>` (the part before
   `-db-1`) to `.env`, otherwise the backup script cannot find the database
   ([why](../README.md#4-using-your-nass-container-app)).

> **If Validate complains about `include`**, your Container Station is too old for it. Update Container
> Station in App Center, or start ViauCloudy over SSH instead. The containers then appear under
> **Containers**:
>
> ```bash
> cd /share/Container/viaucloudy && docker compose up -d
> ```

## 4. First start

1. Open **`http://192.168.1.10:8180/setup`** (your NAS address) and follow
   [First-run setup](../README.md#3-first-run-setup).
2. When you add libraries, your media folder is called `/media` inside ViauCloudy: `Multimedia/Movies` becomes
   `/media/Movies`. QNAP's `.@__thumb` and `@Recycle` folders are ignored automatically.
3. If the QTS firewall (**QuFirewall**) is installed, allow TCP port 8180 from your home network.

## 5. Hardware transcoding

**Intel models** (for example the TS-x64 series with a Celeron N5095/N5105, or the TS-x53D series with a
Celeron J4125; check your CPU in **Control Panel → System → System Status**): an Intel Celeron, Pentium or
Core CPU with integrated graphics can transcode in hardware. AMD Ryzen models (for example the TS-x73A series)
have no graphics unit.

1. Check in the SSH window: `ls -ln /dev/dri` should list `renderD128`.
2. Add `docker-compose.vaapi.yml` in both places: in the application's YAML (**Applications → viaucloudy →
   Edit**) and in `.env` (`COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml`). Save and let Container
   Station re-create the application.
3. Check the log of `viaucloudy-server-1` (**Containers → viaucloudy-server-1 → Logs**):
   `GPU /dev/dri/renderD128 is available for hardware transcoding`.
4. VAAPI is now on. For Intel Quick Sync instead, add `HW_ACCEL=qsv` to `.env` (worth trying on 11th-gen Core
   and newer, and on N-series CPUs). Details and checks: [hardware-transcoding.md](hardware-transcoding.md).

**NVIDIA cards** need the **NVIDIA GPU Driver** from App Center, and the card assigned to Container Station in
**Control Panel → System → Hardware Resources**. Then follow the NVIDIA part of
[hardware-transcoding.md](hardware-transcoding.md). This guide has not been verified on QNAP NVIDIA setups.

## 6. Backups and updates

**Nightly backup.** QTS keeps scheduled tasks in `/etc/config/crontab`. In the SSH window:

```bash
mkdir -p /share/Container/viaucloudy-backups
echo "0 3 * * * PATH=$(dirname "$(command -v docker)"):/bin:/usr/bin:/sbin:/usr/sbin /share/Container/viaucloudy/scripts/backup.sh --dest /share/Container/viaucloudy-backups --keep 14 > /share/Container/viaucloudy-backups/last-run.log 2>&1" >> /etc/config/crontab
crontab /etc/config/crontab && /etc/init.d/crond.sh restart
```

This runs every night at 03:00. (The `PATH=` part lets the task find Container Station's `docker` command.)
Test it once by hand: `/share/Container/viaucloudy/scripts/backup.sh --dest /share/Container/viaucloudy-backups`.
The next morning, check that a new `viaucloudy-<date>-<time>` folder is there; if not, `last-run.log` in the
same folder says why. Copy the backups off the NAS with **HBS 3 (Hybrid Backup Sync)**. Restoring:
[Backups and restore](../README.md#6-backups-and-restore).

**Updating.** Container Station owns the containers, so `update.sh` refuses to touch them. Instead, in the
SSH window:

```bash
/share/Container/viaucloudy/scripts/backup.sh --dest /share/Container/viaucloudy-backups
cd /share/Container/viaucloudy && docker compose pull
```

The second command downloads the new version. Then let Container Station re-create the containers with it:
**Applications → viaucloudy → Edit**, and save without changes, or use its re-create / redeploy action if your
version has one. Database changes are applied automatically when the new version starts.
(Started ViauCloudy over SSH instead of as an application? Then simply run
`/share/Container/viaucloudy/scripts/update.sh`.)

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). QNAP specifics:

| Problem | What to do |
|---|---|
| The ViauCloudy page shows the QTS login instead | You used port 8080. Set `HTTP_PORT=8180` and `PUBLIC_URL=http://<NAS-IP>:8180` in `.env` and re-create the application. |
| `port is already allocated` | Another app uses the port. Pick a free one for `HTTP_PORT` (and `PUBLIC_URL`). |
| `required variable POSTGRES_PASSWORD is missing` | Container Station could not read `/share/Container/viaucloudy/.env`. Check that the path in the YAML is exactly right, or start over SSH as shown above. |
| Library empty, `permission denied` on `/media/...` | Give the PUID user **Read only** on the shared folder: **Control Panel → Privilege → Shared Folders → Edit Shared Folder Permission**. |
| Logs | **Containers → viaucloudy-server-1 → Logs**, or `cd /share/Container/viaucloudy && docker compose logs -f server`. |
