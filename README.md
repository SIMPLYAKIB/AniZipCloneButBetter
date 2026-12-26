# anime-mappings-api

> [!WARNING]
> # 🚧 UNDER MAINTENANCE 🚧
> **This repository is currently under maintenance.** Some features, files, or APIs may be temporarily broken or unavailable. Please check back later.

![Maintenance](https://img.shields.io/badge/Status-Under%20Maintenance-orange?style=for-the-badge&logo=github)

A fast, standalone, zero-UI HTTP server created and maintained by **SIMPLYAKIB** that serves episode-by-episode anime mappings and metadata through a single `/mappings` endpoint.

Anime IDs and season-to-episode mappings come from **[SIMPLYAKIB/Mappings](https://github.com/SIMPLYAKIB/Mappings)**:

```text
https://raw.githubusercontent.com/SIMPLYAKIB/Mappings/refs/heads/main/data/mappings.json
```

Airing schedule cache expiry uses **[SIMPLYAKIB/AnimeSchedules](https://github.com/SIMPLYAKIB/AnimeSchedules)**:

```text
https://raw.githubusercontent.com/SIMPLYAKIB/AnimeSchedules/refs/heads/main/data/sub.json
```

All datasets and cached responses are stored directly through `cache.ts` (behind replaceable store interfaces so memory storage can be swapped for disk, Redis, or KV if needed).

---

## Response Format

Every successful request returns a JSON object with four top-level fields in order: `Titles`, `Episodes`, `Artworks`, and `Mappings`.

- **`Titles`**: Localized show or movie titles using lowercase ISO language codes (empty or null keys are omitted).
- **`Episodes`**: Sequential episode map (`{ "1": { ... }, "2": { ... } }`). Every episode contains 13 PascalCase fields in this order (unavailable values are `null`):
  - `TvdbSeason`
  - `TvdbEpisode`
  - `TmdbSeason`
  - `TmdbEpisode`
  - `AbsoluteEpisode`
  - `Title` (localized language strings, empty or null keys omitted)
  - `AirDate`
  - `Runtime`
  - `Overview`
  - `Image`
  - `Episode`
  - `AnidbEid`
  - `Rating`
- **`Artworks`**: Flat 4-field object containing direct artwork URLs (or `null`): `Banner`, `Poster`, `Logo`, and `Background`.
- **`Mappings`**: Tracker IDs in the exact field order and capitalization of `SIMPLYAKIB/Mappings` (excluding internal `Id`, `Tvdb_Season`, and `Tmdb_Season`), keeping raw values and placing `Type` at the end.
- **Movies** return episode `"1"` inside `Episodes` with the movie's title, air date, runtime, overview, image, and rating.
- Only aired episodes are included; season wrapper keys like `S1`/`S2` are excluded.
- Shows that use continuous TMDB episode numbering across seasons (such as One Piece Season 2 starting at episode `62`) preserve the exact TMDB episode number.
- `AbsoluteEpisode` counts main episodes (`1, 2, 3, ...`) and skips Season 0 specials, except for anime whose `Type` is `"Special"`, which are numbered sequentially.

### Example Response

```json
{
  "Titles": {
    "de": "Naruto",
    "en": "Naruto",
    "fr": "Naruto",
    "it": "Naruto",
    "ja": "NARUTO -ナルト-",
    "pt": "Naruto",
    "ru": "Наруто",
    "es": "Naruto",
    "zh-Hans": "火影忍者",
    "ko": "나루토",
    "pl": "Naruto",
    "x-jat": "NARUTO"
  },
  "Episodes": {
    "1": {
      "TvdbSeason": 1,
      "TvdbEpisode": 1,
      "TmdbSeason": 1,
      "TmdbEpisode": 1,
      "AbsoluteEpisode": 1,
      "Title": {
        "ja": "参上! うずまきナルト",
        "en": "Enter: Naruto Uzumaki!",
        "x-jat": "Sanjou! Uzumaki Naruto"
      },
      "AirDate": "2002-10-03",
      "Runtime": 25,
      "Overview": "Welcome to the Village Hidden in the Leaves, where deadly serious Ninja roam the landscape and the seriously mischievous Naruto Uzumaki causes trouble everywhere he goes. But when he steals the ancient scroll of sealing, he unleashes a rare power rarely seen in a 12-year-old boy!",
      "Image": "https://artworks.thetvdb.com/banners/episodes/78857/296975.jpg",
      "Episode": "1",
      "AnidbEid": null,
      "Rating": null
    }
  },
  "Artworks": {
    "Banner": "https://artworks.thetvdb.com/banners/graphical/78857-g3.jpg",
    "Poster": "https://artworks.thetvdb.com/banners/seasons/78857-1.jpg",
    "Logo": "https://artworks.thetvdb.com/banners/v4/series/78857/clearlogo/611b6a908fa9d.png",
    "Background": "https://artworks.thetvdb.com/banners/fanart/original/78857-32.jpg"
  },
  "Mappings": {
    "Anilist_Id": 20,
    "MyAnimeList_Id": 20,
    "AniDb_Id": 239,
    "Kitsu_Id": 11,
    "Tmdb_Id": 46260,
    "Tvdb_Id": 78857,
    "Imdb_Id": "tt0409591",
    "Simkl_Id": 39508,
    "AnimePlanet_Id": "naruto",
    "AniSearch_Id": 2788,
    "LiveChart_Id": 3585,
    "AnimeNewsNetwork_Id": 1825,
    "AnimeCountdown_Id": 39508,
    "Annict_Id": 1493,
    "Trakt_Id": 46003,
    "Shoboi_Id": 210,
    "Notify_Id": "Pjip5Kmmg",
    "Hikka_Id": "naruto-d8ec41",
    "Kaize_Id": 47,
    "Nautiljon_Id": 51,
    "SilverYasha_Id": 1563,
    "Otakotaku_Id": 760,
    "Letterboxd_Id": null,
    "Type": "Tv Show"
  }
}
```

### Metadata Sources & Fallback Order

- **IDs & season ranges**: `SIMPLYAKIB/Mappings` (`data/mappings.json`).
- **Movies**: Use TMDB for episode/movie metadata (never TVDB).
- **Entries without `Tvdb_Id`**: Use TMDB.
- **TV shows**: Fetch from TVDB first and fall back to TMDB when TVDB returns empty or partial data (when `Tmdb_Id` and `TMDB_API_KEY` are configured), enriching missing fields from TVMaze, Kitsu, and AniList.
- **`Artworks` fallback (per field: `Banner`, `Poster`, `Logo`, `Background`)**:
  - **Non-movies with `Tvdb_Id`**: TVDB season-specific → TMDB season-specific → TVDB series → TMDB series → AniList (`Banner` and largest `Poster`) → `null`.
  - **Movies or entries without `Tvdb_Id`**: TMDB season-specific (skipped for movies) → TMDB series/movie → AniList (`Banner` and largest `Poster`) → `null`.
  - When multiple seasons are mapped, the lowest non-zero season is used (`0` is used only when the entry maps solely to season `0`).
  - **Language preference (`Artworks` only)**: English is preferred first; if English is unavailable, the highest-scoring / top-voted artwork from any language is picked.

---

## Caching (`cache.ts`)

All caching is handled inside `cache.ts` through replaceable store adapters (`CacheStore`, `SubScheduleStore`, `EpisodeCacheStore`). All three caches store their data **gzip-compressed** in RAM (default level **6**, configurable `0–9` with `CACHE_GZIP_LEVEL`) and share a single memory limit of **512 MB** by default (configurable with `CACHE_MAX_MB`). The compressed sizes of `mappingsCache` and `subScheduleCache` count toward `CACHE_MAX_MB`, and `episodeCache` uses the remaining space.

1. **Mappings cache (`mappingsCache`)**
   - Caches the `SIMPLYAKIB/Mappings` dataset for **1 day** in small gzip-compressed chunks (256 entries per chunk) so lookups decompress only the needed chunk.
   - Automatically detects every tracker ID field in repository order up to right before `Tvdb_Season`:
     `Anilist_Id`, `MyAnimeList_Id`, `AniDb_Id`, `Kitsu_Id`, `Tmdb_Id`, `Tvdb_Id`, `Imdb_Id`, `Simkl_Id`, `AnimePlanet_Id`, `AniSearch_Id`, `LiveChart_Id`, `AnimeNewsNetwork_Id`, `AnimeCountdown_Id`, `Annict_Id`, `Trakt_Id`, `Shoboi_Id`, `Notify_Id`, `Hikka_Id`, `Kaize_Id`, `Nautiljon_Id`, `SilverYasha_Id`, `Otakotaku_Id`, `Letterboxd_Id`.
   - Clears the old mappings cache first, then fetches a fresh copy when empty, after 1 day, or when a requested ID is missing.
2. **Sub schedule cache (`subScheduleCache`)**
   - Caches `SIMPLYAKIB/AnimeSchedules` `sub.json` for **30 minutes** as a single gzip-compressed index keyed by AniList `id` (never cleared or recached on an anime miss).
3. **Episode cache (`episodeCache`)**
   - Caches formatted responses for **1 day** by default so repeated lookups skip external metadata calls.
   - Stores each cached entry compressed with **gzip** at `CACHE_GZIP_LEVEL` and serves the pre-compressed buffer directly when `CACHE_GZIP_LEVEL` matches `RESPONSE_GZIP_LEVEL`.
   - When the shared `CACHE_MAX_MB` limit is reached (including space used by `mappingsCache` and `subScheduleCache`), expired episode entries are pruned first and then least-recently-used entries are evicted automatically.
   - Shares the same compressed entry across all allowlisted tracker IDs belonging to the same anime (for example, a lookup by `anilist=21` serves instant cache hits for `mal=21` and `anidb=69`), counting its size only once.
   - When the anime's AniList ID appears in `sub.json`, past episodes are ignored and the first future episode is checked; if it airs in less than 24 hours, the response is cached for that exact remaining time.
   - Raw request URLs are never used as cache keys.
   - Cache keys are restricted to these 18 tracker ID fields:
     `anilist_id`, `myanimelist_id`, `anidb_id`, `kitsu_id`, `simkl_id`, `animeplanet_id`, `anisearch_id`, `livechart_id`, `animenewsnetwork_id`, `animecountdown_id`, `annict_id`, `shoboi_id`, `notify_id`, `hikka_id`, `kaize_id`, `nautiljon_id`, `silveryasha_id`, `otakotaku_id`.
- HTTP responses are compressed with **gzip** (default level **6**, configurable `0–9` with `RESPONSE_GZIP_LEVEL`) when the client sends `Accept-Encoding: gzip` (`Content-Encoding: gzip`, `Vary: Accept-Encoding`) to reduce bandwidth usage, and send `Cache-Control: no-store` so clients respect the server's cache expiry.

---

## Project Structure

```text
server.ts          # HTTP server exposing GET /mappings
cache.ts           # Mappings, sub schedule, and episode caches
formatter.ts       # Response builder and episode mapping rules
metadata.ts        # Parallel metadata fetcher
tsconfig.json      # TypeScript build configuration
package.json       # Scripts and dependencies
.env.example       # Optional environment variables
```

---

## Setup & Commands

```bash
npm install
npm run dev     # start server on port 3000 with tsx
npm run build   # compile TypeScript to dist/
npm start       # run compiled dist/server.js
```

Optional environment variables (`PORT`, `CACHE_MAX_MB`, `CACHE_GZIP_LEVEL`, `RESPONSE_GZIP_LEVEL`, `MAPPINGS_URL`, `SUB_SCHEDULE_URL`, `TVDB_API_KEY`, `TMDB_API_KEY`) are documented in `.env.example`.

---

## API Usage

Only `GET /mappings` is exposed. All other routes return `404`.

Error responses use a consistent JSON format (`400` for invalid URLs or missing/unsupported parameters, `404` when an anime or route is not found, `405` for unsupported methods, and `500`/`502` for unexpected or upstream failures):

```json
{
  "error": true,
  "message": "Anime not found"
}
```

```text
GET /mappings?anilist=20
GET /mappings?anilist_id=20
GET /mappings?mal=20
GET /mappings?anidb=239
GET /mappings?tvdb=78857
GET /mappings?tmdb=46260
GET /mappings?kitsu=11
GET /mappings?imdb=tt0409591
GET /mappings?simkl=39508
GET /mappings?animeplanet=naruto
GET /mappings?anisearch=2788
GET /mappings?livechart=3585
GET /mappings?animenewsnetwork=1825
GET /mappings?animecountdown=39508
GET /mappings?annict=1493
GET /mappings?trakt=46003
GET /mappings?shoboi=210
GET /mappings?notify=Pjip5Kmmg
GET /mappings?hikka=naruto-d8ec41
GET /mappings?kaize=47
GET /mappings?nautiljon=51
GET /mappings?silveryasha=1563
GET /mappings?otakotaku=760
GET /mappings?letterboxd=51922
```

---

## Credits

- **Creator & Maintainer:** **SIMPLYAKIB**
- **Mappings Dataset:** **[SIMPLYAKIB/Mappings](https://github.com/SIMPLYAKIB/Mappings)**
- **Airing Schedule TTL:** **[SIMPLYAKIB/AnimeSchedules](https://github.com/SIMPLYAKIB/AnimeSchedules)**

---

## License & Rules

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for the full text.

If you fork, copy, modify, or use this project:

- **Keep the same license (GPL-3.0)** and preserve the `LICENSE` file.
- **Give credit** to **SIMPLYAKIB** and keep the original copyright notices.
- **Share source code (Copyleft)** for any distributed or modified versions under GPL-3.0.
- **State your changes** clearly compared to the original version.
- **No warranty:** Provided "as is", without any warranty or liability.
