# ViauCloudy on a UGREEN NASync (DXP2800)

Written for the **UGREEN NASync DXP2800** on **UGOS Pro** with the **Docker** app from the App Center. The other
Intel NASync models (DXP4800, DXP4800 Plus, DXP6800 Pro, DXP8800 Plus) work the same way. Menu names can differ
slightly between UGOS Pro versions; every step also tells you how to check the result over SSH. Allow about
30 minutes.

[1. Your DXP2800](#1-your-dxp2800) · [2. Prepare UGOS Pro](#2-prepare-ugos-pro) ·
[3. GitHub access](#3-github-access-private-repository) · [4. Install ViauCloudy](#4-install-viaucloudy) ·
[5. First start](#5-first-start) · [6. Intel Quick Sync](#6-hardware-transcoding-intel-quick-sync) ·
[7. Backups and updates](#7-backups-and-updates) · [8. Access from the internet](#8-access-from-the-internet) ·
[Troubleshooting](#troubleshooting)

## 1. Your DXP2800

The DXP2800 is a good fit for ViauCloudy:

| | DXP2800 | What it means for ViauCloudy |
|---|---|---|
| Processor | Intel N100, 4 cores, x86-64 | ViauCloudy's `linux/amd64` images run on it |
| Graphics | Intel UHD Graphics with **Quick Sync** | **Hardware transcoding** works ([step 6](#6-hardware-transcoding-intel-quick-sync)): several converted streams at once |
| Memory | 8 GB (up to 16 GB) | Plenty. With 16 GB you can also convert video in RAM |
| Storage | 2 drive bays + 2 M.2 NVMe slots | Put the media on the drives. If you have an NVMe storage pool, put the ViauCloudy folder (database, artwork, temporary video) on it |
| Network | 2.5 GbE | Enough for many viewers at home; viewers outside your home are limited by your internet upload speed |

UGOS Pro's own web interface uses ports **9999** and **9443**, so ViauCloudy's default port **8080** is
normally free.

## 2. Prepare UGOS Pro

1. **Install Docker:** open **App Center**, search for **Docker** and click **Install**. UGOS asks where to keep
   Docker's data and creates a shared folder called `docker` there. Choose your NVMe storage pool if you have one,
   otherwise the volume on your drives.
2. **Your media folders.** Keep movies and shows in separate folders, for example a shared folder `Media` with
   `Movies` and `TV Shows` inside. Tips on naming files: [media-naming.md](media-naming.md).
3. **Turn on SSH:** **Control Panel → Terminal → SSH** → switch it on (port 22) → **Apply**. You can switch it off
   again when you are done. Only administrator accounts can sign in over SSH.
4. **Connect:** on your computer, open **PowerShell** (Windows) or **Terminal** (macOS) and run, with your UGOS
   administrator account and the NAS's address (shown in UGOS under **Control Panel → Network**, or in your router):

   ```bash
   ssh your-admin-user@192.168.1.10
   ```

   Type `yes` the first time, then your UGOS password. Everything below that starts with `sudo` asks for that
   password again.
5. **Find the real folder paths.** UGOS shows shared folders by name; over SSH they are under `/volume1`,
   `/volume2` and so on (one per storage pool). Run:

   ```bash
   ls -d /volume*/docker /volume*/Media
   ```

   Use your own folder name instead of `Media`. Example result: `/volume1/docker` and `/volume1/Media`. Note
   both paths; you need them in step 4.
6. **Find your user and group id:**

   ```bash
   id
   ```

   Example result: `uid=1000(alex) gid=10(admin) groups=10(admin),100(users)`. Here **PUID = 1000** and
   **PGID = 10**. ViauCloudy reads your media as this user, so it must be allowed to read the media folder (an
   administrator can). If you prefer a separate account that may only *read* the media, create it in
   **Control Panel → User** with **Read only** on `Media` and **Read/Write** on `docker`, and use its `id`
   numbers instead (`id that-user`).
7. **Check Docker Compose:**

   ```bash
   sudo docker compose version
   ```

   It should print `Docker Compose version v2.20` or newer. If it says `unknown command`, update the Docker app
   in the App Center and try again.

## 3. GitHub access (private repository)

The `viaumarketing/viaucloudy` repository and its program images are **private**, so the NAS needs a GitHub
token to download them. You create the tokens once, on your computer, while signed in to GitHub with an account
that can see the repository.

1. **Token for the program images** (used now and for every update):
   **github.com → your picture → Settings → Developer settings → Personal access tokens → Tokens (classic) →
   Generate new token (classic)**. Note: `ViauCloudy NAS images`. Expiration: your choice (you will need a new one
   when it expires). Tick **only `read:packages`**. Click **Generate token** and copy it (it starts with `ghp_`).
2. **Token for the installation files** (used only during installation):
   **Personal access tokens → Fine-grained tokens → Generate new token**. Resource owner: **viaumarketing**.
   Repository access: **Only select repositories → viaucloudy**. Permissions → Repository permissions →
   **Contents: Read-only**. Generate it and copy it (it starts with `github_pat_`).
   If your organisation does not allow fine-grained tokens, create a second classic token with the **`repo`**
   scope instead. That one can do much more, so delete it right after the installation.

Keep both tokens private, like passwords. Never paste them into chat or e-mail.

> **Prefer no tokens on the NAS?** Make the repository public, or make just the two images public:
> **github.com/viaumarketing → Packages → viaucloudy-server → Package settings → Change visibility → Public**
> (and the same for `viaucloudy-web`). Then skip `docker login` below, and the one-line installer from
> [the main guide](../README.md#2-quick-start-5-minutes) works as is.

## 4. Install ViauCloudy

Run these in the SSH window, one block at a time.

1. **Let Docker download the images.** Paste the `read:packages` token when asked (nothing is shown while you
   paste), then press Enter. Replace `your-github-username`:

   ```bash
   read -rsp "Images token: " CR_TOKEN; echo
   echo "$CR_TOKEN" | sudo docker login ghcr.io -u your-github-username --password-stdin
   unset CR_TOKEN
   ```

   It should print `Login Succeeded`. Docker remembers this for updates.
2. **Download the installation files.** Paste the fine-grained (or `repo`) token when asked:

   ```bash
   read -rsp "Files token: " GH_TOKEN; echo
   mkdir -p ~/viaucloudy-download && cd ~/viaucloudy-download
   curl -fL -H "Authorization: Bearer $GH_TOKEN" -o viaucloudy.tar.gz \
     https://api.github.com/repos/viaumarketing/viaucloudy/tarball/main
   unset GH_TOKEN
   tar xzf viaucloudy.tar.gz && cd viaumarketing-viaucloudy-*/
   ```

   If `curl` stops with `404`, the token cannot see the repository: check its resource owner and repository
   access. `401` means the token was mistyped or has expired.
3. **Run the installer:**

   ```bash
   sudo bash deploy/scripts/install.sh
   ```

   Answer its questions (press Enter to accept the suggestion in [brackets]):

   | Question | Answer |
   |---|---|
   | Install folder | `/volume1/docker/viaucloudy` (your `docker` path from step 2.5, plus `/viaucloudy`) |
   | Folder with your movies and TV shows | your media path from step 2.5, e.g. `/volume1/Media` |
   | Port for the website | press Enter for `8080` |
   | Address people will use | press Enter (it suggests `http://<NAS-IP>:8080`) |
   | PUID / PGID | the numbers from step 2.6 |
   | Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
   | Hardware transcoding | `intel` |
   | Cloudflare Tunnel token | press Enter to skip (see [step 8](#8-access-from-the-internet)) |

   The installer copies everything into the install folder, writes the settings file `.env` (with a random
   database password), downloads ViauCloudy and starts it. It ends with
   `ViauCloudy is running. Open http://192.168.1.10:8080 and create the owner account.`
4. **Tidy up** the downloaded copy (the install folder has everything it needs):

   ```bash
   cd ~ && rm -rf ~/viaucloudy-download
   ```

ViauCloudy now runs as four containers, `viaucloudy-db-1`, `viaucloudy-server-1`, `viaucloudy-web-1` and
`viaucloudy-caddy-1`. They start again by themselves after a reboot. You can see them, their status and their
logs in the **Docker** app under **Container**. Start, stop and update ViauCloudy with the commands in this guide
rather than editing or re-creating the containers in the Docker app: the Docker app does not know about the
settings in `.env`.

## 5. First start

1. If the UGOS firewall is on (**Control Panel → Security → Firewall**), add a rule that allows **TCP port 8080**
   from your home network.
2. Open **`http://192.168.1.10:8080/setup`** (your NAS address) and follow
   [First-run setup](../README.md#3-first-run-setup): create the owner account, add your TMDB / TheTVDB keys,
   then your libraries.
3. When you add libraries, your media folder is called `/media` inside ViauCloudy: `/volume1/Media/Movies`
   becomes **`/media/Movies`**, and `/volume1/Media/TV Shows` becomes **`/media/TV Shows`**.

Phones, tablets and TVs connect to the same address. How to install and sign in to the apps:
[docs/APPS.md](https://github.com/viaumarketing/viaucloudy/blob/main/docs/APPS.md).

## 6. Hardware transcoding (Intel Quick Sync)

You answered `intel` in step 4, so the server already has access to the N100's graphics unit.

1. **Check the log:**

   ```bash
   cd /volume1/docker/viaucloudy && sudo docker compose logs server | grep -i gpu
   ```

   You should see `GPU /dev/dri/renderD128 is available for hardware transcoding`.
2. **If the log says `... belongs to the root group ... cannot use it`** instead, open the device for ViauCloudy
   and make that survive a reboot with a root boot task:

   ```bash
   sudo chmod 666 /dev/dri/renderD128 && sudo docker restart viaucloudy-server-1
   (sudo crontab -l 2>/dev/null; echo '@reboot sleep 60 && chmod 666 /dev/dri/renderD128 && docker restart viaucloudy-server-1') | sudo crontab -
   ```

   After a UGOS Pro firmware update, run `sudo crontab -l` to check the line is still there.
3. **Quick Sync or VAAPI.** The default, VAAPI, works on the N100. Quick Sync can be a little faster on this
   chip. To try it, add `HW_ACCEL=qsv` to `.env`, then re-create the containers:

   ```bash
   cd /volume1/docker/viaucloudy
   echo 'HW_ACCEL=qsv' | sudo tee -a .env
   sudo docker compose up -d
   ```

   If converted video then fails to start, remove that line again (`sudo sed -i '/^HW_ACCEL=qsv$/d' .env`) and
   run `sudo docker compose up -d` once more.
4. **Test it:** play a movie, choose a lower quality in the player (for example 720p), and open
   **Admin → Now playing**. It should show the stream as a transcode with hardware acceleration `vaapi` (or
   `qsv`). More details: [hardware-transcoding.md](hardware-transcoding.md).

**Converting in RAM** (optional, with 16 GB of memory): add `docker-compose.tmpfs.yml` to the `COMPOSE_FILE` line
in `.env` (for example `COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml:docker-compose.tmpfs.yml`) and
run `sudo docker compose up -d`. With 8 GB, keep the default: temporary video goes to the ViauCloudy folder,
ideally on an NVMe pool.

## 7. Backups and updates

**Nightly backup.** Create a shared folder for backups in UGOS (for example `Backup`), check its path with
`ls -d /volume*/Backup`, then add a root task that runs at 03:00 every night and keeps 14 backups:

```bash
(sudo crontab -l 2>/dev/null; echo '0 3 * * * bash /volume1/docker/viaucloudy/scripts/backup.sh --dest /volume1/Backup/viaucloudy --keep 14 >> /volume1/Backup/viaucloudy-backup.log 2>&1') | sudo crontab -
```

Test it once by hand:

```bash
sudo bash /volume1/docker/viaucloudy/scripts/backup.sh --dest /volume1/Backup/viaucloudy --keep 14
```

A folder `viaucloudy-<date>-<time>` appears in `Backup/viaucloudy`. Also copy the backups off the NAS (UGOS
Pro's backup app to a USB disk or cloud storage), because a backup on the same drives does not survive a NAS
failure. Restoring is described in [Backups and restore](../README.md#6-backups-and-restore).

**Updating ViauCloudy:**

```bash
sudo /volume1/docker/viaucloudy/scripts/update.sh
```

It makes a backup first, downloads the newest images (using the `docker login` from step 4) and re-creates the
containers. If it stops with `unauthorized` or `denied`, your images token has expired: create a new one
([step 3](#3-github-access-private-repository)) and run the `docker login` block from step 4 again.

`update.sh` updates the program, not the installation files (`docker-compose.yml` and the add-ons). When a new
version's release notes say those changed, download the files again (step 4.2) and run the installer again
(step 4.3): it keeps your `.env` and saves your old `docker-compose.yml` as `docker-compose.yml.bak`.

## 8. Access from the internet

All options are explained in [remote-access.md](remote-access.md). For a DXP2800 at home:

- **Cloudflare Tunnel** ([Option A](remote-access.md#option-a-cloudflare-tunnel)) is the easiest: no ports to
  open on your router, and it also works when your internet provider gives you no public IP address. Put
  `TUNNEL_TOKEN=...` and `COMPOSE_PROFILES=tunnel` in `.env`, set `PUBLIC_URL` to your address (for example
  `https://watch.example.com`), and run `sudo docker compose up -d` in the ViauCloudy folder.
- **Your own domain with HTTPS on this NAS** ([Option C](remote-access.md#option-c-your-own-domain-with-automatic-https))
  needs ports 80 and 443. Check that nothing on the NAS uses them yet:

  ```bash
  sudo ss -ltnp | grep -E ':(80|443) '
  ```

  No output means they are free and the HTTPS add-on works as described there.
- **Do not use UGREENlink** (UGREEN's own remote access) for ViauCloudy: it is made for the UGOS interface and
  UGREEN's apps, not for other web services.
- Edit `.env` with `sudo nano /volume1/docker/viaucloudy/.env` (or `sudo vi`). Changes only apply after
  `sudo docker compose up -d` in that folder.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). UGREEN specifics:

| Problem | What to do |
|---|---|
| `sudo: docker: command not found` | The Docker app is not installed or not running: install or open it in the App Center, then try again. |
| `docker compose` says `unknown command` | Update the Docker app in the App Center. |
| Installer stops at downloading with `unauthorized`, `denied` or `manifest unknown` | Run the `docker login` block from step 4.1 again with a token that has `read:packages`. `manifest unknown` can also mean the images have not been built yet: on GitHub, check that **Actions → Docker images** finished successfully for the `main` branch. |
| `port is already allocated` / `address already in use` | Another app uses 8080. Set `HTTP_PORT=8095` (or another free port) and the matching `PUBLIC_URL` in `.env`, then `sudo docker compose up -d`. |
| Library stays empty, the server log shows `permission denied` or `EACCES` for `/media/...` | The PUID user cannot read the media folder: in UGOS, give that user **Read only** (or more) on the media shared folder. |
| `... is not writable by 1000:10` | Give that user **Read/Write** on the `docker` shared folder, then `sudo docker compose up -d`. |
| No `/dev/dri` folder | Hardware transcoding is not available (this should not happen on a DXP2800). Check `ls -ln /dev/dri` after a reboot; ViauCloudy still works, converting on the processor. |
| Changes to `.env` have no effect | Containers only read `.env` when they are created: run `sudo docker compose up -d` in the ViauCloudy folder. Restarting in the Docker app is not enough. |
| Logs | **Docker → Container → viaucloudy-server-1 → Log**, or `cd /volume1/docker/viaucloudy && sudo docker compose logs -f server`. |
