# anime-mappings-api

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

Every successful request returns a JSON object with four top-level fields in order: `titles`, `episodes`, `images`, and `mappings`.

- **`titles`**: Localized show or movie titles (empty or null language keys are omitted).
- **`episodes`**: Sequential episode map (`{ "1": { ... }, "2": { ... } }`). Every episode contains 13 PascalCase fields in this order (unavailable values are `null`):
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
- **`images`**: Array of artwork objects (`{ "coverType": "...", "url": "..." }`).
- **`mappings`**: Tracker IDs from `SIMPLYAKIB/Mappings`, with `type` placed at the end.
- **Movies** return episode `"1"` inside `episodes` with the movie's title, air date, runtime, overview, image, and rating.
- Only aired episodes are included; season wrapper keys like `S1`/`S2` are excluded.
- Shows that use continuous TMDB episode numbering across seasons (such as One Piece Season 2 starting at episode `62`) preserve the exact TMDB episode number.
- `AbsoluteEpisode` counts main episodes (`1, 2, 3, ...`) and skips Season 0 specials, except for anime whose `Type` is `"Special"`, which are numbered sequentially.

### Example Response

```json
{
  "titles": {
    "x-jat": "Chobits",
    "ja": "ちょびっツ",
    "en": "Chobits"
  },
  "episodes": {
    "1": {
      "TvdbSeason": 1,
      "TvdbEpisode": 1,
      "TmdbSeason": 1,
      "TmdbEpisode": 1,
      "AbsoluteEpisode": 1,
      "Title": {
        "en": "Chi Awakens",
        "ja": "ちぃ 目覚める"
      },
      "AirDate": "2002-04-02",
      "Runtime": 30,
      "Overview": "Hideki has moved to the city from the country...",
      "Image": "https://artworks.thetvdb.com/banners/episodes/72070/71885.jpg",
      "Episode": "1",
      "AnidbEid": 34,
      "Rating": "7.50"
    }
  },
  "images": [
    {
      "coverType": "Banner",
      "url": "https://artworks.thetvdb.com/banners/graphical/72070-g.jpg"
    },
    {
      "coverType": "Poster",
      "url": "https://artworks.thetvdb.com/banners/v4/series/72070/posters/62fdc8c32ca03.jpg"
    }
  ],
  "mappings": {
    "animeplanet_id": "chobits",
    "kitsu_id": 40,
    "mal_id": 59,
    "anilist_id": 59,
    "anisearch_id": 1526,
    "anidb_id": 12,
    "livechart_id": 3672,
    "thetvdb_id": 72070,
    "imdb_id": "tt0326672",
    "themoviedb_id": "37527",
    "simkl_id": 39931,
    "animenewsnetwork_id": 357,
    "animecountdown_id": 39931,
    "annict_id": null,
    "trakt_id": null,
    "shoboi_id": null,
    "notify_id": null,
    "hikka_id": null,
    "kaize_id": null,
    "nautiljon_id": null,
    "silveryasha_id": null,
    "otakotaku_id": null,
    "letterboxd_id": null,
    "type": "Tv Show"
  }
}
```

### Metadata Sources & Fallback Order

- **IDs & season ranges**: `SIMPLYAKIB/Mappings` (`data/mappings.json`).
- **Movies**: Use TMDB for episode/movie metadata.
- **Entries without `Tvdb_Id`**: Use TMDB.
- **TV shows**: Fetch from TVDB first and fall back to TMDB when TVDB returns empty or partial data (when `Tmdb_Id` and `TMDB_API_KEY` are configured), enriching remaining missing fields from `ani.zip`, Kitsu, TVMaze, and AniList.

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

Only `GET /mappings` is exposed. All other routes return `404`. Comma-separated multi-ID lookups are supported (for example `/mappings?anilist=1,59`).

Error responses use a consistent JSON format (`400` for invalid URLs or missing/unsupported parameters, `404` when an anime or route is not found, `405` for unsupported methods, and `500`/`502` for unexpected or upstream failures):

```json
{
  "error": true,
  "message": "Anime not found"
}
```

```text
GET /mappings?anilist=1
GET /mappings?anilist_id=59
GET /mappings?anilist=1,59
GET /mappings?mal=20
GET /mappings?anidb=15274
GET /mappings?tvdb=76885
GET /mappings?tmdb=30991
GET /mappings?kitsu=1
GET /mappings?imdb=tt0213338
GET /mappings?simkl=37089
GET /mappings?animeplanet=cowboy-bebop
GET /mappings?anisearch=1572
GET /mappings?livechart=3418
GET /mappings?animenewsnetwork=13
GET /mappings?animecountdown=37089
GET /mappings?annict=360
GET /mappings?trakt=30857
GET /mappings?shoboi=538
GET /mappings?notify=Tk3ccKimg
GET /mappings?hikka=cowboy-bebop-d572ee
GET /mappings?kaize=265
GET /mappings?nautiljon=...
GET /mappings?silveryasha=2652
GET /mappings?otakotaku=1149
GET /mappings?letterboxd=...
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
