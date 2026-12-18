# Hardware transcoding

Vyntrix converts (transcodes) a video only when a device cannot play the file as it is, or when the
viewer's access level has a lower maximum quality than the file. A graphics unit (GPU) does this many times faster
than the processor and with far less power, so several people can watch converted streams at once. Without a
GPU everything still works, just with fewer simultaneous conversions.

[Which GPUs work](#which-gpus-work) · [Intel and AMD](#intel-and-amd-vaapi-and-quick-sync) ·
[NVIDIA](#nvidia) · [Check that it works](#check-that-it-works) · [When transcoding is slow](#when-transcoding-is-slow) ·
[Troubleshooting](#troubleshooting)

## Which GPUs work

| GPU | Method (`HW_ACCEL`) | Add-on file | Notes |
|---|---|---|---|
| Intel integrated graphics (Celeron/Pentium J and N series, N100, Core i3/i5/i7 with graphics), Intel Arc | `vaapi` or `qsv` | `docker-compose.vaapi.yml` | Most Intel NAS. Broadwell (2015) and newer |
| AMD Radeon (Ryzen with Radeon graphics, Radeon cards) | `vaapi` | `docker-compose.vaapi.yml` | AMD Ryzen Embedded V1500B / R1600 NAS CPUs have **no** graphics. Radeon HD 2000-6000 (e.g. in Macs of 2007-2011) cannot encode |
| NVIDIA GeForce, Quadro/RTX | `nvenc` | `docker-compose.nvidia.yml` | Needs the NVIDIA driver and NVIDIA Container Toolkit on the host |
| ARM chips (Raspberry Pi, Rockchip, Realtek, Annapurna) | none | | Always converted by the CPU |

The GPU support (Intel, AMD and NVIDIA) is for x86-64 systems. Converted video is H.264, which every device
plays, so the GPU must be able to encode H.264. All the GPUs above can, except older AMD Radeons that run on the
host's `radeon` driver instead of `amdgpu` (the Radeon HD 2000-6000 series): they only decode video. The installer
suggests `none` for them, and Vyntrix converts on the CPU ([old-mac.md](old-mac.md)).

## Intel and AMD (VAAPI and Quick Sync)

1. **Check that the NAS has the device.** Over SSH:

   ```bash
   ls -ln /dev/dri
   ```

   You should see `renderD128` (and `card0` or `card1`). No `/dev/dri`? The NAS has no supported GPU, or its
   driver is not loaded (Unraid: install the **Intel GPU TOP** plugin).
2. **Switch on the add-on.** In `.env` in the Vyntrix folder:

   ```text
   COMPOSE_FILE=docker-compose.yml:docker-compose.vaapi.yml
   ```

   then run `sudo docker compose up -d` in that folder. (The installer does this when you answer `intel` or
   `amd`.) Running Vyntrix from a NAS app (Container Station, Compose Manager, TrueNAS, openmediavault)? Also
   add the add-on file to the app's `include:` list, as shown in your NAS guide. On Synology you add the
   `devices:` lines to `docker-compose.yml` instead ([synology.md](synology.md#6-hardware-transcoding-intel-quick-sync)).
3. **VAAPI or Quick Sync?** The add-on sets `HW_ACCEL=vaapi`, which works on every supported Intel and AMD GPU.
   On Intel you can try Quick Sync, which may be faster on 11th-gen Core, N100 and newer: add
   `HW_ACCEL=qsv` to `.env` and run `sudo docker compose up -d` again. Because the value comes from `.env`,
   **Admin → Settings → Transcoding** shows it read-only.

**GPU access and the render group.** The server starts as root only long enough to add itself to the group that
owns `/dev/dri/renderD128`, then runs as your `PUID`. You normally do not have to do anything. To see that
group, look at the fourth column of `ls -ln /dev/dri` (for example `crw-rw---- 1 0 44 226, 128 ... renderD128`:
group id 44). If it is **0** (root) and the permissions end in `---` (only root may use it), the server cannot use
the GPU, and its log says so. Fix it with `sudo chmod 666 /dev/dri/renderD128`. This setting is lost on reboot,
so add it as a boot task (your NAS guide shows how on Synology), then restart the server container.
`RENDER_GID` in `.env` is only needed if you replaced PUID/PGID with a fixed `user:` in your own compose file.

**More than one GPU:** `ls -l /dev/dri/by-path` shows which `renderD...` belongs to which card. Set
`VAAPI_DEVICE=/dev/dri/renderD129` in `.env` to use another one.

## NVIDIA

1. **Install the driver and the NVIDIA Container Toolkit on the host:**
   - **Unraid:** the **Nvidia Driver** plugin ([unraid.md](unraid.md#5-hardware-transcoding)).
   - **TrueNAS SCALE 24.10+:** **Apps → Configuration → Settings → Install NVIDIA Drivers**
     ([truenas-scale.md](truenas-scale.md#5-hardware-transcoding-and-gpu-allocation)).
   - **Debian / Ubuntu / openmediavault:** install the NVIDIA driver for your distribution, then the NVIDIA
     Container Toolkit following NVIDIA's guide
     (<https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html>), and finish
     with `sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker`.
2. **Check:** `nvidia-smi` on the host lists the card. `sudo docker run --rm --gpus all ubuntu nvidia-smi`
   shows the same from inside a container.
3. **Switch on the add-on** in `.env`, then run `sudo docker compose up -d`:

   ```text
   COMPOSE_FILE=docker-compose.yml:docker-compose.nvidia.yml
   ```

   It sets `HW_ACCEL=nvenc`. Several cards? `nvidia-smi -L` lists their UUIDs. Set
   `NVIDIA_VISIBLE_DEVICES=GPU-...` in `.env` to use one of them.

GeForce cards allow only a limited number of simultaneous video encodes (the limit depends on the driver
version). Professional cards have no such limit.

### NVIDIA with the older "nvidia" runtime

If `docker compose up -d` fails with `could not select device driver "nvidia" with capabilities: [[gpu ...]]`,
your system only offers the older `nvidia` runtime. Create a file `docker-compose.nvidia-runtime.yml` in the
Vyntrix folder:

```yaml
# NVIDIA via the "nvidia" runtime (instead of docker-compose.nvidia.yml)
services:
  server:
    runtime: nvidia
    environment:
      - HW_ACCEL=${HW_ACCEL:-nvenc}
      - NVIDIA_VISIBLE_DEVICES=${NVIDIA_VISIBLE_DEVICES:-all}
      - NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
```

and use it instead: `COMPOSE_FILE=docker-compose.yml:docker-compose.nvidia-runtime.yml` (and in the NAS app's
`include:` list). Your own file is never replaced by updates, and `backup.sh` saves it with the other compose
files.

## Check that it works

1. **Server log** (in the Vyntrix folder, `sudo docker compose logs server | grep -i gpu`, or the container's
   log in your NAS app):
   - `GPU /dev/dri/renderD128 is available for hardware transcoding`: Intel/AMD device is passed in and usable;
   - `GPU ... is present but not accessible` or `... belongs to the root group`: see the render group above.
2. **Driver and codecs** (Intel/AMD):

   ```bash
   sudo docker compose exec server vainfo --display drm --device /dev/dri/renderD128
   ```

   It names the driver (`Intel iHD driver`, `i965` or `Mesa Gallium driver ... radeonsi`) and lists profiles.
   Lines with `VAProfileH264...` and `VAEntrypointEncSlice` (or `VAEntrypointEncSliceLP`) mean H.264 encoding is
   supported. NVIDIA: `sudo docker compose exec server nvidia-smi` must show the card.
3. **A real stream.** Play a movie in the web player and choose a lower quality than the file (for example 720p
   for a 1080p movie): that forces a conversion. Open **Admin → Now playing**. The stream shows as a
   **transcode** with hardware acceleration `vaapi`, `qsv` or `nvenc`, and a speed. Above **1.0x** the server
   converts faster than real time.
4. **Automatic fallback.** If the GPU fails for a video (for example a codec it cannot decode), Vyntrix
   switches that stream to the CPU by itself and logs `hardware transcode failed; falling back to software`.
   **Now playing** then shows no hardware acceleration for it. Playback continues either way.

## When transcoding is slow

In **Admin → Settings → Transcoding**:

- **Maximum simultaneous transcodes** (default 3): beyond this number, a new stream that needs converting gets
  "The server is busy transcoding other streams, please try again shortly", so existing viewers keep a smooth
  picture. Direct play is not limited by it. Lower it on a weak NAS, raise it with a strong GPU.
- **Preset** (default `veryfast`): faster presets use less CPU and give slightly lower quality per bit.
  Mostly relevant without a GPU.
- **HEVC output** (off by default, `transcoding.allowHevcOutput`): conversions on the GPU are made in HEVC
  (H.265) instead of H.264 for devices that report they can play it, at about two thirds of the bitrate: less
  upload bandwidth for the same picture. Devices that cannot play HEVC still get H.264, so it is safe to switch
  on. It needs hardware transcoding (`vaapi`, `qsv` or `nvenc`) and a GPU that can *encode* HEVC: Intel from 6th
  generation (Skylake) / Apollo Lake Celerons on, AMD Radeon with VCN, NVIDIA from the GTX 950/960 (Maxwell 2nd
  generation) on. `vainfo` must list `VAProfileHEVCMain` with `VAEntrypointEncSlice` (or `EncSliceLP`). HEVC is
  never encoded on the CPU. If the GPU cannot encode HEVC, the server logs
  `hardware transcode failed; falling back to software`, that stream continues in H.264 and later streams use
  H.264 on the GPU. Apple devices and browsers get it in fMP4 segments, TVs and Android in MPEG-TS.

Elsewhere:

- **Transcode folder in RAM** (NAS with 8 GB+): add `docker-compose.tmpfs.yml` to `COMPOSE_FILE`, optionally
  set `TRANSCODE_TMPFS_SIZE` (default `4g`, about 1-2 GB per simultaneous conversion), then run
  `sudo docker compose up -d --renew-anon-volumes` once.
- Otherwise put `TRANSCODE_PATH` on an SSD.
- **Avoid conversions altogether** where you can: H.264 or HEVC video with AAC audio in MP4/MKV plays directly
  on most devices. Make sure the access levels' qualities match your files, or keep a lower-quality version next to the
  original ([media-naming.md](media-naming.md)).

## Troubleshooting

| Problem | What to do |
|---|---|
| `/dev/dri` does not exist | No supported GPU, or the driver is not loaded on the host (Unraid: Intel GPU TOP plugin; Debian/OMV: the `i915` driver for Intel, `amdgpu` for AMD). AMD V1500B/R1600 and ARM NAS have no GPU. |
| `error gathering device information while adding custom device "/dev/dri"` | The vaapi add-on is on, but the host has no `/dev/dri`. Remove the add-on. |
| Log: `... belongs to the root group ... cannot use it` | `sudo chmod 666 /dev/dri/renderD128` on the host, as a boot task, then restart the server container. Or set `PUID=0` (runs the server as root: works, but is less safe). |
| `vainfo` shows no `VAEntrypointEncSlice` lines | The GPU cannot encode H.264 (very old Intel, AMD Radeon HD 2000-6000 and some later AMD). Newer Intel (12th gen, N100 and later) may need GPU firmware on the host: Debian/OMV `firmware-misc-nonfree`, then reboot. |
| Quick Sync (`qsv`) streams fail, VAAPI works | Keep `HW_ACCEL=vaapi`. Older Intel generations (such as the Celeron J4125) are best served by VAAPI. |
| `could not select device driver "nvidia"` | The NVIDIA Container Toolkit is missing, or only the old runtime exists: see [above](#nvidia-with-the-older-nvidia-runtime). |
| NVIDIA: some streams fail when several people watch | The GeForce encode session limit was reached. Lower **Maximum simultaneous transcodes**. |
| Hardware is on, but **Now playing** shows direct play | Good: nothing needs converting for that device. Choose a lower quality in the player to test. |
| Speed stays below 1.0x | Check that hardware acceleration is shown in **Now playing**. 4K HDR sources need tone mapping, which runs partly on the CPU. Use a 1080p version of such titles for lower access levels. |
