# ViauCloudy on Unraid

Described for **Unraid 6.12 and 7.x** with the **Docker Compose Manager** plugin (from Community
Applications). Menu names can differ slightly in other versions. Allow about 15 minutes.

[1. Prepare Unraid](#1-prepare-unraid) · [2. Get the ViauCloudy files](#2-get-the-viaucloudy-files) ·
[3. Create the stack](#3-create-the-stack-in-compose-manager) · [4. First start](#4-first-start) ·
[5. Hardware transcoding](#5-hardware-transcoding) · [6. Backups and updates](#6-backups-and-updates) ·
[Troubleshooting](#troubleshooting)

## 1. Prepare Unraid

1. The array must be started and Docker enabled (**Settings → Docker → Enable Docker: Yes**).
2. **Apps** tab → search **Docker Compose Manager** → **Install**. (No Apps tab? Install the
   **Community Applications** plugin first.)
3. **Shares:**
   - `appdata` holds ViauCloudy's files. Keep it on your SSD cache pool, which makes the database much faster:
     **Shares → appdata → Primary storage: Cache, Secondary storage: None**. With **Settings → Global Share
     Settings → Permit exclusive shares: Yes**, Unraid then also skips its slower share layer for it.
   - Your media share, for example `media` with the folders `Movies` and `TV Shows`. It is at
     `/mnt/user/media`.
4. Unraid's usual owner for share files is user `nobody` (**PUID 99**) and group `users` (**PGID 100**).
   ViauCloudy uses these, so it can read your media like your other containers.

## 2. Get the ViauCloudy files

Open the terminal with the **>_** icon at the top right of the Unraid web interface and run:

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | bash -s -- --no-start --dir /mnt/user/appdata/viaucloudy --puid 99 --pgid 100
```

| Question | Answer |
|---|---|
| Install folder | press Enter for `/mnt/user/appdata/viaucloudy` |
| Folder with your movies and TV shows | e.g. `/mnt/user/media` |
| Port for the website | press Enter for `8080` (unless another container uses it) |
| Address people will use | press Enter (it suggests `http://<Unraid-IP>:8080`) |
| PUID / PGID | press Enter (`99` / `100`) |
| Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
| Hardware transcoding | `intel`, `amd`, `nvidia` or `none`. Install the GPU plugin first, see [step 5](#5-hardware-transcoding) |
| Cloudflare Tunnel token | press Enter to skip |

It ends with `Files are ready in /mnt/user/appdata/viaucloudy`. See which compose files your choice needs:

```bash
grep '^COMPOSE_FILE=' /mnt/user/appdata/viaucloudy/.env
```

No output means only `docker-compose.yml`.

## 3. Create the stack in Compose Manager

1. **Docker** tab → scroll down to the **Compose** section → **Add New Stack**. Name it `viaucloudy` (the
   backup and update scripts look for this name).
2. Click the gear icon next to the new stack → **Edit Stack → Compose File**, replace everything with:

   ```yaml
   # ViauCloudy - the real configuration is in /mnt/user/appdata/viaucloudy (settings: .env)
   include:
     - path:
         - /mnt/user/appdata/viaucloudy/docker-compose.yml
         # Add-ons: list the same files as COMPOSE_FILE in .env, for example
         #- /mnt/user/appdata/viaucloudy/docker-compose.vaapi.yml
   ```

   and **Save Changes**. If it asks for web UI labels, you can skip them or enter
   `http://[IP]:8080` as the web UI address.
3. Click **Compose Up**. The first start downloads ViauCloudy (a few minutes).
4. Turn on **Auto Start** for the stack, so it starts with the array.
5. The Docker tab now lists `viaucloudy-db-1`, `viaucloudy-server-1`, `viaucloudy-web-1` and
   `viaucloudy-caddy-1`. If the names start differently, add `COMPOSE_PROJECT_NAME=<prefix>` (the part before
   `-db-1`) to `/mnt/user/appdata/viaucloudy/.env`
   ([why](../README.md#4-using-your-nass-container-app)).

The project file needs Docker Compose 2.24.4 or newer. Check with `docker compose version` in the terminal.
Current versions of the plugin bring a newer one.

## 4. First start

Open **`http://<Unraid-IP>:8080/setup`** and follow [First-run setup](../README.md#3-first-run-setup). When you
add libraries, your media share is called `/media` inside ViauCloudy: `/mnt/user/media/Movies` becomes
`/media/Movies`.

## 5. Hardware transcoding

**Intel graphics (Quick Sync):**

1. **Apps** → install **Intel GPU TOP**. It loads the Intel graphics driver and adds the `intel_gpu_top`
   monitor. Optionally also install **GPU Statistics** to see the GPU load on the dashboard.
2. Check in the terminal: `ls -ln /dev/dri` should list `renderD128`.
3. Add `docker-compose.vaapi.yml` in both places: in the stack's compose file
   (`- /mnt/user/appdata/viaucloudy/docker-compose.vaapi.yml`) and in `.env`
   (`COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml`). Then **Compose Down** and **Compose Up**.
4. For Quick Sync instead of VAAPI on 11th-gen Core / N100 and newer, add `HW_ACCEL=qsv` to `.env`.

**AMD Radeon graphics:** usually works without a plugin (`ls -ln /dev/dri` shows `renderD128`). Use
`docker-compose.vaapi.yml` as above.

**NVIDIA:**

1. **Apps** → install **Nvidia Driver**, pick the recommended driver in **Settings → Nvidia Driver**, and follow
   its instructions (Docker is restarted). The page then shows your card and its UUID.
2. Check in the terminal: `nvidia-smi` lists the card.
3. Add `docker-compose.nvidia.yml` to the stack's compose file and to `COMPOSE_FILE` in `.env`, then
   **Compose Down** and **Compose Up**.
4. If starting fails with `could not select device driver "nvidia"`, use the runtime variant from
   [hardware-transcoding.md](hardware-transcoding.md#nvidia-with-the-older-nvidia-runtime) instead of
   `docker-compose.nvidia.yml`.

Then check that it works: [hardware-transcoding.md → Check that it works](hardware-transcoding.md#check-that-it-works).

## 6. Backups and updates

**Nightly backup** with the **User Scripts** plugin (from Apps):

1. **Settings → User Scripts → Add New Script**, name it `viaucloudy-backup`.
2. Click the gear icon → **Edit Script**, and below the first line (`#!/bin/bash`) add:

   ```bash
   /mnt/user/appdata/viaucloudy/scripts/backup.sh --dest /mnt/user/backups/viaucloudy --keep 14
   ```

   (create a `backups` share first, or use another folder).
3. **Save Changes**, set the schedule to **Scheduled Daily**, then **Apply**. Click **Run Script** to test it.

If you also use an appdata backup plugin, keep this script anyway: a copy of the database folder taken while
the database runs may not be restorable. Restoring: [Backups and restore](../README.md#6-backups-and-restore).

**Updating.** Compose Manager owns the containers, so `update.sh` refuses to touch them. Instead:

1. Make a backup in the terminal:
   `/mnt/user/appdata/viaucloudy/scripts/backup.sh --dest /mnt/user/backups/viaucloudy`
2. **Docker** tab → **Compose** section → **Update Stack** for `viaucloudy`. It downloads the new version and
   re-creates the containers. Database changes are applied automatically when the new version starts.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). Unraid specifics:

| Problem | What to do |
|---|---|
| `required variable POSTGRES_PASSWORD is missing` | The path in the stack's compose file is wrong, or `.env` is missing in `/mnt/user/appdata/viaucloudy`. |
| Port 8080 is used by another container | Set another `HTTP_PORT` (and `PUBLIC_URL`) in `.env`, then Compose Down / Compose Up. |
| Library empty, `permission denied` on `/media/...` | Run **Tools → New Permissions** on the media share, or check that `PUID=99` / `PGID=100` are in `.env`. |
| Many files: log shows `ENOSPC` / inotify | Raise the watch limit (for example with the **Tips and Tweaks** plugin: *Max User Watches*), or turn off **Watch for changes** for that library. |
| Logs | Docker tab → click the `viaucloudy-server-1` icon → **Logs**, or `cd /mnt/user/appdata/viaucloudy && docker compose logs -f server`. |
