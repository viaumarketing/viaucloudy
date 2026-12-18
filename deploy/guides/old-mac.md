# ViauCloudy on an old Mac (iMac 2010 and similar)

An iMac from 2010 makes a good home server for ViauCloudy: its Intel Core i3, i5 or i7 runs every part of it, it
has Gigabit Ethernet and room for a large disk. It cannot do this with its own macOS, so this guide replaces macOS
with **Ubuntu Server**, a free Linux system, and turns the iMac into a dedicated ViauCloudy server. Most other
Intel Macs from 2009-2012 with a Core i3, i5, i7 or Xeon processor can follow it too. Allow about an hour.

> **This erases the iMac.** Installing Ubuntu deletes macOS and everything on the internal disk. Copy what you want
> to keep first ([step 2](#2-before-you-start)).

[Why not on macOS?](#why-not-on-macos) · [1. Check your iMac](#1-check-your-imac) ·
[2. Before you start](#2-before-you-start) · [3. Install Ubuntu Server](#3-install-ubuntu-server) ·
[4. Install ViauCloudy](#4-install-viaucloudy) ·
[5. Settings for an older processor](#5-settings-for-an-older-processor) ·
[Watching on the iMac instead](#watching-on-the-imac-instead) · [Troubleshooting](#troubleshooting)

## Why not on macOS?

The newest macOS for a 2010 iMac is macOS High Sierra (10.13) from 2017. ViauCloudy runs in Docker, and Docker
Desktop for Mac has needed a much newer macOS for years. Without Docker, the media server needs Node.js 22, which
needs macOS 11 or newer. Tools that patch a newer macOS onto old Macs are no base for a server either: the Radeon
graphics in these iMacs lack Metal, which newer macOS versions rely on. **Ubuntu Server 24.04 LTS** supports this
hardware as it is and gets security updates until 2029.

## 1. Check your iMac

On the iMac, open the **Apple menu → About This Mac**:

| | What you need |
|---|---|
| Processor | **Intel Core i3, i5 or i7**: every iMac from mid 2010 on, and the 27-inch Late 2009 with a Core i5 or i7. iMacs with a Core 2 Duo have not been tested |
| Memory | 4 GB (as delivered) is enough for a few viewers; 8 GB or more is better. The memory slots are easy to reach, behind a small cover under the screen |
| Disk | The internal disk holds Ubuntu, ViauCloudy and, if it is large enough, your movies |

Then click **System Report** and note the **Total Number of Cores** under **Hardware**: 2 or 4. It decides how many
people can watch a *converted* video at the same time ([step 5](#5-settings-for-an-older-processor)).

## 2. Before you start

- **Back up the iMac.** Copy everything you want to keep to another disk (Time Machine or the Finder): the
  installation erases the internal disk.
- **Movies on the iMac?** Copy them to an external disk now. Whether Ubuntu can use that disk depends on its format
  (**Disk Utility** shows it):

  | Format | In Ubuntu |
  |---|---|
  | **ExFAT** | Read and write. The best choice, and the disk still works on Macs and Windows PCs |
  | **Mac OS Extended (Journaled)** | Read-only. ViauCloudy can play from it (it only reads), but you cannot add movies to it from Ubuntu |
  | **APFS** | Cannot be read. Copy the movies to a disk formatted as ExFAT |

  A new disk is formatted in **Disk Utility → Erase**: Format **ExFAT**, Scheme **GUID Partition Map** (this deletes
  what is on it).
- **What you need:**
  - a **USB stick** of 8 GB or more (it is erased), or a blank **DVD**: these iMacs have a DVD drive;
  - a **network cable** from the iMac to your router. A server should be wired anyway, and Wi-Fi often does not
    work in the installer;
  - a **USB keyboard** for the installation: Apple's wireless keyboard may not work in Ubuntu's installer. No mouse
    is needed.

## 3. Install Ubuntu Server

1. **Download** Ubuntu Server 24.04 LTS from <https://ubuntu.com/download/server>. The file is called
   `ubuntu-24.04.<n>-live-server-amd64.iso` (about 3 GB); "amd64" is right for Intel Macs too.
2. **Put it on the USB stick.** On any other computer use [balenaEtcher](https://etcher.balena.io): choose the
   file, the stick, then **Flash**. Or on the iMac itself, in **Terminal**:

   ```bash
   diskutil list
   ```

   Find the stick by its size, for example `/dev/disk2 (external, physical)`. **Check the number twice: the disk
   you name next is erased.** Then, with your disk number and the name of the file you downloaded:

   ```bash
   diskutil unmountDisk /dev/disk2
   sudo dd if=$HOME/Downloads/ubuntu-24.04.3-live-server-amd64.iso of=/dev/rdisk2 bs=1m
   ```

   It shows nothing for a few minutes, until it is done. When macOS then says the disk is not readable, click
   **Eject**. **A DVD instead:** insert a blank DVD and run
   `hdiutil burn $HOME/Downloads/ubuntu-24.04.3-live-server-amd64.iso`.
3. **Start the iMac from it.** Plug in the network cable, the USB keyboard and the stick (or insert the DVD).
   Restart the iMac and hold the **Option (⌥ / alt)** key from the startup sound until disk icons appear. Choose
   **EFI Boot**, press Enter, then choose **Try or Install Ubuntu Server**.
4. **Answer the installer** (arrow keys, Tab and Enter):

   | Screen | Choose |
   |---|---|
   | Language, keyboard | yours |
   | Type of installation | **Ubuntu Server** |
   | Network | nothing to do: the wired connection gets an address by itself (`DHCPv4`, e.g. `192.168.1.50`) |
   | Proxy, mirror | leave as they are |
   | Storage | **Use an entire disk**, choose the internal disk and **untick "Set up this disk as an LVM group"** (with it, Ubuntu leaves much of a large disk unused). Confirm with **Continue**: this erases the disk |
   | Profile | your name, a server name (e.g. `viaucloudy`), a user name and a password. Write them down |
   | Ubuntu Pro | **Skip for now** |
   | SSH | tick **Install OpenSSH server**, so you can manage the iMac from another computer |
   | Featured server snaps | select **nothing**, not even `docker`: step 4 installs Docker the way ViauCloudy expects |

   At **Reboot Now**, choose it, and remove the stick when asked.
5. **Log in** on the iMac with your user name and password, and find its address:

   ```bash
   hostname -I
   ```

   The first number (e.g. `192.168.1.50`) is the iMac's address. From now on you can also work from another
   computer: `ssh your-user@192.168.1.50` (Terminal on a Mac, PowerShell on Windows). **Give the iMac a fixed
   address** in your router (often called *DHCP reservation* or *static lease*): ViauCloudy's address depends on it.
6. **Install the latest updates:**

   ```bash
   sudo apt update && sudo apt full-upgrade -y && sudo reboot
   ```

   Ubuntu installs security updates by itself from now on. Run this line now and then for the rest.

## 4. Install ViauCloudy

1. **Your media folder.**
   - **Movies on the internal disk:** create the folder:

     ```bash
     sudo mkdir -p "/srv/media/Movies" "/srv/media/TV Shows"
     sudo chown -R "$USER": /srv/media
     ```

     Copy movies into it from another computer with an SFTP app such as Cyberduck or FileZilla: connect to the
     iMac's address with your Ubuntu user name and password.
   - **Movies on an external disk:** first [connect it permanently](#media-on-an-external-disk).
2. **Install Docker and ViauCloudy:**

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   curl -fsSL https://raw.githubusercontent.com/viaumarketing/viaucloudy/main/deploy/scripts/install.sh | sudo bash
   ```

   Press Enter to accept the suggestions (install folder `/opt/viaucloudy`, media folder `/srv/media`, ...). For
   **Hardware transcoding** answer **`none`**, which the installer suggests on these iMacs: their Radeon graphics
   can play video but cannot convert it.
3. When it prints `ViauCloudy is running`, open **`http://192.168.1.50:8080/setup`** (with your iMac's address) on
   any computer and follow [First-run setup](../README.md#3-first-run-setup).

Day-to-day commands, nightly backups and updates are the same as on any Linux computer: see
[linux.md](linux.md#2-install-viaucloudy) and [backups and updates](linux.md#4-backups-and-updates). For access from
outside your home: [remote-access.md](remote-access.md).

### Media on an external disk

The 2010 iMac's USB ports are USB 2.0: plenty for streaming to several viewers, but copying a large library onto
the disk takes hours. Do this before you run the installer:

1. Plug the disk in and list the disks:

   ```bash
   sudo blkid
   ```

   Find the line with your disk's name, e.g. `LABEL="Movies"`, and note its `UUID` and `TYPE`.
2. Create the folder and open `/etc/fstab`, the list of disks Ubuntu connects at startup:

   ```bash
   sudo mkdir -p /srv/media
   sudo nano /etc/fstab
   ```

   Add **one** line at the end: the one for your disk's `TYPE`, with your `UUID` in place of `1234-ABCD`:

   | `TYPE` | Line to add |
   |---|---|
   | `exfat` | `UUID=1234-ABCD /srv/media exfat nofail,x-systemd.before=docker.service,uid=1000,gid=1000 0 0` |
   | `hfsplus` | `UUID=1234-ABCD /srv/media hfsplus ro,nofail,x-systemd.before=docker.service 0 0` |
   | `ext4` | `UUID=1234-ABCD /srv/media ext4 nofail,x-systemd.before=docker.service 0 2` |

   Save with Ctrl+O and Enter, close with Ctrl+X. `nofail` lets the iMac start without the disk;
   `x-systemd.before=docker.service` makes ViauCloudy wait for the disk at startup, so the library is not empty after
   a restart. For ExFAT, `uid=1000,gid=1000` makes your user the owner (the numbers `id` shows, usually 1000).
3. Connect it and check:

   ```bash
   sudo systemctl daemon-reload && sudo mount -a && ls /srv/media
   ```

   `ls` must list your folders. `mount -a` reports a typing error in the new line, if there is one.

## 5. Settings for an older processor

These iMacs convert video on the processor only: the Radeon graphics can decode video but have no encoder. **Direct
play** (the device plays the file as it is) costs almost nothing, so many people can watch at once. A *conversion*
keeps the processor busy: plan for about **one** converted stream at a time on a 2-core iMac and **two** on a 4-core
one.

After the [first-run setup](../README.md#3-first-run-setup), in **Admin → Settings → Transcoding**:

- **Maximum simultaneous transcodes:** `1` (2 cores) or `2` (4 cores).
- **Always convert:** keep it off.
- **Preset:** keep `veryfast`. If conversions stay below 1x (see below), try `superfast`.

Make conversions rare:

- store movies as **H.264 video with AAC audio** in MP4 or MKV: browsers, phones and TVs play these directly.
  4K and HEVC (H.265) files that do need converting are usually too much for these processors;
- set your plans' maximum quality to the quality of your files (a 1080p movie on the 720p Basic plan is always
  converted), or keep a 720p copy next to the 1080p file ([media-naming.md](media-naming.md));
- **Admin → Now playing** shows each conversion's speed: at **1x** or more it plays smoothly.

## Watching on the iMac instead

To only **watch** ViauCloudy on this iMac while the server runs on another machine, keep macOS and install nothing:
open your ViauCloudy address in a browser. Safari on High Sierra is too old for the ViauCloudy website; use
**Firefox 115 ESR**, the last Firefox for High Sierra.

To make the iMac the server **and** a screen to watch on, install **Ubuntu Desktop 24.04 LTS** instead of Ubuntu
Server (<https://ubuntu.com/download/desktop>) and watch in Firefox on the iMac itself. Give it 8 GB of memory or
more, install SSH with `sudo apt install openssh-server`, and switch off **Settings → Power → Automatic Suspend**: a
sleeping iMac stops ViauCloudy too.

## Troubleshooting

General problems: [Troubleshooting](../README.md#7-troubleshooting) and [Linux](linux.md#troubleshooting). On the iMac:

| Problem | What to do |
|---|---|
| No **EFI Boot** icon while holding Option | Hold the key right from the startup sound; use a USB port on the back of the iMac; make the stick again, or use a DVD. |
| The screen stays black after **Try or Install Ubuntu Server** | Restart and, in that menu, press `e`. In the line that starts with `linux`, type ` nomodeset` just before `---`, then press Ctrl+X. |
| The screen stays black after the installation | Ubuntu is usually running anyway: log in from another computer with `ssh`. To fix the screen, add `nomodeset` inside the quotes of `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then `sudo update-grub && sudo reboot`. |
| The keyboard does nothing in the installer | Use a USB keyboard ([step 2](#2-before-you-start)). |
| No network in the installer | Plug in the network cable before you start the installer. |
| The library is empty after a restart | The external disk was not connected: `ls /srv/media`. `sudo mount -a` shows what is wrong with the `/etc/fstab` line. Then `cd /opt/viaucloudy && sudo docker compose restart server`. |
| Hardware transcoding was set to `amd` | These Radeons cannot encode, so the first conversion of each kind fails once before the processor takes over. In `/opt/viaucloudy/.env`, change the `COMPOSE_FILE` line to `COMPOSE_FILE=docker-compose.yml`, then `cd /opt/viaucloudy && sudo docker compose up -d`. |
| Converted videos stutter; **Now playing** shows less than 1x | The processor cannot keep up: see [step 5](#5-settings-for-an-older-processor). |
