<!--
  EDITORS: the guides in deploy/guides/*.md link to these headings of this file by their anchors.
  Keep the heading text unchanged, or update every guide link when you rename or renumber one:
    "## 3. First-run setup"                 -> ../README.md#3-first-run-setup
                                               (linux, old-mac, omv, qnap, synology, truenas-scale, ugreen, unraid)
    "## 4. Using your NAS's container app"  -> ../README.md#4-using-your-nass-container-app
                                               (omv, qnap, truenas-scale, unraid)
    "## 6. Backups and restore"             -> ../README.md#6-backups-and-restore
                                               (linux, omv, qnap, synology, truenas-scale, ugreen, unraid)
    "## 7. Troubleshooting"                 -> ../README.md#7-troubleshooting
                                               (linux, old-mac, omv, qnap, synology, truenas-scale, ugreen, unraid)
  This file links to these guide headings: hardware-transcoding.md#troubleshooting,
  hardware-transcoding.md#when-transcoding-is-slow, remote-access.md#another-reverse-proxy-in-front.
  Guide file names are also listed in DOC_FILES in deploy/scripts/install.sh (copied into every install):
  update that list when you add, rename or remove a guide.
-->
# Installing Vyntrix on a NAS

Vyntrix turns your NAS into your own streaming service for family and friends: a website where the people you
invite sign up and watch, TV and phone apps, and an admin dashboard for libraries, access levels and users. Nobody
pays: you decide who may watch. It runs in Docker and reads your movie and TV folders **read-only**: it never
changes, moves or deletes your files.

**Step-by-step for your NAS:** [Synology](guides/synology.md) · [QNAP](guides/qnap.md) ·
[UGREEN](guides/ugreen.md) · [Unraid](guides/unraid.md) · [TrueNAS SCALE](guides/truenas-scale.md) · [openmediavault](guides/omv.md) ·
[Any Linux computer / Raspberry Pi](guides/linux.md) · [An old Mac (iMac 2010 and similar)](guides/old-mac.md)

**After installing:** [Hardware transcoding](guides/hardware-transcoding.md) ·
[Access from the internet](guides/remote-access.md) ·
[Posters and descriptions (TMDB / TheTVDB)](guides/metadata.md) · [Naming your files](guides/media-naming.md)

On this page: [1. What you need](#1-what-you-need) · [2. Quick start](#2-quick-start-5-minutes) ·
[3. First-run setup](#3-first-run-setup) · [4. Using your NAS's container app](#4-using-your-nass-container-app) ·
[5. Updates](#5-updates) · [6. Backups](#6-backups-and-restore) · [7. Troubleshooting](#7-troubleshooting) ·
[8. Files and settings](#8-files-and-settings)

Vyntrix runs as five small Docker containers that start together:

| Container | What it does |
|---|---|
| `server` | Media server: scans your folders, streams and converts video, accounts and their access |
| `web` | The website: sign-up and invite links, web player, admin dashboard, TV sign-in page |
| `db` | PostgreSQL 16 database (only the server can reach it) |
| `caddy` | The single entrance on port **8080**; also does HTTPS for your own domain |
| `cloudflared` | Optional: Cloudflare Tunnel, for access from the internet without opening router ports |

Everything Vyntrix stores lives in **one folder** on the NAS (the "Vyntrix folder", for example
`/volume1/docker/vyntrix`): your settings in `.env`, the database, artwork and certificates in `data/`.

> **Read this first**
>
> - **Your media, your responsibility.** Vyntrix is software: you decide what is on your server and who you share
>   it with. Check what the law in your country allows.
> - **Posters and descriptions:** TMDB and TheTVDB are free for non-commercial use, which fits a server you share
>   for free ([metadata.md](guides/metadata.md)).
> - **From the internet only over HTTPS.** Never forward port 8080, or your NAS's own admin ports, on your
>   router: passwords would travel unencrypted. Use one of the ways in
>   [remote-access.md](guides/remote-access.md). Cloudflare's terms limit video through its network (see there).
> - **Keep `.env` and your backups private** (database password, API keys), and keep a copy of the backups off
>   the NAS ([section 6](#6-backups-and-restore)).
> - Where the law in your country asks for them, add terms of use and a privacy policy (your own texts, in
>   **Admin → Settings → Legal**).

## 1. What you need

| | Minimum | Recommended |
|---|---|---|
| Processor | 64-bit: Intel/AMD (x86-64) or ARM (arm64), 2 cores | 4 cores, and an Intel CPU with graphics or an NVIDIA card for [hardware transcoding](guides/hardware-transcoding.md) |
| Memory | 2 GB of RAM free for Vyntrix | 4 GB or more in the NAS (8 GB or more to transcode in RAM) |
| Disk | about 2.5 GB for the program, plus artwork, database and transcoding space (10 GB or more) | the Vyntrix folder on an SSD or cache pool |
| Software | Docker with **Docker Compose v2**, and SSH access to the NAS | the current version of your NAS's container app |

- **Not supported:** 32-bit systems (32-bit ARM, i386). Images are published for `linux/amd64` and `linux/arm64`.
- **Memory use** (measured on a test system): about 0.2 GB for all containers together while idle, plus about
  0.25 GB (720p) to 0.4 GB (1080p) for each video being converted at that moment.
- **Direct play or transcoding.** When a device can play a file as it is, Vyntrix simply sends the file
  ("direct play"). That costs almost no CPU. It converts ("transcodes") only when the device cannot play the
  file, or when the viewer's access level allows a lower quality than the file has. A 1080p movie watched with a
  720p access level is always converted. Without a GPU, one 1080p conversion keeps several CPU cores busy. A
  Celeron, Atom or ARM NAS manages about one at a time.
- **Hardware transcoding** (much faster, several viewers at once) works with Intel graphics (Quick Sync, found on
  most Intel Celeron, Pentium, Core and N-series NAS processors), AMD Radeon graphics and NVIDIA cards, on
  x86-64 systems. AMD Ryzen NAS processors without graphics (e.g. V1500B, R1600) and ARM systems always convert
  on the CPU. Details: [hardware-transcoding.md](guides/hardware-transcoding.md).
- **Upload speed** matters for viewers outside your home. A converted stream needs about 3 Mbit/s (720p),
  6 Mbit/s (1080p) or 16 Mbit/s (4K) per viewer. Direct play needs the file's own bitrate.

## 2. Quick start (5 minutes)

This is the same on every NAS and Linux computer. Your [NAS guide](#installing-vyntrix-on-a-nas) shows each
step with the exact clicks for its interface, and how to run Vyntrix from the NAS's own container app instead
of the command line.

**1. Open a terminal on the NAS.** Enable SSH in the NAS settings. Then, on your computer, open a terminal
(Windows: **PowerShell**, macOS: **Terminal**) and run `ssh your-user@NAS-IP`. `NAS-IP` is the NAS's address on
your network, for example `192.168.1.10`.

**2. Find your user and group id.** Type `id` and press Enter. Note the numbers after `uid=` and `gid=`:

```text
uid=1026(alex) gid=100(users) groups=100(users),101(administrators)
```

Here PUID is **1026** and PGID is **100**. This user must be allowed to read your media folder.

**3. Run the installer:**

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash
```

(If you are already logged in as `root`, as on Unraid, leave out `sudo`.) It asks a few questions. Press Enter
to accept the suggestion shown in [brackets]:

| Question | What to answer |
|---|---|
| Install folder | the Vyntrix folder, e.g. `/volume1/docker/vyntrix` on Synology |
| Folder with your movies and TV shows | your media folder, e.g. `/volume1/video` |
| Port for the website | `8080`, or another free port (QNAP uses 8080 for its own admin page: choose e.g. `8180`) |
| Address people will use | `http://NAS-IP:8080` for now; change it when you set up [internet access](guides/remote-access.md) |
| User id / Group id (PUID / PGID) | the numbers from step 2 |
| Time zone | e.g. `Europe/Amsterdam`, `America/New_York` |
| Hardware transcoding | `intel`, `amd`, `nvidia` or `none` (it suggests what it finds) |
| Cloudflare Tunnel token | press Enter to skip |

The installer creates the folder, writes the settings file `.env` with a random database password, downloads
Vyntrix and starts it. When it says `Vyntrix is running`, continue with the
[first-run setup](#3-first-run-setup). Running it again later is safe: it never overwrites your `.env`.

<details>
<summary>Other ways: without questions, from a release download, or completely by hand</summary>

- **Without questions** (all options: add `--help` instead):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash -s -- \
    --yes --dir /volume1/docker/vyntrix --media /volume1/video --port 8080 \
    --public-url http://192.168.1.10:8080 --puid 1026 --pgid 100 --tz Europe/Amsterdam --hw intel
  ```

  `--no-start` only writes the files (the NAS guides use this before starting Vyntrix from the NAS app),
  `--version 1.2.3` picks a release, `--tunnel-token` switches on Cloudflare Tunnel.
- **From a release download:** download `vyntrix-<version>.zip` from the
  [Releases page](https://github.com/viaumarketing/viaucloudy/releases) (under **Assets**), unzip it on the NAS and
  run `sudo bash scripts/install.sh` inside the unzipped folder. It uses the files next to it, and its
  `.env.example` is pinned to that release.
- **By hand:** put `docker-compose.yml`, `.env.example`, `caddy/Caddyfile`, `db/healthcheck.sh` and the
  `docker-compose.*.yml` add-ons from this folder into one folder on the NAS. Copy `.env.example` to `.env` and fill in `POSTGRES_PASSWORD`
  (letters and digits, e.g. the output of `openssl rand -hex 24`), `MEDIA_PATH`, `PUBLIC_URL`, `PUID` and `PGID`.
  Then run `sudo docker compose up -d` in that folder.

</details>

## 3. First-run setup

Open **`http://NAS-IP:8080/setup`** in a browser (with your port, if you chose another one).

1. **Create the owner account.** The first account on a new server becomes the **owner**, the administrator who
   can change everything. It cannot be deleted or demoted, so use an e-mail address you will keep.
2. **Posters and descriptions:** **Admin → Settings → Metadata**. Paste a **TMDB** key (free for personal use)
   and, for TV shows, optionally a **TheTVDB** key. Check the metadata language and country. Do this before you
   add libraries, otherwise run **Refresh all metadata** afterwards. How to get the keys:
   [metadata.md](guides/metadata.md).
3. **Libraries:** **Admin → Libraries → Add library**. Enter a name, choose **Movies** or **TV Shows** and pick the
   folder. Inside Vyntrix your media folder is called **`/media`**, so the NAS folder `/volume1/video/Movies`
   is `/media/Movies`. Never mix movies and shows in one library. The first scan starts right away. Naming tips:
   [media-naming.md](guides/media-naming.md).
4. **Access levels.** A new server has two: **Family** (4 screens at once, 5 profiles, up to 4K) and **Friends**
   (2 screens, 3 profiles, up to 1080p). Change them or add your own (for example a "Kids" level with only the
   kids' library) in **Admin → Access levels**: screens at a time, profiles, best quality and which libraries.
   Nobody pays for anything.
5. **E-mail (recommended):** **Admin → Settings → Email**. Enter your mail server as an address such as
   `smtps://user:password@smtp.example.com:465`, plus the sender. Without it, e-mails such as password resets are
   not sent; they are only written to the server log.
6. **Invite people.** Sign-ups are closed, so strangers who find your server cannot make an account. In
   **Admin → Invites** make an invite link: pick the access level, who it is for, how many people may use it (1 to
   100), when the link stops working (1 to 365 days, or never) and how long their access lasts (or no end). Copy
   the link (`PUBLIC_URL/invite/...`) right away: it is shown only once. People who open it sign up or sign in and
   can watch at once. You can also create accounts and give them access in **Admin → Users**. To let anyone sign
   up, switch on **Anyone can sign up** in **Admin → Settings → General**; new accounts then get the access level
   you marked as the default, or wait until you give them access.
7. **TVs** sign in with a code: the TV shows a code and the address **`PUBLIC_URL/activate`**, which viewers open
   on their phone or computer.

A setting you put in `.env` (such as `TMDB_API_KEY`) wins over the dashboard and is shown there read-only.

## 4. Using your NAS's container app

The NAS guides start Vyntrix from the NAS's own container app: Synology **Container Manager**, QNAP
**Container Station**, Unraid **Compose Manager**, TrueNAS **Apps**, openmediavault **Compose**. There you can
start, stop and watch it like any other app. All of them work the same way:

1. The installer (with `--no-start`) prepares the Vyntrix folder and `.env` as usual. **All settings stay in
   that `.env`.**
2. In the NAS app you create a project (also called stack or application) named **`vyntrix`** and paste this
   short **project file** into it. Put your own Vyntrix folder in each line:

   ```yaml
   # Vyntrix project file. All settings are in /share/Container/vyntrix/.env
   include:
     - path:
         - /share/Container/vyntrix/docker-compose.yml
         # Add-ons: remove the # at the start of a line to switch one on.
         #- /share/Container/vyntrix/docker-compose.vaapi.yml    # Intel / AMD hardware transcoding
         #- /share/Container/vyntrix/docker-compose.nvidia.yml   # NVIDIA hardware transcoding
         #- /share/Container/vyntrix/docker-compose.tmpfs.yml    # transcode in RAM
         #- /share/Container/vyntrix/docker-compose.https.yml    # own domain with HTTPS (ports 80 + 443)
         #- /share/Container/vyntrix/docker-compose.tunnel.yml   # Cloudflare Tunnel
         #- /share/Container/vyntrix/docker-compose.nas-proxy.yml  # reverse proxy on the NAS itself
   ```

3. **Add-ons are switched on only in the project file.** NAS apps ignore the `COMPOSE_FILE` and
   `COMPOSE_PROFILES` lines in `.env`. Still keep `COMPOSE_FILE` in `.env` listing the **same** files. The helper
   scripts (`update.sh`, `backup.sh`, `restore.sh`) run from the command line and use it, so they start
   Vyntrix with the same add-ons. The installer already writes `COMPOSE_FILE` for the hardware you chose. For
   the tunnel, `COMPOSE_PROFILES=tunnel` in `.env` does the same for the command line as the tunnel line does
   in the project file.
4. **The project name must match.** After the first start, look at the container names in the NAS app (or run
   `sudo docker ps`). The database must be called `vyntrix-db-1`. If the NAS app adds its own prefix (TrueNAS
   calls it `ix-vyntrix-db-1`), add one line to `.env` with that prefix: `COMPOSE_PROJECT_NAME=ix-vyntrix`.
   Otherwise the helper scripts cannot find the running database.

**Synology is the exception:** Container Manager creates the project straight from the Vyntrix folder (no project
file), and you add hardware transcoding with two lines in `docker-compose.yml`. See
[synology.md](guides/synology.md).

The project file needs **Docker Compose 2.24.4 or newer**. Check this over SSH with `sudo docker compose version`
(older Synology systems: `sudo docker-compose version`). On older versions, start Vyntrix from the command line
instead (`cd` into the Vyntrix folder, then `sudo docker compose up -d`). The NAS app still shows the
containers, their status and their logs.

## 5. Updates

```bash
sudo /volume1/docker/vyntrix/scripts/update.sh        # your Vyntrix folder
```

It makes a backup, downloads the new version, restarts Vyntrix and removes the old images. Database changes are
applied automatically when the new version starts. Without the script:
`sudo docker compose pull && sudo docker compose up -d` in the Vyntrix folder.

**Started from a NAS app with a project file** (QNAP, Unraid, TrueNAS, openmediavault)? Then the NAS app owns the
containers, and `update.sh` stops with `Vyntrix ... was started from ..., not from ...` instead of replacing
the app's setup. Update in three steps: run `backup.sh`, run `sudo docker compose pull` in the Vyntrix folder
(downloads the new version), then let the NAS app re-create the containers. Your NAS guide shows the exact click.
On Synology, Container Manager uses the Vyntrix folder itself, so `update.sh` works there.

`VYNTRIX_VERSION` in `.env` decides which version you get:

| Value | You get |
|---|---|
| `latest` | the newest build of the main branch, including changes that are not released yet |
| `stable` | the newest release |
| `1.2` | the newest 1.2.x release (bug fixes only) |
| `1.2.3` | exactly this release |

For a server your family and friends rely on, use `stable` or a fixed version. Switch with
`update.sh --version 1.2.3`.

**Going back to an older version** only works with the backup made before the update (`update.sh` makes one;
the database of the new version cannot be used by an older one). In this order:

1. Set the old version in `.env`, for example `VYNTRIX_VERSION=1.2.2`.
2. Re-create the containers with it: `sudo docker compose pull && sudo docker compose up -d`. NAS app: run
   `sudo docker compose pull`, then re-create the project in the app. The server may log errors until step 3.
3. Restore the backup from before the update: `sudo ./scripts/restore.sh <that backup folder>`
   ([section 6](#6-backups-and-restore)).

### Coming from ViauCloudy

Vyntrix was called ViauCloudy before. Its database, containers and images have new names, so an existing ViauCloudy
install keeps running its last ViauCloudy version and gets no more updates. The installer refuses to take over a
ViauCloudy folder. Move your accounts, libraries and watch history over with a backup:

1. Back up with the ViauCloudy scripts: `sudo <ViauCloudy folder>/scripts/backup.sh`.
2. Stop ViauCloudy: `cd <ViauCloudy folder> && sudo docker compose down` (your files stay).
3. Install Vyntrix into a **new** folder ([section 2](#2-quick-start-5-minutes)) with the same media folder.
4. Restore the backup there: `sudo <Vyntrix folder>/scripts/restore.sh <backup folder>`
   ([section 6](#6-backups-and-restore)). Everyone signs in again once.

When Vyntrix runs, delete the old folder.

## 6. Backups and restore

```bash
sudo /volume1/docker/vyntrix/scripts/backup.sh --dest /volume1/backup/vyntrix --keep 14
```

Each backup is a folder `vyntrix-YYYYMMDD-HHMMSS` with:

| File | Contains |
|---|---|
| `database.dump` | accounts and their access, access levels, invite links, libraries, watch history, dashboard settings |
| `config.tar.gz` | the secret key that keeps everyone signed in, downloaded and uploaded artwork |
| `settings.tar.gz` | your `.env`, the compose files and `caddy/` (contains passwords: keep backups private) |
| `caddy-data.tar.gz` | HTTPS certificates, if Caddy has any |
| `SHA256SUMS` | checksums: `restore.sh` refuses a backup whose files were damaged or changed since |
| `MANIFEST.txt` | what was saved, with the image versions |

Vyntrix keeps running meanwhile. `--keep 14` keeps the 14 newest backups (default 7). Without `--dest` backups
go to `BACKUP_PATH` from `.env`, or `backups/` in the Vyntrix folder. **Your media files are not part of it.**
Keep a copy off the NAS (USB disk, second NAS, cloud). Your NAS guide shows how to run the backup every night.

Restore (replaces the current database and the `data/config` folder; asks you to type `restore` to confirm):

```bash
sudo ./scripts/restore.sh latest                         # newest backup in ./backups
sudo ./scripts/restore.sh /volume1/backup/vyntrix/vyntrix-20260101-030000
```

`--from <folder>` makes `latest` look in another folder, `--skip-config` restores only the database. Your current
`.env` is left alone; the backed-up one is unpacked into `restored-settings-<date>/` so you can copy keys from it.

**Only restore backups you made yourself.** A backup replaces every account, password and setting, so whoever
made it controls the restored Vyntrix. `restore.sh` checks the files against `SHA256SUMS` (that catches
damage, not a forged backup), warns when the folder is not in `BACKUP_PATH`, and loads the database as
Vyntrix's own database user `vyntrix_app`, which is no superuser: SQL hidden in a dump cannot run programs
or read files on the database container.

**Moving to a new NAS:** install Vyntrix there, copy a backup folder over, run `restore.sh <folder>`, then check
`PUBLIC_URL` and `MEDIA_PATH` in `.env`. Libraries remember folders as `/media/...` paths, so keep the same folder
layout inside your media folder.

**From a version that sold plans** (before December 2026): updating, or restoring a backup made by such a version,
keeps every account and its access. Access that was bought through Stripe ends when its paid period ends and is
never renewed. Vyntrix no longer talks to Stripe, so it does **not** cancel those subscriptions there: cancel them
yourself in the Stripe dashboard, or Stripe keeps charging those people.

## 7. Troubleshooting

All commands run in the Vyntrix folder (`cd /volume1/docker/vyntrix`), with `sudo`.

**Logs:** `sudo docker compose logs -f server` follows the media server (Ctrl+C stops). Also `web`, `caddy`, `db`.
Your NAS app shows the same in each container's **Log** tab. More detail: `LOG_LEVEL=debug` in `.env`, then
`sudo docker compose up -d`.

**Is it running?** `sudo docker compose ps`: `db`, `server`, `web` and `caddy` should be `Up (healthy)`. In a browser,
`http://NAS-IP:8080/api/v1/health` answers `{"status":"ok",...,"database":"ok"}` when the server and database work.

| Problem | Fix |
|---|---|
| `POSTGRES_PASSWORD is not set` / `MEDIA_PATH is not set` / `PUBLIC_URL is not set` | Fill in the three values at the top of `.env` (no `#` in front, value after the `=`). |
| The page does not load | `docker compose ps`: all `Up`? Port taken (QNAP uses 8080)? Change `HTTP_PORT`. NAS firewall on? Allow the port. Use `http://`, not `https://`. |
| `server` keeps restarting | `docker compose logs server`. `password authentication failed` means `POSTGRES_PASSWORD` was changed after the first start: put the old one back (it is in your backups' `settings.tar.gz`). `... for user "vyntrix"`: a `DATABASE_URL` line in `.env` still names the database superuser, which has no password any more: delete the line (the bundled database uses `vyntrix_app`). |
| `server` stays `Created` / `Waiting`, `db` is `unhealthy` | The database's healthcheck also sets up the media server's database user `vyntrix_app`. `docker compose logs db` shows its messages; `sudo docker inspect --format '{{json .State.Health.Log}}' vyntrix-db-1` the last checks. `can't open` / `Is a directory`: `db/healthcheck.sh` is missing from the Vyntrix folder (copy the `db` folder from the download, then `docker compose up -d`). |
| `restore.sh`: `the database has no user 'vyntrix_app' yet` | The containers still run from files older than your Vyntrix folder: `sudo docker compose up -d` (NAS app: re-create the project), wait until Vyntrix runs, then restore again. |
| `... is not writable by 1026:100` | `PUID`/`PGID` cannot write the data folder: `sudo chown -R <PUID>:<PGID> data/config data/transcode`. |
| `/config is mounted read-only` | The data folder was mounted read-only. Only the media folder (`/media`) may end in `:ro`: remove `:ro` from the `/config` and `/transcode` lines of your project file, `docker-compose.override.yml` or NAS app settings, then `sudo docker compose up -d`. |
| Library is empty / folder not found | Paths inside Vyntrix start with `/media`. Check what the server can read: `sudo docker compose exec -u <PUID>:<PGID> server ls /media` (your numbers). `Permission denied`: give that user read access to the shared folder in the NAS's permission settings. |
| New files do not appear | Libraries are scanned every 6 hours, about 30 seconds after a change (when **Watch for changes** is on), and when you click **Scan**. Network shares often send no change notices: click **Scan** or shorten the scan interval. Files still being copied (0 bytes), hidden files and `Extras`/`Sample` folders are skipped. See [media-naming.md](guides/media-naming.md). |
| No posters or wrong title | Enter the TMDB key, then **Refresh all metadata**. Wrong match: **Fix match** on the title, or put the id in the folder name (`{tmdb-27205}`). See [metadata.md](guides/metadata.md). |
| Video buffers or starts slowly | **Admin → Now playing** shows direct play or transcode, the GPU used and the conversion speed. Below **1x** the NAS cannot keep up: see [hardware-transcoding.md](guides/hardware-transcoding.md#when-transcoding-is-slow). |
| `GPU /dev/dri/renderD128 ... not accessible` | See [hardware-transcoding.md → Troubleshooting](guides/hardware-transcoding.md#troubleshooting). |
| Everyone gets "too many sign-in attempts" | All visitors seem to come from one address. Cloudflare Tunnel must point at `caddy:8090`, not 8080. A reverse proxy on the NAS must use port 8091 (`docker-compose.nas-proxy.yml`), one on another machine needs its address in `TRUSTED_PROXIES` ([remote-access.md](guides/remote-access.md#another-reverse-proxy-in-front)). Neither? `sudo docker compose logs server \| grep remoteAddress`: if every request comes from a `172.x.0.1` address, Docker's userland proxy hides the visitors' addresses (common for IPv6 visitors): set `"userland-proxy": false` in Docker's `daemon.json` and restart Docker, or let visitors connect over IPv4. |
| HTTPS certificate fails | Ports 80/443 must reach the NAS from the internet and DNS must point at your IP: `docker compose logs caddy`. |
| Caddy log says `permission denied` (`data/caddy`) | Caddy runs as root and keeps its certificates in `data/caddy`; another owner (e.g. after copying the folder) blocks it: `sudo chown -R root:root data/caddy`, then `sudo docker compose up -d`. |
| Wrong address in e-mails, invite links or TV sign-in | `PUBLIC_URL` in `.env` must be the address people really use. Change it, then `sudo docker compose up -d`. Invite links made before keep the old address: make new ones. |
| "This invite link does not work any more" | The link was used up, has expired or was revoked, or its access level is inactive: **Admin → Invites** shows its status. Make a new link. |
| Someone signed up but sees "Waiting for access" | Sign-ups are open and no access level is the default. Give them access in **Admin → Users**, or mark a level as the default in **Admin → Access levels**. |
| Owner password forgotten and no e-mail set up | Click **Forgot password** on the sign-in page, then find the reset e-mail (with its link) in `sudo docker compose logs server`. |
| `backup.sh` cannot find the database | The project name does not match: see [section 4](#4-using-your-nass-container-app), point 4. |

Restart everything: `sudo docker compose restart`. Stop: `sudo docker compose stop`. Start: `sudo docker compose up -d`.

## 8. Files and settings

```
vyntrix/
├── README.md                     this guide (guides/ has one per NAS)
├── .env                          your settings - .env.example explains the options
├── docker-compose.yml            the stack - no need to edit
├── docker-compose.*.yml          add-ons: vaapi, nvidia, tmpfs, https, tunnel, nas-proxy
├── caddy/Caddyfile               reverse proxy configuration
├── db/healthcheck.sh             database check; sets up the media server's own database user
├── scripts/                      install.sh, backup.sh, restore.sh, update.sh
├── data/                         everything Vyntrix stores (DATA_PATH)
│   ├── postgres/                 database
│   ├── config/                   secret key, artwork, image cache
│   ├── transcode/                temporary transcodes (safe to delete while stopped)
│   └── caddy/                    HTTPS certificates
└── backups/                      created by backup.sh
```

The most important settings in `.env` (change one, then run `sudo docker compose up -d`, or restart the project in
your NAS app):

| Setting | Default | Meaning |
|---|---|---|
| `POSTGRES_PASSWORD` | required | Database password, letters and digits only. Never change it after the first start |
| `MEDIA_PATH` | required | Your media folder on the NAS, visible as `/media` inside Vyntrix (read-only) |
| `PUBLIC_URL` | required | Address people use: `http://192.168.1.10:8080` or `https://watch.example.com`. Used in e-mails, invite links and TV sign-in |
| `HTTP_PORT` | `8080` | Port on the NAS for the website |
| `PUID` / `PGID` | `1000` | User/group that owns the files Vyntrix writes; must be able to read `MEDIA_PATH` |
| `TZ` | `Etc/UTC` | Time zone, e.g. `Europe/Amsterdam` |
| `DATA_PATH` / `TRANSCODE_PATH` | `./data` / `./data/transcode` | Where data and conversion scratch files go (an SSD is best). Put `TRANSCODE_PATH` on a **different volume** from `DATA_PATH` (or use the tmpfs add-on, `docker-compose.tmpfs.yml`): `DATA_PATH` holds the database, and conversions that fill a shared disk would stop it too |
| `VYNTRIX_VERSION` | `latest` | Version to run; for a server others rely on, `stable` or a fixed release such as `1.2.3` ([Updates](#5-updates)) |
| `COMPOSE_FILE` | `docker-compose.yml` | Add-ons for the command line, separated by `:`, e.g. `docker-compose.yml:docker-compose.vaapi.yml` |
| `COMPOSE_PROFILES`, `TUNNEL_TOKEN` | not set | Cloudflare Tunnel ([remote-access.md](guides/remote-access.md)). In the Cloudflare dashboard the tunnel's public hostname points at the service **`http://caddy:8090`**, not 8080: that internal entrance (never published on the NAS) trusts the visitor address Cloudflare reports |
| `COMPOSE_PROJECT_NAME` | not set | Only when your NAS app uses another project name ([section 4](#4-using-your-nass-container-app)) |
| `SITE_ADDRESS`, `HTTP_REDIRECT_PORT`, `HTTPS_PORT` | `:8080` | Own domain with automatic HTTPS ([remote-access.md](guides/remote-access.md)) |
| `TRUSTED_PROXIES` | empty | Leave it empty unless an extra reverse proxy on **another machine** (router, second server) sits in front of `HTTP_PORT`: then its IP address. Not needed for Cloudflare Tunnel (`caddy:8090`) or a proxy on the NAS itself (`docker-compose.nas-proxy.yml`); never your whole LAN or a Docker range ([remote-access.md](guides/remote-access.md#another-reverse-proxy-in-front)) |
| `NAS_PROXY_PORT` | `8091` | Port on the NAS's `127.0.0.1` for a reverse proxy on the NAS itself (`docker-compose.nas-proxy.yml`) |
| `HW_ACCEL`, `VAAPI_DEVICE`, `RENDER_GID`, `NVIDIA_VISIBLE_DEVICES`, `TRANSCODE_TMPFS_SIZE` | not set | [Hardware transcoding](guides/hardware-transcoding.md) |
| `ALWAYS_TRANSCODE` | not set (off) | `true` converts every stream instead of sending the original file (at most 1080p; change the quality in **Admin → Settings → Transcoding**). Also a switch there. Uses more NAS power: turn on hardware transcoding |
| `TMDB_API_KEY`, `TVDB_API_KEY`, `TVDB_PIN`, `SMTP_URL`, `MAIL_FROM` | not set | Normally entered in **Admin → Settings**; set here, they win and are read-only there |
| `BACKUP_PATH` | `./backups` | Default destination of `backup.sh` |
| `LOG_LEVEL` | `info` | `debug` for troubleshooting |
| `API_DOCS` | on | The public API reference at `PUBLIC_URL/api/docs` (and `/api/docs/json`). `false` switches it off (404); the apps do not use it |

API documentation: `PUBLIC_URL/api/docs` (unless `API_DOCS=false`). Building the images yourself or developing: see
[docker/README-dev.md](https://github.com/viaumarketing/viaucloudy/blob/main/deploy/docker/README-dev.md) in the
repository. Vyntrix is the software; you are responsible for the content you serve
([Read this first](#installing-vyntrix-on-a-nas)).
