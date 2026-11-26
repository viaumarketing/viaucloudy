# ViauCloudy on openmediavault

Described for **openmediavault 7 (Sandworm)** with the **openmediavault-compose** plugin from omv-extras.
Menu names can differ slightly in other versions. Allow about 20 minutes.

[1. Prepare openmediavault](#1-prepare-openmediavault) · [2. Get the ViauCloudy files](#2-get-the-viaucloudy-files) ·
[3. Add the compose file](#3-add-the-compose-file-in-the-plugin) · [4. First start](#4-first-start) ·
[5. Hardware transcoding](#5-hardware-transcoding) · [6. Backups and updates](#6-backups-and-updates) ·
[Troubleshooting](#troubleshooting)

## 1. Prepare openmediavault

1. **omv-extras** (skip if **System → omv-extras** already exists). Log in over SSH as `root` (from
   PowerShell or Terminal: `ssh root@192.168.1.20`) and run the official installer:

   ```bash
   wget -O - https://github.com/OpenMediaVault-Plugin-Developers/packages/raw/master/install | bash
   ```

2. **System → Plugins** → search `compose` → select **openmediavault-compose** → **Install**.
3. **Shared folders** (**Storage → Shared Folders → Create**), for example:
   - `compose`: where the plugin keeps its compose files;
   - `appdata`: where ViauCloudy keeps its files (an SSD is best);
   - your media folder, for example `media` with `Movies` and `TV Shows` inside.

   Each shared folder lives at a path like `/srv/dev-disk-by-uuid-1234abcd-.../appdata`. To see the exact paths,
   run `ls -d /srv/dev-disk-by-*/*` over SSH. (In the web interface, the shared folder list can show an
   **Absolute Path** column.)
4. **Services → Compose → Settings:** set **Compose Files → Shared folder** to `compose` → **Save** and apply
   the pending changes (yellow bar → **Apply**). If Docker is not installed yet, install it from this page.
5. **The user ViauCloudy runs as.** Create one: **Users → Users → Create**, name `viaucloudy` (group `users`).
   Give it read access to your media: **Storage → Shared Folders →** `media` **→ Permissions**, **Read-only**
   for `viaucloudy`. Then over SSH:

   ```bash
   id viaucloudy
   ```

   Example result: `uid=1001(viaucloudy) gid=100(users) groups=100(users)`. Here **PUID = 1001** and
   **PGID = 100**.

## 2. Get the ViauCloudy files

Over SSH as `root` (replace the paths with yours from step 1.3):

```bash
wget -qO- https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | bash -s -- --no-start --dir /srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy --media /srv/dev-disk-by-uuid-YYYY/media
```

| Question | Answer |
|---|---|
| Install folder, media folder | press Enter (the values from the command) |
| Port for the website | press Enter for `8080` |
| Address people will use | press Enter (it suggests `http://<OMV-IP>:8080`) |
| PUID / PGID | the numbers from step 1.5 |
| Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
| Hardware transcoding | `intel`, `amd`, `nvidia` or `none` (see [step 5](#5-hardware-transcoding)) |
| Cloudflare Tunnel token | press Enter to skip |

Keep the ViauCloudy folder **outside** the plugin's `compose` folder, as here. Then removing the compose file in
the plugin can never touch your database. See which compose files your choice needs:

```bash
grep '^COMPOSE_FILE=' /srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy/.env
```

No output means only `docker-compose.yml`.

## 3. Add the compose file in the plugin

1. **Services → Compose → Files → +** (Add).
2. **Name:** `viaucloudy` (the backup and update scripts look for this name).
3. **File:**

   ```yaml
   # ViauCloudy - the real configuration is in the ViauCloudy folder (settings: .env)
   include:
     - path:
         - /srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy/docker-compose.yml
         # Add-ons: list the same files as COMPOSE_FILE in .env, for example
         #- /srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy/docker-compose.vaapi.yml
   ```

   Leave **Environment** empty. ViauCloudy's settings are in its own `.env`.
4. **Save**, select the new line and click **Up**. The first start downloads ViauCloudy (a few minutes).
5. **Services → Compose → Containers** lists `viaucloudy-db-1`, `viaucloudy-server-1`, `viaucloudy-web-1` and
   `viaucloudy-caddy-1`. If the names start differently, add `COMPOSE_PROJECT_NAME=<prefix>` (the part before
   `-db-1`) to `.env` ([why](../README.md#4-using-your-nass-container-app)).

## 4. First start

Open **`http://<OMV-IP>:8080/setup`** and follow [First-run setup](../README.md#3-first-run-setup). When you add
libraries, your media folder is called `/media` inside ViauCloudy: `media/Movies` becomes `/media/Movies`.

## 5. Hardware transcoding

- **Intel or AMD graphics:** `ls -ln /dev/dri` should list `renderD128`. Add `docker-compose.vaapi.yml` to the
  plugin file and to `COMPOSE_FILE` in `.env`, then **Down** and **Up**. Newer Intel CPUs (12th gen, N100 and
  later) may need Intel's GPU firmware on the host: `apt install firmware-misc-nonfree` (needs Debian's
  `non-free-firmware` component), then reboot.
- **NVIDIA:** install the NVIDIA driver and the NVIDIA Container Toolkit on the host as described in
  [hardware-transcoding.md](hardware-transcoding.md#nvidia), then add `docker-compose.nvidia.yml` the same way.

Check that it works: [hardware-transcoding.md → Check that it works](hardware-transcoding.md#check-that-it-works).

## 6. Backups and updates

**Nightly backup:** **System → Scheduled Tasks → Create**:

- Enabled, Time of execution: **Daily** (or a set time such as 03:00)
- User: `root`
- Command: `/srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy/scripts/backup.sh --dest /srv/dev-disk-by-uuid-ZZZZ/backups/viaucloudy --keep 14`
- **Save**, apply the pending changes, then select the task and click **Run** to test it.

Store the backups on another disk than the ViauCloudy folder, and copy them off the machine as well (for example
with the **rsync** service or the **openmediavault-borgbackup** plugin). Restoring:
[Backups and restore](../README.md#6-backups-and-restore).

**Updating.** The compose plugin owns the containers, so `update.sh` refuses to touch them. Instead:

1. Make a backup over SSH:
   `/srv/dev-disk-by-uuid-XXXX/appdata/viaucloudy/scripts/backup.sh --dest /srv/dev-disk-by-uuid-ZZZZ/backups/viaucloudy`
2. **Services → Compose → Files** → select `viaucloudy` → **Pull** (downloads the new version), then **Up**
   (re-creates the containers with it). Database changes are applied automatically when the new version starts.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). openmediavault specifics:

| Problem | What to do |
|---|---|
| `required variable POSTGRES_PASSWORD is missing` | The path in the plugin file does not point at the folder with `.env`. |
| `include` or `!reset` is not recognised | Docker Compose is older than 2.24.4. Update Docker (`apt update && apt upgrade`), or start ViauCloudy over SSH: `cd <ViauCloudy folder> && docker compose up -d`. |
| Port 8080 is used by another service | Set another `HTTP_PORT` (and `PUBLIC_URL`) in `.env`, then **Down** / **Up**. |
| Library empty, `permission denied` on `/media/...` | Give the PUID user read access to the shared folder (step 1.5). |
| Logs | **Services → Compose → Containers** → select `viaucloudy-server-1` → **Logs**, or `cd <ViauCloudy folder> && docker compose logs -f server`. |
