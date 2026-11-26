# Posters and descriptions: TMDB and TheTVDB

ViauCloudy recognises your movies and shows from their folder and file names, then downloads posters,
backgrounds, descriptions, cast, ratings and episode lists from two online databases:

| Service | Used for | Needed? |
|---|---|---|
| **TMDB** (The Movie Database) | movies; TV shows when no TheTVDB key is set | **yes**: without it movies get no artwork or details |
| **TheTVDB** | TV shows (default for TV libraries), with TMDB as fallback | optional |

Artwork is downloaded once and stored on your NAS (in the ViauCloudy `data/config` folder, which the backup
includes), so viewers never contact these services.

Enter the keys in **Admin → Settings → Metadata** (or in `.env` as `TMDB_API_KEY`, `TVDB_API_KEY`,
`TVDB_PIN`), ideally **before** you add libraries. Added libraries first? Click **Refresh all metadata** after
entering the keys. The same page sets the **metadata language** (for example `en`, `de`, `pt-BR`) and the
**country** used for age ratings (for example `US`, `DE`). Each library can override both.

## TMDB API key

1. Create a free account at [themoviedb.org](https://www.themoviedb.org/signup) and confirm your e-mail.
2. Open your profile → **Settings → API** (<https://www.themoviedb.org/settings/api>) and request an API key.
   Choose the use type that fits you (personal / developer for a private server). Accept the terms and fill in the
   short form.
3. The page then shows an **API Key** (32 characters) and an **API Read Access Token** (a long text starting
   with `eyJ`). ViauCloudy accepts **either one**. Paste it into **Admin → Settings → Metadata → TMDB API key**.

**Commercial use.** TMDB's free API is for non-commercial use. If you charge for subscriptions, you need a
commercial agreement with TMDB. See the API terms of use and the commercial-use information on
themoviedb.org, and contact TMDB before you launch.

**Attribution.** TMDB requires its logo (less prominent than your own) and the notice *"This product uses the
TMDB API but is not endorsed or certified by TMDB."* in your apps. ViauCloudy's website footer shows the notice
and credits TheTVDB. Do not remove it.

## TheTVDB API key

TheTVDB matches TV episodes very reliably (season and episode numbering, absolute numbering for anime).
Without a TheTVDB key, shows use TMDB.

1. Create an account at [thetvdb.com](https://thetvdb.com).
2. See **API Information** (<https://thetvdb.com/api-information>) for the key types:
   - a **commercial / company licence** for a business. This is the right choice if you sell subscriptions;
   - a **user-supported key**, which only works together with the **subscriber PIN** of a TheTVDB
     subscriber. Enter that PIN as **TheTVDB PIN** in ViauCloudy.
3. Your keys are in your TheTVDB account dashboard (**API Keys**). Paste the key (and PIN, if your key needs
   one) into **Admin → Settings → Metadata**.

**Attribution.** TheTVDB requires that you credit it as a source (name or logo with a link to thetvdb.com).
The website footer does this.

## Check that it works

- **Admin → Settings → Metadata** has a **Test** button for both keys. A rejected TheTVDB key with a PIN says
  `TVDB rejected the API key/PIN`.
- After a scan, titles get posters within a few minutes. Titles the services could not identify are listed as
  **unmatched** in **Admin → Libraries**. Use **Fix match** on such a title to search by hand, or add the id to
  the folder name, for example `Inception (2010) {tmdb-27205}` or `Breaking Bad (2008) {tvdb-81189}`. Details:
  [media-naming.md](media-naming.md).
- Shows that are still running are refreshed daily, so new episodes get their details automatically.

## Troubleshooting

| Problem | What to do |
|---|---|
| No posters at all | No TMDB key, or the key is wrong: use **Test**. Then **Refresh all metadata**. |
| `TVDB rejected the API key` | Wrong key, or a user-supported key without PIN. |
| Wrong movie or show | **Fix match** on the title, or put `{tmdb-...}` / `{tvdb-...}` / `{imdb-tt...}` in the folder name and scan. |
| Descriptions in the wrong language | Change the metadata language for the library, then **Refresh all metadata**. |
| Provider errors in the log (timeouts) | The NAS needs internet access to `api.themoviedb.org`, `image.tmdb.org`, `api4.thetvdb.com` and `artworks.thetvdb.com`. Check DNS, firewall or proxy settings on the NAS. |
