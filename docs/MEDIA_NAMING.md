# Naming and organising your media

Vyntrix's scanner reads folder and file names to work out what each video is, then fetches artwork and
details from TMDB (movies) and TheTVDB (shows, with a TMDB fallback). The conventions are the same ones Plex and
Jellyfin use, so a library that already works there will work here without renaming anything.

**The short version:**

```
/media/movies/Inception (2010)/Inception (2010).mkv
/media/shows/Breaking Bad (2008)/Season 01/Breaking Bad - S01E01 - Pilot.mkv
```

Use one folder per movie and one folder per show. Put the year in parentheses. Use `SxxEyy` for episodes.

---

## 1. Libraries and MEDIA_ROOTS

- The container only sees the folders you mount, and libraries can only point inside `MEDIA_ROOTS`
  (default `/media`, comma-separated for several). Mount your NAS shares read-only, for example
  `/volume1/video/Movies:/media/movies:ro`.
- Each library holds a single type, **movies** or **shows**. Never mix the two in one folder, and never put one
  library's folder inside another's (the server refuses overlapping paths).
- A library can span several folders, for example `/media/movies` and `/media/movies-4k`. The same movie in both
  folders shows up twice. To keep one title with several versions, put all the versions in one folder
  (see [Versions](#versions-and-editions)).

## 2. Movies

### Recommended layout

```
Movies/
├── Inception (2010)/
│   ├── Inception (2010).mkv
│   ├── Inception (2010).en.srt
│   └── Inception (2010).es.forced.srt
├── Blade Runner 2049 (2017) {tmdb-335984}/
│   └── Blade Runner 2049 (2017).mkv
└── Kill Bill Vol. 1 (2003)/
    ├── Kill Bill Vol. 1 (2003) - part1.mkv
    └── Kill Bill Vol. 1 (2003) - part2.mkv
```

- **Folder name = `Title (Year)`.** The folder name is used first. The file name is used when the folder has no year.
- `Title [Year]` and scene names such as `Inception.2010.1080p.BluRay.x264-GROUP` also work. Quality, source and
  codec tokens (`1080p`, `2160p`, `BluRay`, `WEB-DL`, `x265`, `HDR`, `DDP5.1`, `-GROUP` …) are dropped from the title.
- Titles that contain or are years parse correctly when the release year comes last: `Blade Runner 2049 (2017)`,
  `1917 (2019)`, `2001 A Space Odyssey (1968)`, `2012.2009.720p.BluRay`.
- If a title is misidentified, add a provider id (see [Provider ids](#5-provider-ids)) or use
  **Admin → Libraries → Fix match**.

### Loose files

A video placed directly in the library root, such as `Movies/Heat (1995).mkv`, is a movie of its own. This also
applies to every file in a folder that holds several *different* movies, for example `Movies/Alien Collection/Alien
(1979).mkv` and `Aliens (1986).mkv`. It works, but a folder per movie is more robust.

### Versions and editions

Files in one movie folder that belong to the same movie become **versions** of one title. Viewers get the best
version their device and access level allow.

```
Blade Runner (1982)/
├── Blade Runner (1982) - 1080p.mkv
├── Blade Runner (1982) - 2160p.mkv
└── Blade Runner (1982) {edition-Final Cut}.mkv
```

- Explicit edition tag (Plex style): `{edition-Director's Cut}`, `{edition-Extended Edition}`.
- Common edition words after the year are also recognised: `Director's Cut`, `Extended`, `Extended Edition`,
  `Unrated`, `Uncut`, `Theatrical`, `Final Cut`, `Ultimate Cut`, `Special Edition`, `Collector's Edition`,
  `25th Anniversary Edition`, `Remastered`, `Restored`, `IMAX`, `Redux`, `Criterion`, `Open Matte`.
  For example: `Aliens (1986) - Special Edition.mkv` or `The.Matrix.1999.REMASTERED.1080p.BluRay.mkv`.
  A title that merely contains such words, like *The Final Cut (2004)*, stays as it is.

### Multi-part movies

Add `- part1`, `- part2` (also `cd1`, `disc1`, `dvd1`, `pt1`) to the end of the name:

```
Movie (2010) - part1.avi
Movie (2010) - part2.avi
```

The parts become one title. Part folders also work: `Movie (2010)/CD1/movie.avi` and `Movie (2010)/CD2/movie.avi`.
Disc structures (`VIDEO_TS`, `BDMV`) belong to their parent folder. A name like `The Movie Part 2` with no year and
no dash stays a title, because it is probably a sequel.

## 3. TV shows

### Recommended layout

```
Shows/
└── Breaking Bad (2008) {tvdb-81189}/
    ├── Season 01/
    │   ├── Breaking Bad - S01E01 - Pilot.mkv
    │   ├── Breaking Bad - S01E01 - Pilot.en.srt
    │   └── Breaking Bad - S01E02E03.mkv          ← one file, two episodes
    ├── Season 02/
    │   └── Breaking Bad - S02E01 - Seven Thirty-Seven.mkv
    └── Specials/                                 ← or "Season 00"
        └── Breaking Bad - S00E01 - Chicks 'n' Guns.mkv
```

- **Show folder = `Show Name (Year)`** directly inside the library root. Every file below it belongs to that show.
  Category folders such as `Shows/Anime/Show/...` are not supported. Add `/media/shows/anime` as a library path
  of its own instead.
- **Season folders:** `Season 01`, `Season 1`, `S01`, `Season 1 (2008)`, and localised names (`Staffel 2`,
  `Saison 3`, `Temporada 4`). `Specials` and `Season 00` are season 0. Season folders are optional when the
  file names contain `SxxEyy`.
- An episode name after the number is optional. It is shown until the metadata provider supplies the real one.

### Episode naming patterns

| Pattern | Example | Result |
|---|---|---|
| `SxxEyy` (recommended) | `Show - S01E02 - Name.mkv`, `show.s01e02.720p.hdtv.mkv`, `Show S01 E02.mkv` | S1 E2 |
| Multi-episode | `Show - S01E02E03.mkv`, `Show - S01E02-E03.mkv`, `Show.S01E01-03.mkv` | S1 E2–E3 (the file plays as E2, the range is kept) |
| `NxNN` | `Show 1x02 Name.mkv`, `Show - 1x02-1x03.mkv` | S1 E2 |
| Words | `Season 1 Episode 2.mkv` | S1 E2 |
| Number only (season from the folder) | `Season 1/02 - Name.mkv`, `Season 2/E05.mkv`, `Episode 7.mkv` | S1 E2, S2 E5 … (season 1 when there is no season folder) |
| Date (daily and talk shows) | `The Daily Show 2024-01-15.mkv`, `Show.2024.01.15.Guest.mkv`, `Show 15.01.2024.mkv` | Season 2024, air date 2024-01-15 |
| Absolute (anime, optional) | `[SubsPlease] Show - 1071 (1080p) [ABCD1234].mkv` | Episode 1071 (absolute number kept for metadata matching) |

When a file name and its folder disagree, the `SxxEyy` in the file name wins.

### Season packs and loose episodes

Download-style folders are understood too. Their episodes join the clean show folder with the same name when one
exists:

```
Shows/
├── Doctor Who (2005)/Season 01/...
├── Doctor.Who.2005.S02.1080p.BluRay-GRP/Doctor.Who.2005.S02E01.1080p.mkv   → Doctor Who (2005), season 2
└── doctor.who.2005.s03e01.720p.mkv                                          → Doctor Who (2005), season 3
```

Files that cannot be placed appear under **Admin → Libraries → Unmatched files**, for example a clip in a show
folder with no episode number. Assign them to an episode there, or rename them.

## 4. Subtitles

Embedded subtitle tracks are detected automatically. Text formats (SRT, ASS, mov_text, WebVTT) are converted for
every player. Image formats (PGS, VobSub, DVB) are burned in when a device needs them.

Sidecar subtitle files go **next to the video, with the same name** plus language and flags:

```
Movie (2010).mkv
Movie (2010).en.srt            English
Movie (2010).eng.srt           English (3-letter codes work)
Movie (2010).English.srt       English (language names work)
Movie (2010).en.forced.srt     English, forced (foreign-dialogue only)
Movie (2010).en.sdh.srt        English, SDH / hearing impaired (also .cc, .hi)
Movie (2010).pt-BR.srt         Brazilian Portuguese (region codes work)
Movie (2010).spa.ass           Spanish, ASS/SSA styling
Movie (2010).srt               unknown language
```

- Formats: `.srt`, `.ass`, `.ssa`, `.vtt`.
- Languages: ISO 639-1 (`en`) and 639-2 (`eng`, `fre`/`fra`, `ger`/`deu`), English and native names (`French`,
  `Español`), and region or script variants (`pt-BR`, `es-419`, `zh-Hant`, `pob`). The server stores them as
  ISO 639-1 (`en`, `pt-BR`).
- When a folder holds a single video, `English.srt` and the files in a `Subs/` or `Subtitles/` subfolder are
  attached to it, including `Subs/2_English.srt`. A subtitle named after another episode is never attached to it,
  so `Show - S01E02.en.srt` waits for its own video even if `Show - S01E01.mkv` is alone in the season folder.
  Season packs with `Subs/<episode file name>/2_English.srt` folders are supported too.

## 5. Provider ids

Tags in a folder or file name pin a title to an exact metadata entry. Use them when automatic matching picks the
wrong title, such as a remake or a show with a common name.

| Provider | Plex style | Jellyfin style |
|---|---|---|
| TMDB | `{tmdb-27205}` | `[tmdbid-27205]` |
| TheTVDB | `{tvdb-81189}` | `[tvdbid-81189]` |
| IMDb | `{imdb-tt1375666}` | `[imdbid-tt1375666]` (a bare `[tt1375666]` also works) |

```
Inception (2010) {tmdb-27205}/Inception (2010).mkv
Breaking Bad (2008) {tvdb-81189}/Season 01/...
```

## 6. What is ignored

- **Extras folders:** `Sample(s)`, `Extras`, `Featurettes`, `Behind The Scenes`, `Deleted Scenes`, `Interviews`,
  `Trailers`, `Bonus`, `Special Features`, `Making Of`.
- **Extras files:** `*-sample.*`, `*.sample.*`, `sample.*`, `*-trailer.*`, `trailer.*`, plus the Plex suffixes
  `-behindthescenes`, `-deleted`, `-featurette`, `-interview`, `-scene` and `-short`.
- **NAS and OS housekeeping:** `@eaDir` (Synology thumbnails), `#recycle`, `#snapshot`, `@Recycle`,
  `.@__thumb` (QNAP), `$RECYCLE.BIN`, `System Volume Information`, `lost+found`, `Plex Versions`, `.DS_Store`,
  `._*` AppleDouble files, `Thumbs.db`, and every other hidden file or folder (name starting with `.`).
- **Empty (0-byte) files**, which are usually still being copied.
- **Symbolic links** are followed only when their target is also inside `MEDIA_ROOTS`.

Video extensions: `mkv mp4 m4v avi mov wmv ts m2ts mts webm mpg mpeg flv ogv 3gp vob divx`.

## 7. How scanning behaves

- **When:** after you create a library, on demand (**Scan** / **Scan all**), every `scanIntervalMinutes`
  (default 6 hours, checked every 15 minutes, 0 turns it off), and about 30 seconds after file changes when
  *Watch for changes* is on.
- **Incremental:** only new or changed files (by size or modification time) are probed with ffprobe, three at a
  time. A **full scan** re-probes everything, which also retries files that failed to probe.
- **Moves and renames are detected.** A renamed file or movie folder keeps its title, artwork, watch history and
  My List entries. The same size and modification time identify it.
- **Missing files** are flagged, not deleted. A title whose files are all gone is hidden, and both come back when
  the files return. **Unmounted shares are safe:** if a library folder is unreachable, or suddenly empty while
  files were indexed under it, the scan skips that folder and flags nothing.
- **Your fixes stick:** files you assign or ignore by hand are never re-matched by later scans.
- **Moving a folder to another library** works in two steps. First remove the folder from the old library's paths,
  which flags its files missing and hides their titles. Then add it to the new library, whose scan takes the files
  over. Watch history stays with the old library's titles.
- **Deleting a library** removes it from the catalog only. Your files are never modified, moved or deleted. The
  server needs read-only access.

### NAS tips

- **Network shares (SMB/NFS)** often send no change notifications, so rely on the periodic scan, or a shorter
  interval such as 60 minutes, instead of *Watch for changes*.
- **Very large libraries** can hit the Linux inotify limit (the log shows `ENOSPC`). Raise it on the host with
  `sysctl fs.inotify.max_user_watches=524288`, or turn off *Watch for changes* for that library.
- On **Synology**, `@eaDir` thumbnail folders are ignored, so you do not need to disable indexing.
