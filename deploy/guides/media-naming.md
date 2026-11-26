# Naming and organising your media

The full guide is **[docs/MEDIA_NAMING.md](https://github.com/viaumarketing/viaucloudy/blob/main/docs/MEDIA_NAMING.md)**
(in a copy of the repository: [`../../docs/MEDIA_NAMING.md`](../../docs/MEDIA_NAMING.md)). ViauCloudy uses the
same conventions as Plex and Jellyfin, so a library that works there works here without renaming anything.

**The short version:**

```text
Movies/Inception (2010)/Inception (2010).mkv
Movies/Inception (2010)/Inception (2010).en.srt
TV Shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
```

- One folder per movie, one folder per show, the **year in parentheses**, episodes as **`SxxEyy`**.
- Keep movies and shows in **separate folders**, and create one library for each (type **Movies** or
  **TV Shows**). Never put one library's folder inside another's.
- Subtitles next to the video, with the same name plus the language: `Movie (2010).en.srt`,
  `Movie (2010).de.forced.srt`.
- Wrong match? Add the id to the folder name: `{tmdb-27205}`, `{tvdb-81189}` or `{imdb-tt1375666}`.
- **Several versions** of a movie in one folder (for example `Movie (2010) - 1080p.mkv` and
  `Movie (2010) - 2160p.mkv`) become one title. Each viewer gets the best version their device and plan allow.
  A 720p or 1080p copy next to a 4K file lets lower plans play without conversion, which saves a lot of CPU
  on a NAS without a GPU.
- Ignored automatically: `Extras`, `Featurettes`, `Sample` and similar folders, sample and trailer files, hidden
  files, and NAS housekeeping folders such as `@eaDir` (Synology), `.@__thumb` and `@Recycle` (QNAP) and
  `#recycle`.

## How NAS folders map to ViauCloudy

ViauCloudy sees your media folder (`MEDIA_PATH` in `.env`) as **`/media`**, read-only. When you add a library,
pick the folder below `/media`:

| NAS | `MEDIA_PATH` | NAS folder | Library folder in ViauCloudy |
|---|---|---|---|
| Synology | `/volume1/video` | `/volume1/video/Movies` | `/media/Movies` |
| QNAP | `/share/Multimedia` | `/share/Multimedia/TV Shows` | `/media/TV Shows` |
| Unraid | `/mnt/user/media` | `/mnt/user/media/Movies` | `/media/Movies` |
| TrueNAS | `/mnt/tank/media` | `/mnt/tank/media/Movies` | `/media/Movies` |

**Media in more than one place** (for example a second volume): create `docker-compose.override.yml` in the
ViauCloudy folder:

```yaml
services:
  server:
    volumes:
      - /volume2/Anime:/media2:ro
    environment:
      - MEDIA_ROOTS=/media,/media2
```

Add it to `COMPOSE_FILE` in `.env` (for example
`COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml`, plus any other add-ons) and run
`sudo docker compose up -d`. In NAS apps with an `include:` file, add it to that list too (Synology: add the
two settings to `docker-compose.yml`). The folder then appears as `/media2` in the library folder picker. Keep
`:ro` at the end: ViauCloudy never needs to write to your media.

## Scanning in short

- Libraries are scanned when created, every 6 hours (adjustable per library, 0 = never), when you click **Scan**,
  and about 30 seconds after changes if **Watch for changes** is on.
- **Network shares (SMB/NFS)** often send no change notices. Rely on the regular scan, or set a shorter
  interval such as 60 minutes.
- Renamed or moved files keep their watch history. Files that disappear are flagged as missing, not deleted, and
  come back when the files return (for example after a disk was offline).
- Files the scanner could not place are listed in **Admin → Libraries** for manual matching.
