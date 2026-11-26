# ViauCloudy on TrueNAS SCALE / Community Edition

Described for **TrueNAS SCALE 24.10 (Electric Eel)** and **25.04 (Fangtooth)** and newer, where apps run on
Docker. Older versions (24.04 and before, Kubernetes based) are not supported. ViauCloudy is installed as a
**custom app from YAML**. Allow about 20 minutes. `tank` below stands for your pool's name.

[1. Prepare TrueNAS](#1-prepare-truenas) · [2. Get the ViauCloudy files](#2-get-the-viaucloudy-files) ·
[3. Install the app](#3-install-the-custom-app) · [4. First start](#4-first-start) ·
[5. Hardware transcoding](#5-hardware-transcoding-and-gpu-allocation) · [6. Backups and updates](#6-backups-and-updates) ·
[Troubleshooting](#troubleshooting)

## 1. Prepare TrueNAS

1. **Apps:** if you have never used apps, open **Apps → Configuration → Choose Pool**, select a pool and
   **Choose**. This starts Docker.
2. **A dataset for ViauCloudy:** **Datasets** → select your pool (or an `apps` dataset in it) → **Add
   Dataset**. Name `viaucloudy`, **Dataset Preset: Generic** → **Save**. Its path is, for example,
   `/mnt/tank/apps/viaucloudy`. (*Generic* uses plain Unix permissions. The containers set their own file
   owners, and the database needs to change permissions in its folder, which ACL presets can block.)
3. **The user ViauCloudy runs as:** the built-in `apps` user (**uid 568**, group `apps` **568**), which
   TrueNAS also uses for its own apps.
4. **Read access to your media:** **Datasets** → your media dataset (for example `tank/media`) →
   **Permissions → Edit**.
   - ACL dataset (SMB preset): **Add Item** → Who: **User**, User: `apps`, Permissions: **Read**, tick
     **Apply permissions recursively** → **Save Access Control List**.
   - Unix permissions: make sure *Other* (or a group `apps` is in) has **Read** and **Execute**.

## 2. Get the ViauCloudy files

Open **System → Shell** and run (with your dataset paths):

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash -s -- --no-start --dir /mnt/tank/apps/viaucloudy --media /mnt/tank/media --puid 568 --pgid 568
```

Always pass `--dir` with a folder **on your pool**. Without it the installer would pick a folder on the TrueNAS
system disk, which TrueNAS updates replace.

| Question | Answer |
|---|---|
| Install folder, media folder | press Enter (the values from the command) |
| Port for the website | press Enter for `8080` (unless another app uses it) |
| Address people will use | press Enter (it suggests `http://<TrueNAS-IP>:8080`) |
| PUID / PGID | press Enter (`568` / `568`) |
| Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
| Hardware transcoding | `intel`, `amd`, `nvidia` or `none`, see [step 5](#5-hardware-transcoding-and-gpu-allocation) |
| Cloudflare Tunnel token | press Enter to skip |

TrueNAS names an app's containers `ix-<app name>-...`. Tell the helper scripts about it. Without it, the backup
and restore scripts stop with an error instead of working on the running database
([why](../README.md#4-using-your-nass-container-app)):

```bash
echo 'COMPOSE_PROJECT_NAME=ix-viaucloudy' | sudo tee -a /mnt/tank/apps/viaucloudy/.env
sudo grep '^COMPOSE_FILE=' /mnt/tank/apps/viaucloudy/.env
```

The second command shows the compose files your hardware choice needs. No output means only
`docker-compose.yml`.

## 3. Install the custom app

1. **Apps → Discover Apps** → the **⋮** menu at the top right → **Install via YAML**.
2. **Name:** `viaucloudy` (must match the `ix-viaucloudy` above).
3. **Custom Config:**

   ```yaml
   # ViauCloudy - the real configuration is in /mnt/tank/apps/viaucloudy (settings: .env)
   include:
     - path:
         - /mnt/tank/apps/viaucloudy/docker-compose.yml
         # Add-ons: list the same files as COMPOSE_FILE in .env, for example
         #- /mnt/tank/apps/viaucloudy/docker-compose.vaapi.yml
   ```

4. **Save**. TrueNAS downloads ViauCloudy (a few minutes the first time). **Apps → Installed** then shows
   `viaucloudy` as **Running**.
5. Check the container names in **System → Shell**:

   ```bash
   sudo docker ps --format '{{.Names}}'
   ```

   You should see `ix-viaucloudy-db-1`, `ix-viaucloudy-server-1`, `ix-viaucloudy-web-1` and
   `ix-viaucloudy-caddy-1`. If the prefix is different, put that prefix in `COMPOSE_PROJECT_NAME` in `.env`.

To change the configuration later: edit `.env` in the shell (`sudo nano /mnt/tank/apps/viaucloudy/.env`; the
file is readable only by root, as it holds your passwords), then **Apps → Installed → viaucloudy → Edit → Save**
(re-creates the containers). The YAML only changes when you add or remove add-on files.

## 4. First start

Open **`http://<TrueNAS-IP>:8080/setup`** and follow [First-run setup](../README.md#3-first-run-setup). When
you add libraries, your media dataset is called `/media` inside ViauCloudy: `/mnt/tank/media/Movies` becomes
`/media/Movies`.

## 5. Hardware transcoding and GPU allocation

**Intel or AMD graphics:**

1. In the shell: `ls -ln /dev/dri` should list `renderD128`.
2. Add `docker-compose.vaapi.yml` to the app's YAML (**Apps → viaucloudy → Edit**) and to `COMPOSE_FILE` in
   `.env` (`COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml`). **Save**.
3. For Intel Quick Sync instead of VAAPI (11th-gen Core / N100 and newer), add `HW_ACCEL=qsv` to `.env`.

**NVIDIA:**

1. **Apps → Configuration → Settings** → tick **Install NVIDIA Drivers** → **Save**. TrueNAS downloads the
   driver. Afterwards `nvidia-smi` in the shell lists your card.
2. Add `docker-compose.nvidia.yml` to the app's YAML and to `COMPOSE_FILE` in `.env`. **Save**.
3. Several NVIDIA cards? Use only one: `sudo nvidia-smi -L` shows each card's UUID. Put it in `.env` as
   `NVIDIA_VISIBLE_DEVICES=GPU-...`.

Do **not** isolate the GPU in **System → Advanced Settings → Isolated GPU Device(s)**. That reserves it for
virtual machines, and apps can no longer use it.

Check that it works: [hardware-transcoding.md → Check that it works](hardware-transcoding.md#check-that-it-works).

## 6. Backups and updates

**Nightly backup:** create a dataset for backups (for example `tank/backups`), then **System → Advanced
Settings → Cron Jobs → Add**:

- Description: `ViauCloudy backup`
- Command: `bash /mnt/tank/apps/viaucloudy/scripts/backup.sh --dest /mnt/tank/backups/viaucloudy --keep 14`
- Run As User: `root`
- Schedule: **Daily (0 0 * * *)** or a custom time such as 03:00
- Save. Use **Run Now** in the job's menu to test it.

Protect the backups dataset with snapshots and a replication or Cloud Sync task (**Data Protection**).
Restoring: [Backups and restore](../README.md#6-backups-and-restore).

**Updating.** TrueNAS owns the containers, so `update.sh` refuses to touch them. Instead, in
**System → Shell**:

```bash
sudo bash /mnt/tank/apps/viaucloudy/scripts/backup.sh --dest /mnt/tank/backups/viaucloudy
cd /mnt/tank/apps/viaucloudy && sudo docker compose pull
```

The second command downloads the new version. Then let TrueNAS re-create the containers with it:
**Apps → Installed → viaucloudy → Edit → Save** (no changes needed). Database changes are applied
automatically when the new version starts.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). TrueNAS specifics:

| Problem | What to do |
|---|---|
| Installing the app fails with `required variable POSTGRES_PASSWORD is missing` | The path in the YAML does not point at the folder with `.env`. |
| Database container restarts, log shows `could not change permissions of directory` | The ViauCloudy dataset uses an ACL preset that blocks `chmod`. Create a new dataset with the **Generic** preset and install into it (an existing install: run the installer for the new folder, then `restore.sh` a backup there). |
| `... is not writable by 568:568` | The folder does not let the server set its owner (ACL dataset). Use a **Generic** dataset as above. |
| Library empty, `permission denied` on `/media/...` | Give user `apps` read access to the media dataset (step 1.4). |
| A script stops with `The database folder ... is used by the container ix-viaucloudy-db-1` | `COMPOSE_PROJECT_NAME=ix-viaucloudy` is missing in `.env`. Add it (step 2) and run the script again. |
| `update.sh` says `ViauCloudy ... was started from ..., not from ...` | Expected: TrueNAS owns the containers. Update as described in [step 6](#6-backups-and-updates). |
| Logs | **Apps → Installed → viaucloudy → Workloads**: the log icon next to each container. Or `cd /mnt/tank/apps/viaucloudy && sudo docker compose logs -f server`. |
