# ViauCloudy on a Synology NAS

Described for **DSM 7.2 / 7.2.2** with **Container Manager 24.0** (Package Center version 24.0.2). Menu names
can differ slightly in other versions. Allow about 20 minutes.

[1. Check your model](#1-check-your-model) · [2. Prepare DSM](#2-prepare-dsm) ·
[3. Get the ViauCloudy files](#3-get-the-viaucloudy-files) · [4. Create the project](#4-create-the-project-in-container-manager) ·
[5. First start](#5-first-start) · [6. Intel Quick Sync](#6-hardware-transcoding-intel-quick-sync) ·
[7. Backups and updates](#7-backups-and-updates) · [8. Your own domain](#8-access-from-the-internet) ·
[Troubleshooting](#troubleshooting)

## 1. Check your model

- Open **Package Center** and search for **Container Manager**. If it is not offered, your model cannot run
  Docker and therefore cannot run ViauCloudy.
- **Intel models with Quick Sync** (hardware transcoding), for example DS220+, DS224+, DS420+, DS423+, DS720+,
  DS920+, DS1520+: these use an Intel Celeron J-series processor with integrated graphics.
- **AMD Ryzen / V-series models** (for example DS923+, DS1522+, DS1621+, DS1821+) have **no graphics unit**.
  ViauCloudy works, but every conversion is done by the processor. Prefer files that play directly
  (see [hardware-transcoding.md](hardware-transcoding.md)).
- **ARM models** (j and value series): if Container Manager is available, ViauCloudy runs, but software
  transcoding is slow on these chips.
- Memory: 4 GB or more is recommended. Many Plus models can take a RAM upgrade.

## 2. Prepare DSM

1. **Package Center** → **Container Manager** → **Install**. This also creates the shared folder `docker`.
2. **Your media folder.** Movies and shows usually live in the shared folder `video`. Put movies in one
   subfolder and shows in another, for example `video/Movies` and `video/TV Shows`. To see the full path,
   open **File Station**, right-click the folder → **Properties**: the **Location** is something like
   `/volume1/video`. Use that path below. It may be `/volume2/...` if the folder is on another volume.
3. **The user ViauCloudy runs as.** Your own DSM account is the simplest. It is safer to use a separate user
   that can only read your media:
   **Control Panel → User & Group → User → Create**. Name it `viaucloudy`, set a password, then on the
   **Assign shared folders permissions** page tick **Read only** for `video` and **Read/Write** for `docker`.
   You can skip the other pages.
4. **Turn on SSH:** **Control Panel → Terminal & SNMP → Terminal** → tick **Enable SSH service** → **Apply**.
   You can turn it off again when you are done.
5. **Connect:** on your computer, open PowerShell (Windows) or Terminal (macOS) and run (use an
   administrator account and your NAS address):

   ```bash
   ssh your-admin-user@192.168.1.10
   ```

6. **Find the user and group id** of the account from step 3:

   ```bash
   id viaucloudy
   ```

   Example result: `uid=1029(viaucloudy) gid=100(users) groups=100(users)`. Here **PUID = 1029** and
   **PGID = 100**. (Accounts you created during DSM setup usually have uid 1026.)

## 3. Get the ViauCloudy files

Still in the SSH window, run the installer. `--no-start` makes it only prepare the folder, because Container
Manager will start ViauCloudy in the next step:

```bash
curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash -s -- --no-start --hw none
```

Enter your DSM password when `sudo` asks for it, then answer the questions:

| Question | Answer |
|---|---|
| Install folder | press Enter for `/volume1/docker/viaucloudy` |
| Folder with your movies and TV shows | e.g. `/volume1/video` |
| Port for the website | press Enter for `8080` |
| Address people will use | press Enter (it suggests `http://<NAS-IP>:8080`) |
| PUID / PGID | the numbers from step 2.6 |
| Time zone | press Enter, or type e.g. `Europe/Amsterdam` |
| Hardware transcoding | press Enter (`none`). Quick Sync is added in [step 6](#6-hardware-transcoding-intel-quick-sync) |
| Cloudflare Tunnel token | press Enter to skip |

It ends with `Files are ready in /volume1/docker/viaucloudy`. The folder now holds `docker-compose.yml`, your
settings file `.env` (with a random database password) and the helper scripts. Leave the SSH window open.

## 4. Create the project in Container Manager

1. Open **Container Manager → Project → Create**.
2. **Project name:** `viaucloudy`. Use exactly this name: the backup and update scripts look for it.
3. **Path:** click **Set Path**, select `docker` → `viaucloudy`, and click **Select**.
4. Container Manager notices the `docker-compose.yml` in that folder and asks whether to use it. Choose to use
   the **existing** file (Source: *Use existing docker-compose.yml*).
5. **Next**. On **Web portal settings**, leave *Set up web portal via Web Station* unticked. **Next**.
6. On the summary page, tick **Start the project once it is created** and click **Done**.

Container Manager downloads ViauCloudy (a few minutes the first time) and starts it. Afterwards
**Project** shows `viaucloudy` as running, and **Container** lists `viaucloudy-db-1`, `viaucloudy-server-1`,
`viaucloudy-web-1` and `viaucloudy-caddy-1`. If the names start differently, see
[Troubleshooting](#troubleshooting).

> **If creating the project fails with `POSTGRES_PASSWORD is not set`** although `.env` is filled in, your
> Container Manager did not read `.env`. Start ViauCloudy over SSH instead. It then appears under
> **Container** rather than **Project**:
>
> ```bash
> cd /volume1/docker/viaucloudy && sudo docker compose up -d
> ```

## 5. First start

1. If the DSM firewall is on (**Control Panel → Security → Firewall**), add a rule: **Edit Rules → Create →
   Ports: Custom → Destination port, TCP, `8080`**, Source IP **All** (or your home network), Action **Allow**,
   then **OK** and **Apply**.
2. Open **`http://192.168.1.10:8080/setup`** (your NAS address) and follow
   [First-run setup](../README.md#3-first-run-setup).
3. When you add libraries, your `video` folder is called `/media` inside ViauCloudy: `video/Movies` becomes
   `/media/Movies`. Synology's `@eaDir` thumbnail folders are ignored automatically.

## 6. Hardware transcoding (Intel Quick Sync)

Only for models with an Intel processor ([step 1](#1-check-your-model)).

1. **Check for the graphics device** in the SSH window:

   ```bash
   ls -ln /dev/dri
   ```

   You should see `renderD128`. If `/dev/dri` does not exist, your model has no usable GPU.
2. **Give the server access to it.** Container Manager starts `docker-compose.yml` by itself and may skip
   the add-on files listed in `.env`, so on Synology you add two lines to the file itself:
   1. **Container Manager → Project →** select `viaucloudy` → **Action → Stop**.
   2. Open the project's YAML editor (**Project → viaucloudy → YAML Configurations → Edit**), or open
      `docker/viaucloudy/docker-compose.yml` in File Station with **Text Editor** (install it from Package
      Center if needed).
   3. In the `server:` section, find the line `    networks: [backend, frontend]` and add two lines directly
      below it, indented exactly like that line (4 spaces, then 6):

      ```yaml
          networks: [backend, frontend]
          devices:
            - /dev/dri:/dev/dri
      ```

   4. Save. Start the project again with **Action → Build** (Container Manager re-creates the containers with
      the new setting). Or, over SSH: `cd /volume1/docker/viaucloudy && sudo docker compose up -d`.
3. **Check the log:** **Container Manager → Container → viaucloudy-server-1 → Log**. You should see
   `GPU /dev/dri/renderD128 is available for hardware transcoding`.
   If you see `... belongs to the root group ... cannot use it` instead, create a boot task that opens the device
   for ViauCloudy: **Control Panel → Task Scheduler → Create → Triggered Task → User-defined script**.
   General: name `ViauCloudy GPU`, user **root**, event **Boot-up**. Task Settings → Run command:

   ```bash
   chmod 666 /dev/dri/renderD128
   docker restart viaucloudy-server-1 || true
   ```

   Click **OK**, select the task and click **Run** once.
4. **Switch it on:** in ViauCloudy, **Admin → Settings → Transcoding → Hardware acceleration: VAAPI**. VAAPI
   is the right choice for the Celeron J-series in these models.
5. **Test it:** play a movie, choose a lower quality in the player (for example 720p), and open
   **Admin → Now playing**. It should show the stream as a transcode with hardware acceleration `vaapi`.

You added the lines to `docker-compose.yml` yourself, so keep a note of them (also the `8091` line from
[step 8](#8-access-from-the-internet), if you use it). `update.sh` never changes this file. Running the installer
again replaces it, keeping your version as `docker-compose.yml.bak`.

## 7. Backups and updates

**Nightly backup.** Create a shared folder for backups first, for example `backup`
(**Control Panel → Shared Folder → Create**). Then:

1. **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**.
2. **General:** task name `ViauCloudy backup`, user **root**.
3. **Schedule:** **Run on the following days: Daily**, first run time `03:00`.
4. **Task Settings → Run command:**

   ```bash
   bash /volume1/docker/viaucloudy/scripts/backup.sh --dest /volume1/backup/viaucloudy --keep 14
   ```

   Optionally tick *Send run details by email* (requires DSM e-mail notifications).
5. **OK**. Select the task and click **Run** to test it. A folder `viaucloudy-<date>-<time>` appears in
   `backup/viaucloudy`.

Copy the backup folder off the NAS as well, for example with **Hyper Backup** to a USB disk, another NAS or
cloud storage. Restoring is described in [Backups and restore](../README.md#6-backups-and-restore).

**Updating.** Over SSH:

```bash
sudo /volume1/docker/viaucloudy/scripts/update.sh
```

It makes a backup first, downloads the new version and re-creates the containers. Or create a second
user-defined script task (user **root**) with the command `bash /volume1/docker/viaucloudy/scripts/update.sh`.
Leave it unscheduled and click **Run** whenever you want to update.

If `update.sh` stops with `ViauCloudy ... was started from ..., not from /volume1/docker/viaucloudy`, your
Container Manager keeps its own copy of the project. Then update in three steps: run `backup.sh` (above),
run `cd /volume1/docker/viaucloudy && sudo docker compose pull` to download the new version, and in Container
Manager use **Project → viaucloudy → Action → Build** to re-create the containers.

## 8. Access from the internet

All options are explained in [remote-access.md](remote-access.md). Synology specifics:

- **Cloudflare Tunnel** works as described there. Put `TUNNEL_TOKEN` and `COMPOSE_PROFILES=tunnel` in `.env`
  and use **Action → Build**. To edit `.env`: in the SSH window `sudo vi /volume1/docker/viaucloudy/.env` (only
  root may change it, because it holds your passwords). File Station with Text Editor also works if your account
  may write the file; turn on **Show hidden files** in File Station's settings to see `.env`.
- **Your own domain:** DSM itself uses ports 80 and 443, so ViauCloudy's own HTTPS add-on would need other
  ports. The easiest way on Synology is DSM's built-in reverse proxy with a free Let's Encrypt certificate:
  1. Router: forward TCP ports 80 and 443 to the NAS. DNS: point `watch.example.com` at your public IP
     address (or use a **Synology DDNS** name from **Control Panel → External Access → DDNS**).
  2. **Control Panel → Security → Certificate → Add → Add a new certificate → Get a certificate from Let's
     Encrypt**, domain `watch.example.com`.
  3. **Control Panel → Login Portal → Advanced → Reverse Proxy → Create**:
     Source: protocol **HTTPS**, hostname `watch.example.com`, port **443**. Destination: protocol **HTTP**,
     hostname `127.0.0.1`, port **8091**. On the **Advanced Settings** tab set **Proxy read timeout** to `300`
     seconds (the first piece of a converted 4K video can take a while). Save.
  4. **Control Panel → Security → Certificate → Settings**: choose the new certificate for `watch.example.com`.
  5. **Open the entrance for DSM's proxy.** Port 8091 is where ViauCloudy accepts the visitor address DSM passes
     on, so the sign-in attempt limit counts each visitor separately. It listens only on the NAS's own
     `127.0.0.1`, never on the network. Like the Quick Sync lines in [step 6](#6-hardware-transcoding-intel-quick-sync),
     add it to `docker-compose.yml` (Container Manager skips the add-on files): **Action → Stop**, open the YAML
     editor or the file, and in the `caddy:` section add one line below `      - "${HTTP_PORT:-8080}:8080"`,
     indented exactly like it:

     ```yaml
         ports:
           - "${HTTP_PORT:-8080}:8080"
           - "127.0.0.1:8091:8091"
     ```

  6. In `.env`: `PUBLIC_URL=https://watch.example.com`. Leave `TRUSTED_PROXIES` empty. If an earlier version of
     this guide made you add `TRUSTED_PROXIES=172.16.0.0/12`, delete that line: it also trusted visitors that
     Docker forwards over IPv6, who could then fake their address. Apply with **Action → Build**.
  7. **Protect DSM itself**: with 80 and 443 forwarded, the internet may also reach DSM's sign-in page. Turn on
     **Control Panel → Security → Protection → Auto Block**, and 2-factor authentication for every administrator
     (**Personal → Security → Sign-in Method**). Never forward 5000/5001.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). Synology specifics:

| Problem | What to do |
|---|---|
| Project creation fails with `port is already allocated` / `address already in use` | Another package uses 8080. Change `HTTP_PORT` in `.env` (for example to `8095`), and `PUBLIC_URL` to match, then create the project again. |
| Containers are not called `viaucloudy-...` | The project was given another name. Add `COMPOSE_PROJECT_NAME=<name>` (the part before `-db-1`) to `.env`, or delete the project (**Action → Delete**: it keeps your files) and create it again as `viaucloudy`. |
| Library empty, log shows `permission denied` or `EACCES` for `/media/...` | The PUID user has no read permission on the shared folder: **Control Panel → Shared Folder →** `video` **→ Edit → Permissions**, tick **Read only** for that user. |
| `... is not writable by 1029:100` | Give that user **Read/Write** on the `docker` shared folder in the same dialog, then restart the project. |
| Changes to `.env` have no effect | Containers only read `.env` when they are created: use **Action → Build**, or `sudo docker compose up -d` over SSH. Stop/Start is not enough. |
| Logs | **Container Manager → Container → viaucloudy-server-1 → Log**, or `cd /volume1/docker/viaucloudy && sudo docker compose logs -f server` over SSH. |
