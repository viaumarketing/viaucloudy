# ViauCloudy on any Linux computer (incl. Raspberry Pi 5)

For a home server, mini PC or small cloud server running **Debian 12 or newer, Ubuntu 22.04 or newer,
Raspberry Pi OS (64-bit, Bookworm or newer)** or another distribution with Docker. Allow about 10 minutes.
An old Mac that no longer gets macOS updates, such as a 2010 iMac, becomes such a computer with
[old-mac.md](old-mac.md).

[1. Install Docker](#1-install-docker) · [2. Install ViauCloudy](#2-install-viaucloudy) ·
[3. Start on boot, firewall](#3-start-on-boot-and-firewall) · [4. Backups and updates](#4-backups-and-updates) ·
[Raspberry Pi and other ARM boards](#raspberry-pi-5-and-other-arm-boards) · [Troubleshooting](#troubleshooting)

## 1. Install Docker

If `sudo docker compose version` already prints `Docker Compose version v2.20` or newer, skip this step.

The simplest way on Debian, Ubuntu and Raspberry Pi OS is Docker's own install script:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo docker compose version
```

Docker's documentation recommends its package repository for long-term servers. Both ways install the same
packages: <https://docs.docker.com/engine/install/>. Do not use the `docker.io` / `docker-compose` packages of
older distributions: they may lack Compose v2.

## 2. Install ViauCloudy

1. **Your media folder**, for example `/srv/media` with `Movies` and `TV Shows` inside. It can be a local disk
   or a mounted network share (mount it in `/etc/fstab` so it is there after a reboot).
2. **Your user and group id:** run `id` and note the numbers after `uid=` and `gid=` (on a fresh Debian,
   Ubuntu or Raspberry Pi OS, usually `1000` / `1000`). That user must be able to read the media folder.
3. **Run the installer:**

   ```bash
   curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash
   ```

   Accept the folder `/opt/viaucloudy` (or choose another), enter your media folder, and press Enter for the
   other suggestions. The PUID/PGID default to the user who ran `sudo`. Hardware transcoding: see
   [hardware-transcoding.md](hardware-transcoding.md) (NVIDIA needs the toolkit installed first).
4. When it prints `ViauCloudy is running`, open **`http://<server-IP>:8080/setup`** and follow
   [First-run setup](../README.md#3-first-run-setup).

Everything is in `/opt/viaucloudy`: settings in `.env`, data in `data/`. Day-to-day commands, run in that folder:

```bash
cd /opt/viaucloudy
sudo docker compose ps              # status
sudo docker compose logs -f server  # live log of the media server (Ctrl+C to stop)
sudo docker compose up -d           # apply changes to .env
sudo docker compose down            # stop ViauCloudy (your data stays)
```

## 3. Start on boot and firewall

- **Start on boot:** Docker's install script enables the Docker service, and the containers restart on their
  own. Check with `systemctl is-enabled docker` (should say `enabled`).
- **Firewall:** Docker opens published ports (8080) itself, **bypassing `ufw` and `firewalld` rules**. Use your
  router to decide what is reachable from the internet. Do not forward port 8080 there. For internet access use
  one of the methods in [remote-access.md](remote-access.md).
- **On a cloud server** (VPS) with a public IP, port 8080 is open to the whole internet. Set up
  [your own domain with HTTPS](remote-access.md#option-c-your-own-domain-with-automatic-https) right away, and
  block port 8080 in the provider's firewall.

## 4. Backups and updates

**Nightly backup with cron.** Run `sudo crontab -e` and add the line:

```text
0 3 * * * /opt/viaucloudy/scripts/backup.sh --dest /mnt/backup/viaucloudy --keep 14 > /var/log/viaucloudy-backup.log 2>&1
```

Use a destination on another disk, and copy it off the machine too (rsync, restic, borg, cloud storage). If no
new backup folder appears, `/var/log/viaucloudy-backup.log` says why.
Restoring: [Backups and restore](../README.md#6-backups-and-restore).

**Updating:**

```bash
sudo /opt/viaucloudy/scripts/update.sh
```

## Raspberry Pi 5 and other ARM boards

ViauCloudy's images are built for 64-bit ARM (`arm64`) too, so it runs on a Raspberry Pi 4/5 and on other
64-bit ARM boards and NAS.

- **Use a 64-bit OS.** Raspberry Pi OS Lite (64-bit) is ideal. Check with `uname -m`: it must say `aarch64`.
  32-bit systems (`armv7l`) cannot run ViauCloudy.
- **Memory:** a Pi 5 with 8 GB is recommended; 4 GB works for a small library and few viewers.
- **Storage:** keep the ViauCloudy folder (database) on an SSD (NVMe HAT or USB 3), not on the microSD card.
  SD cards are slow and wear out. Media can be on a USB disk or a network share.
- **No hardware transcoding.** The Raspberry Pi 5 has no hardware video encoder, and ViauCloudy does not use
  the encoders of other ARM chips (Raspberry Pi 4, Rockchip and others). Every conversion runs on the CPU, so
  plan for about one at a time. Make conversions rare:
  - store movies as **H.264 or HEVC video with AAC audio** in MP4 or MKV. Most browsers, phones and TVs play
    these directly;
  - set your plans' maximum quality to the quality of your files (a 1080p file on a 720p plan is always
    converted), or keep a 720p copy next to the 1080p file ([media-naming.md](media-naming.md));
  - lower **Admin → Settings → Transcoding → maximum simultaneous transcodes** to 1.
- **Cooling and power:** use the active cooler and the official 27 W power supply. A throttling Pi converts
  even slower.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting). Linux specifics:

| Problem | What to do |
|---|---|
| `cannot talk to Docker` | Run the command with `sudo`, or add your user to the `docker` group (`sudo usermod -aG docker $USER`, then log out and in). The `docker` group gives root-level access to the machine. |
| `Docker Compose v2 is required` | Install Docker from Docker's script or repository (step 1), not the distribution's old packages. |
| `exec format error` | The OS is 32-bit, or the CPU is not x86-64/arm64. |
| A network share is empty after a reboot | The share was mounted after Docker started. Mount it in `/etc/fstab` (with `_netdev`), then `sudo docker compose restart server`. |
| Many files: log shows `ENOSPC` / inotify | `echo fs.inotify.max_user_watches=524288 \| sudo tee /etc/sysctl.d/90-inotify.conf && sudo sysctl --system` |
